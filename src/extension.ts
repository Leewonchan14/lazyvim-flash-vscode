import * as vscode from 'vscode';
import { readConfig } from './config';
import {
  DecorationManager,
  ZERO_DECORATION_COUNTS,
  type DecorationCounts,
} from './decorations';
import { computeFlashHits, type FlashSession } from './flash';
import { formatFlashPrompt, formatStatus, StatusBar } from './status';
import type { DebugState, LabeledHit, Phase } from './shared';
import { resolveSurfaceEditor, type SurfaceTabInput } from './surfaces';

/** Text with no control/format/line-separator code points. */
function isPrintableText(text: string): boolean {
  if (text.length === 0) return false;
  return !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text);
}

/** Status-bar message shown when the active surface exposes no text editor. */
const NO_EDITOR_MESSAGE = 'flash: 이 화면에서는 텍스트 편집기를 찾을 수 없습니다';

/**
 * Flash-only controller. The editor captured at entry is authoritative:
 * decorations, distance and jumps never consult a later `activeTextEditor`.
 */
class Controller implements vscode.Disposable {
  private phase: Phase = 'off';
  private flash: FlashSession | null = null;

  private readonly status = new StatusBar();
  private readonly decorations = new DecorationManager();
  private readonly subscriptions: vscode.Disposable[] = [];

  private decoratedEditor: vscode.TextEditor | null = null;
  private decorationCounts: DecorationCounts = { ...ZERO_DECORATION_COUNTS };
  /** Last text editor that held focus; used when `activeTextEditor` is null. */
  private lastFocusedEditor: vscode.TextEditor | null = vscode.window.activeTextEditor ?? null;
  /** Guards delayed re-assertions of the last flash jump. */
  private jumpSeq = 0;

  constructor() {
    this.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor((next) => this.onActiveEditorChanged(next)),
      vscode.window.onDidChangeTextEditorSelection((event) => this.onSelectionChanged(event)),
      vscode.workspace.onDidChangeTextDocument(() => this.onDocumentChanged()),
      vscode.workspace.onDidChangeConfiguration((event) => this.onConfigurationChanged(event))
    );
    this.syncUi();
  }

  // ---------------------------------------------------------------- public

  handleType(args: { text: string } | undefined): Promise<unknown> | unknown {
    const text = args?.text ?? '';
    if (this.phase === 'flash') {
      this.handleFlashText(text);
      return undefined;
    }
    return vscode.commands.executeCommand('default:type', args ?? { text });
  }

  startFlash(): void {
    const editor = this.resolveFlashEditor();
    if (!editor) {
      void vscode.window.setStatusBarMessage(NO_EDITOR_MESSAGE, 2000);
      return;
    }

    this.clearDecorations();
    const selection = editor.selection;
    this.flash = {
      editor,
      query: '',
      anchor: selection.isEmpty ? null : selection.anchor,
      entryCursor: selection.active,
      allHits: [],
      hits: [],
    };
    this.phase = 'flash';
    this.recompute();
  }

  swapSelectionEnds(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const selection = editor.selection;
    if (selection.isEmpty) return;
    editor.selection = new vscode.Selection(selection.active, selection.anchor);
  }

  escape(): void {
    this.cancelFlash();
  }

  backspace(): void {
    const session = this.flash;
    if (this.phase !== 'flash' || !session) return;
    // Removing the last UTF-16 unit is a no-op on an empty query: flash stays
    // alive. Honour JS `slice` semantics for surrogate pairs exactly.
    session.query = session.query.slice(0, -1);
    this.recompute();
  }

  acceptNearest(): void {
    const session = this.flash;
    if (this.phase !== 'flash' || !session) return;
    if (session.hits.length === 0) return;
    this.jumpTo(session.hits[0]);
  }

  debugState(): DebugState {
    const session = this.flash;
    return {
      phase: this.phase,
      searchMode: session ? 'exact' : null,
      query: session ? session.query : '',
      hits: session
        ? session.hits.map((hit) => ({
            label: hit.label,
            line: hit.line,
            start: hit.start,
            end: hit.end,
            text: hit.text,
          }))
        : [],
      decorations: { ...this.decorationCounts },
      statusText: formatStatus(this.phase, session),
    };
  }

  dispose(): void {
    this.flash = null;
    this.phase = 'off';
    this.clearDecorations();
    for (const subscription of this.subscriptions) subscription.dispose();
    this.subscriptions.length = 0;
    this.decorations.dispose();
    this.status.dispose();
    void vscode.commands.executeCommand('setContext', 'lazyvimFlash.flashActive', false);
  }

  // ------------------------------------------------------------- internals

  private recompute(): void {
    const session = this.flash;
    if (!session) {
      this.clearDecorations();
      this.syncUi();
      return;
    }

    const config = readConfig();
    const result = computeFlashHits(session, config.labelCharset, config.smartCase);
    session.allHits = result.hits;
    session.hits = result.labeled;

    this.decorationCounts = this.decorations.apply(
      session.editor,
      session.allHits,
      session.hits,
      formatFlashPrompt(session)
    );
    this.decoratedEditor = session.editor;
    this.syncUi();
  }

  private handleFlashText(text: string): void {
    const session = this.flash;
    if (!session || text.length === 0) return;

    if (text.length === 1) {
      const labeled = session.hits.find((hit) => hit.label === text);
      if (labeled) {
        this.jumpTo(labeled);
        return;
      }

      // Shift+label adds a cursor without changing the query or labels.
      const extension = session.hits.find(
        (hit) => hit.label !== text && hit.label.toUpperCase() === text
      );
      if (extension) {
        this.addCursorAt(extension);
        return;
      }
    }

    if (!isPrintableText(text)) return;
    session.query += text;
    this.recompute();
  }

  /** Add a selection/cursor at `hit` and keep flash open. */
  private addCursorAt(hit: LabeledHit): void {
    const session = this.flash;
    if (!session) return;

    const editor = session.editor;
    const target = new vscode.Position(hit.line, hit.start);
    const selection = session.anchor
      ? new vscode.Selection(session.anchor, target)
      : new vscode.Selection(target, target);

    // The same position added twice is a no-op.
    if (editor.selections.some((current) => current.isEqual(selection))) return;
    editor.selections = [...editor.selections, selection];
  }

  private jumpTo(hit: LabeledHit): void {
    const session = this.flash;
    if (!session) return;

    const editor = session.editor;
    const target = new vscode.Position(hit.line, hit.start);
    const anchor = session.anchor;
    const before = editor.selection;

    this.phase = 'off';
    this.flash = null;
    this.clearDecorations();

    const expected = anchor
      ? new vscode.Selection(anchor, target)
      : new vscode.Selection(target, target);
    editor.selection = expected;
    editor.revealRange(
      new vscode.Range(target, target),
      vscode.TextEditorRevealType.InCenterIfOutsideViewport
    );
    this.syncUi();
    this.reassertJumpSelection(editor, expected, before);
  }

  /**
   * The host can overwrite a selection written inside the `type` command with
   * its pre-command snapshot (observed under load). Re-assert the jump for a
   * short window, but only while the editor still shows either the expected
   * selection or the pre-jump one; any other selection is a real user move.
   */
  private reassertJumpSelection(
    editor: vscode.TextEditor,
    expected: vscode.Selection,
    before: vscode.Selection
  ): void {
    const token = (this.jumpSeq += 1);
    const deadline = Date.now() + 900;
    const verify = (): void => {
      if (token !== this.jumpSeq) return;
      if (vscode.window.activeTextEditor !== editor) return;
      const current = editor.selection;
      if (!current.isEqual(expected) && !current.isEqual(before)) return;
      if (!current.isEqual(expected)) editor.selection = expected;
      if (Date.now() < deadline) setTimeout(verify, 60);
    };
    setTimeout(verify, 0);
  }

  private cancelFlash(): void {
    if (!this.flash) return;
    this.phase = 'off';
    this.flash = null;
    this.clearDecorations();
    this.syncUi();
  }

  private clearDecorations(): void {
    if (this.decoratedEditor) {
      this.decorations.clear(this.decoratedEditor);
      this.decoratedEditor = null;
    }
    this.decorationCounts = { ...ZERO_DECORATION_COUNTS };
  }

  private syncUi(): void {
    const config = readConfig();
    this.status.update(
      this.phase,
      this.phase === 'flash' ? this.flash : null,
      config.showStatusBar
    );
    void vscode.commands.executeCommand(
      'setContext',
      'lazyvimFlash.flashActive',
      this.phase === 'flash'
    );
  }

  // ------------------------------------------------------------- surfaces

  /** The editor flash may use on the active surface. */
  private resolveFlashEditor(): vscode.TextEditor | null {
    // The shipped `TabInput` typings expose no multi-diff member.
    const tabInput = vscode.window.tabGroups.activeTabGroup.activeTab?.input as
      | SurfaceTabInput
      | undefined;
    return resolveSurfaceEditor(
      vscode.window.activeTextEditor ?? null,
      this.lastFocusedEditor,
      vscode.window.visibleTextEditors,
      tabInput
    );
  }

  // -------------------------------------------------------------- events

  private onActiveEditorChanged(next: vscode.TextEditor | undefined): void {
    if (this.lastFocusedEditor && !vscode.window.visibleTextEditors.includes(this.lastFocusedEditor)) {
      this.lastFocusedEditor = null;
    }
    if (next) this.lastFocusedEditor = next;

    const session = this.flash;
    if (!session) return;
    if (next !== session.editor) this.cancelFlash();
  }

  private onSelectionChanged(event: vscode.TextEditorSelectionChangeEvent): void {
    this.lastFocusedEditor = event.textEditor;
  }

  private onDocumentChanged(): void {
    if (this.flash) this.cancelFlash();
  }

  private onConfigurationChanged(event: vscode.ConfigurationChangeEvent): void {
    if (!event.affectsConfiguration('lazyvimFlash')) return;
    if (this.flash) this.recompute();
    else this.syncUi();
  }
}

let activeController: Controller | undefined;
let typeCommandRegistered = false;

export function activate(context: vscode.ExtensionContext): void {
  if (activeController) {
    activeController.dispose();
    activeController = undefined;
  }

  const controller = new Controller();
  activeController = controller;
  context.subscriptions.push(controller);

  context.subscriptions.push(
    vscode.commands.registerCommand('lazyvimFlash.flash', () => controller.startFlash()),
    vscode.commands.registerCommand('lazyvimFlash.swapSelectionEnds', () =>
      controller.swapSelectionEnds()
    ),
    vscode.commands.registerCommand('lazyvimFlash.escape', () => controller.escape()),
    vscode.commands.registerCommand('lazyvimFlash.backspace', () => controller.backspace()),
    vscode.commands.registerCommand('lazyvimFlash.acceptNearest', () =>
      controller.acceptNearest()
    ),
    vscode.commands.registerCommand('lazyvimFlash._debugState', () => controller.debugState())
  );

  if (!typeCommandRegistered) {
    typeCommandRegistered = true;
    context.subscriptions.push(
      vscode.commands.registerCommand('type', (args: { text: string }) => {
        if (activeController) return activeController.handleType(args);
        return vscode.commands.executeCommand('default:type', args);
      })
    );
  }
}

export function deactivate(): void {
  if (activeController) {
    activeController.dispose();
    activeController = undefined;
  }
  typeCommandRegistered = false;
}

/** Debug-state command contract (see SPEC-extension.md). */
export type { DebugState };
