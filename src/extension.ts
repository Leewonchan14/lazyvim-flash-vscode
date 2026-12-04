import * as vscode from 'vscode';
import { readConfig } from './config';
import { DecorationManager, ZERO_DECORATION_COUNTS, type DecorationCounts } from './decorations';
import { findFuzzyMatches } from './core/fuzzy';
import { isCaseSensitiveQuery } from './core/search';
import {
  charLandingPosition,
  collectVisibleLines,
  computeFlashHits,
  wordUnderCursor,
  type CharKind,
  type FlashSession,
  type NavRestorePhase,
} from './flash';
import {
  firstNonBlank,
  halfPageLineDelta,
  linewiseSelection,
  moveLeft,
  wordBackward,
  wordEnd,
  wordForward,
} from './motions';
import { parseNavKey, type NavAction, type MotionKey } from './nav';
import { formatFlashPrompt, formatStatus, StatusBar } from './status';
import type { DebugState, LabeledHit, Phase, SearchMode } from './shared';

/** A single printable character (no control/format/line-separator code points). */
function isPrintableCharacter(text: string): boolean {
  if (text.length === 0) return false;
  return !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text);
}

function invertCharKind(kind: CharKind): CharKind {
  switch (kind) {
    case 'f':
      return 'F';
    case 'F':
      return 'f';
    case 't':
      return 'T';
    case 'T':
      return 't';
  }
}

class Controller implements vscode.Disposable {
  private phase: Phase = 'off';
  private flash: FlashSession | null = null;
  private lastCharFlash: { target: string; charKind: CharKind } | null = null;
  private pendingG = false;

  private readonly status = new StatusBar();
  private readonly decorations = new DecorationManager();
  private readonly subscriptions: vscode.Disposable[] = [];

  private decoratedEditor: vscode.TextEditor | null = null;
  private decorationCounts: DecorationCounts = { ...ZERO_DECORATION_COUNTS };

  private cursorOwner: {
    editor: vscode.TextEditor;
    previous: vscode.TextEditorCursorStyle | undefined;
  } | null = null;

  private applying = false;
  private applyingTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor(() => this.endAll()),
      vscode.workspace.onDidChangeTextDocument(() => this.onDocumentChanged()),
      vscode.workspace.onDidChangeConfiguration((event) => this.onConfigurationChanged(event)),
      vscode.window.onDidChangeTextEditorSelection((event) => this.onSelectionChanged(event))
    );
    this.syncUi();
  }

  // ---------------------------------------------------------------- public

  handleType(args: { text: string } | undefined): Promise<unknown> | unknown {
    const text = args?.text ?? '';
    const editor = vscode.window.activeTextEditor;
    if (!editor) return vscode.commands.executeCommand('default:type', args ?? { text });

    if (this.phase === 'flash') {
      this.handleFlashText(text);
      return undefined;
    }

    if (this.isNavPhase()) {
      if (this.handleNavText(text)) return undefined;
      if (readConfig().autoExitNavOnUnmappedKey) {
        this.endAll();
        return vscode.commands.executeCommand('default:type', args ?? { text });
      }
      return undefined;
    }

    return vscode.commands.executeCommand('default:type', args ?? { text });
  }

  toggleNavMode(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    if (this.phase === 'off') {
      this.phase = 'nav';
      this.pendingG = false;
      this.applyBlockCursor(editor);
      this.syncUi();
    } else {
      this.endAll();
    }
  }

  startFlash(mode: SearchMode, options: {
    query?: string;
    charKind?: CharKind;
    charTarget?: string | null;
  } = {}): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const previousPhase = this.phase;
    const previousSession = previousPhase === 'flash' ? this.flash : null;

    let restorePhase: NavRestorePhase;
    let anchor: vscode.Position | null;
    let linewise: boolean;

    if (previousSession) {
      restorePhase = previousSession.restorePhase;
      anchor = previousSession.anchor;
      linewise = previousSession.linewise;
    } else {
      restorePhase =
        previousPhase === 'nav' || previousPhase === 'visual' || previousPhase === 'visualLine'
          ? previousPhase
          : 'off';
      const selection = editor.selection;
      anchor =
        previousPhase === 'visual' || previousPhase === 'visualLine' || !selection.isEmpty
          ? selection.anchor
          : null;
      linewise = previousPhase === 'visualLine';
    }

    const charKind = mode === 'char' ? options.charKind ?? null : null;
    const charTarget = mode === 'char' ? options.charTarget ?? null : null;
    const session: FlashSession = {
      mode,
      query: mode === 'char' ? '' : options.query ?? '',
      charTarget,
      charKind,
      charDirection: charKind === 'F' || charKind === 'T' ? -1 : 1,
      anchor,
      linewise,
      restorePhase,
      entryCursor: editor.selection.active,
      allHits: [],
      hits: [],
    };

    this.flash = session;
    this.phase = 'flash';
    this.pendingG = false;
    if (charTarget !== null) {
      this.lastCharFlash = { target: charTarget, charKind: charKind ?? 'f' };
    }
    this.applyBlockCursor(editor);
    this.recompute(editor);
  }

  startWordFlash(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const word = wordUnderCursor(editor);
    if (!word) return;
    this.startFlash('exact', { query: word });
  }

  startCharFlash(charKind: CharKind, target: string | null): void {
    if (target !== null) this.lastCharFlash = { target, charKind };
    this.startFlash('char', { charKind, charTarget: target });
  }

  repeatCharFlash(invert: boolean): void {
    if (!this.lastCharFlash) return;
    const charKind = invert ? invertCharKind(this.lastCharFlash.charKind) : this.lastCharFlash.charKind;
    this.startCharFlash(charKind, this.lastCharFlash.target);
  }

  swapSelectionEnds(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const selection = editor.selection;

    if (this.phase === 'visualLine') {
      this.setSelection(() => {
        editor.selection = linewiseSelection(
          editor.document,
          selection.active.line,
          selection.anchor.line
        );
      });
      return;
    }

    if (selection.isEmpty) return;
    this.setSelection(() => {
      editor.selection = new vscode.Selection(selection.active, selection.anchor);
    });
  }

  escape(): void {
    if (this.phase === 'off') return;
    if (this.phase === 'flash') {
      this.cancelFlash();
      return;
    }

    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      this.endAll();
      return;
    }

    if (this.phase === 'visual' || this.phase === 'visualLine') {
      const active = editor.selection.active;
      this.setSelection(() => {
        editor.selection = new vscode.Selection(active, active);
      });
      this.phase = 'nav';
      this.pendingG = false;
      this.syncUi();
      return;
    }

    this.phase = 'off';
    this.pendingG = false;
    this.restoreCursorStyle();
    this.syncUi();
  }

  backspace(): void {
    const editor = vscode.window.activeTextEditor;
    const session = this.flash;
    if (!editor || this.phase !== 'flash' || !session) return;

    if (session.mode === 'char') {
      if (session.charTarget !== null) {
        session.charTarget = null;
        this.recompute(editor);
        return;
      }
      this.cancelFlash();
      return;
    }

    if (session.query.length === 0) {
      this.cancelFlash();
      return;
    }
    session.query = session.query.slice(0, -1);
    if (session.query.length === 0) {
      this.cancelFlash();
      return;
    }
    this.recompute(editor);
  }

  acceptNearest(): void {
    const session = this.flash;
    if (this.phase !== 'flash' || !session) return;
    if (session.hits.length === 0) {
      this.cancelFlash();
      return;
    }
    this.jumpTo(session.hits[0]);
  }

  navEnter(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !this.isNavPhase()) return;
    this.pendingG = false;
    const targetLine = Math.min(
      editor.document.lineCount - 1,
      editor.selection.active.line + 1
    );
    this.setActivePosition(editor, new vscode.Position(targetLine, 0));
  }

  navBackspace(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !this.isNavPhase()) return;
    this.pendingG = false;
    const target = moveLeft(editor.document, editor.selection.active);
    this.setActivePosition(editor, target);
  }

  halfPage(direction: 1 | -1): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !this.isNavPhase()) return;
    this.pendingG = false;

    const active = editor.selection.active;
    const delta = halfPageLineDelta(editor);
    const targetLine = Math.max(
      0,
      Math.min(editor.document.lineCount - 1, active.line + direction * delta)
    );
    const targetLength = editor.document.lineAt(targetLine).text.length;
    const target = new vscode.Position(targetLine, Math.min(active.character, targetLength));

    this.setActivePosition(editor, target);
    editor.revealRange(
      new vscode.Range(target, target),
      vscode.TextEditorRevealType.InCenter
    );
  }

  debugState(): DebugState {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return {
        navMode: false,
        phase: 'off',
        searchMode: null,
        query: '',
        charTarget: null,
        hits: [],
        decorations: { ...ZERO_DECORATION_COUNTS },
        statusText: formatStatus('off', null),
        cursorStyle: 0,
      };
    }

    const session = this.phase === 'flash' ? this.flash : null;
    return {
      navMode: this.isNavMode(),
      phase: this.phase,
      searchMode: session ? session.mode : null,
      query: session ? session.query : '',
      charTarget: session ? session.charTarget : null,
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
      cursorStyle: editor.options.cursorStyle ?? 0,
    };
  }

  dispose(): void {
    this.clearDecorations();
    this.restoreCursorStyle();
    if (this.applyingTimer !== undefined) {
      clearTimeout(this.applyingTimer);
      this.applyingTimer = undefined;
    }
    for (const subscription of this.subscriptions) subscription.dispose();
    this.subscriptions.length = 0;
    this.decorations.dispose();
    this.status.dispose();
    void vscode.commands.executeCommand('setContext', 'lazyvimFlash.navMode', false);
    void vscode.commands.executeCommand('setContext', 'lazyvimFlash.flashActive', false);
    void vscode.commands.executeCommand('setContext', 'lazyvimFlash.escapeable', false);
  }

  // ------------------------------------------------------------- state/UI

  private isNavPhase(): boolean {
    return this.phase === 'nav' || this.phase === 'visual' || this.phase === 'visualLine';
  }

  private isNavMode(): boolean {
    if (this.isNavPhase()) return true;
    if (this.phase === 'flash' && this.flash) return this.flash.restorePhase !== 'off';
    return false;
  }

  private syncUi(): void {
    const config = readConfig();
    this.status.update(this.phase, this.phase === 'flash' ? this.flash : null, config.showStatusBar);
    const navMode = this.isNavMode();
    const flashActive = this.phase === 'flash';
    void vscode.commands.executeCommand('setContext', 'lazyvimFlash.navMode', navMode);
    void vscode.commands.executeCommand('setContext', 'lazyvimFlash.flashActive', flashActive);
    void vscode.commands.executeCommand(
      'setContext',
      'lazyvimFlash.escapeable',
      navMode || flashActive
    );
  }

  private applyBlockCursor(editor: vscode.TextEditor): void {
    if (this.cursorOwner && this.cursorOwner.editor !== editor) {
      this.restoreCursorStyle();
    }
    if (!this.cursorOwner) {
      this.cursorOwner = { editor, previous: editor.options.cursorStyle };
    }
    editor.options.cursorStyle = vscode.TextEditorCursorStyle.Block;
  }

  private restoreCursorStyle(): void {
    if (!this.cursorOwner) return;
    this.cursorOwner.editor.options.cursorStyle = this.cursorOwner.previous;
    this.cursorOwner = null;
  }

  private endAll(): void {
    this.flash = null;
    this.phase = 'off';
    this.pendingG = false;
    this.clearDecorations();
    this.restoreCursorStyle();
    this.syncUi();
  }

  private clearDecorations(): void {
    if (this.decoratedEditor) {
      this.decorations.clear(this.decoratedEditor);
      this.decoratedEditor = null;
    }
    this.decorationCounts = { ...ZERO_DECORATION_COUNTS };
  }

  private finishFlash(phase: Phase): void {
    this.flash = null;
    this.pendingG = false;
    this.clearDecorations();
    this.phase = phase;
    if (phase === 'off') {
      this.restoreCursorStyle();
    } else {
      const editor = vscode.window.activeTextEditor;
      if (editor) this.applyBlockCursor(editor);
    }
    this.syncUi();
  }

  private cancelFlash(): void {
    const session = this.flash;
    if (!session) return;
    this.finishFlash(session.restorePhase);
  }

  // --------------------------------------------------------------- flash

  private recompute(editor: vscode.TextEditor): void {
    const session = this.flash;
    if (!session) {
      this.clearDecorations();
      return;
    }
    const config = readConfig();
    const result = computeFlashHits(editor, session, config.labelCharset, config.smartCase);
    session.allHits = result.hits;
    session.hits = result.labeled;

    this.decorationCounts = this.decorations.apply(
      editor,
      session.allHits,
      session.hits,
      formatFlashPrompt(session)
    );
    this.decoratedEditor = editor;
    this.syncUi();
  }

  private handleFlashText(text: string): void {
    const editor = vscode.window.activeTextEditor;
    const session = this.flash;
    if (!editor || !session || text.length === 0) return;

    if (session.mode === 'char' && session.charTarget === null) {
      const character = Array.from(text)[0];
      if (!character) return;
      session.charTarget = character;
      this.lastCharFlash = { target: character, charKind: session.charKind ?? 'f' };
      this.recompute(editor);
      return;
    }

    if (text.length > 1) {
      if (session.mode === 'char') return;
      session.query += text;
      this.recompute(editor);
      return;
    }

    const character = text;
    const labeled = session.hits.find(
      (hit) => hit.label.toLowerCase() === character.toLowerCase()
    );
    if (labeled) {
      // Fuzzy mode: a label character may also be the next query character.
      // Prefer extending the query while the candidate still matches.
      if (
        session.mode === 'fuzzy' &&
        isPrintableCharacter(character) &&
        this.fuzzyCandidateHasHits(editor, session, character)
      ) {
        session.query += character;
        this.recompute(editor);
        return;
      }
      const uppercase = character !== character.toLowerCase();
      if (uppercase) this.addCursor(labeled);
      else this.jumpTo(labeled);
      return;
    }

    if (session.mode === 'char') return;
    session.query += character;
    this.recompute(editor);
  }

  /** True when `query + character` still has at least one fuzzy hit. */
  private fuzzyCandidateHasHits(
    editor: vscode.TextEditor,
    session: FlashSession,
    character: string
  ): boolean {
    const query = session.query + character;
    if (query.length === 0) return false;
    const caseSensitive = isCaseSensitiveQuery(query, readConfig().smartCase);
    return findFuzzyMatches(collectVisibleLines(editor), query, { caseSensitive }).length > 0;
  }

  private jumpTo(hit: LabeledHit): void {
    const editor = vscode.window.activeTextEditor;
    const session = this.flash;
    if (!editor || !session) return;

    const target = charLandingPosition(editor, session, hit);
    const extending = session.anchor !== null;

    this.setSelection(() => {
      if (extending && session.anchor) {
        editor.selection = session.linewise
          ? linewiseSelection(editor.document, session.anchor.line, target.line)
          : new vscode.Selection(session.anchor, target);
      } else {
        editor.selection = new vscode.Selection(target, target);
      }
    });
    editor.revealRange(
      new vscode.Range(target, target),
      vscode.TextEditorRevealType.InCenterIfOutsideViewport
    );

    const nextPhase: Phase = extending
      ? session.linewise
        ? 'visualLine'
        : 'visual'
      : session.restorePhase;
    this.finishFlash(nextPhase);
  }

  private addCursor(hit: LabeledHit): void {
    const editor = vscode.window.activeTextEditor;
    const session = this.flash;
    if (!editor || !session) return;

    const position = charLandingPosition(editor, session, hit);
    const duplicate = editor.selections.some(
      (selection) => selection.anchor.isEqual(position) && selection.active.isEqual(position)
    );
    if (duplicate) return;

    this.setSelection(() => {
      editor.selections = [...editor.selections, new vscode.Selection(position, position)];
    });
  }

  private setSelection(write: () => void): void {
    this.applying = true;
    if (this.applyingTimer !== undefined) {
      clearTimeout(this.applyingTimer);
      this.applyingTimer = undefined;
    }
    try {
      write();
    } finally {
      this.applyingTimer = setTimeout(() => {
        this.applying = false;
        this.applyingTimer = undefined;
      }, 0);
    }
  }

  // ----------------------------------------------------------------- nav

  private handleNavText(text: string): boolean {
    if (text.length === 0) return true;
    if (text.length !== 1) {
      this.pendingG = false;
      return false;
    }
    const parsed = parseNavKey(text, this.pendingG);
    this.pendingG = parsed.pendingG;
    if (!parsed.consumed) return false;
    if (parsed.action) this.runNavAction(parsed.action);
    return true;
  }

  private runNavAction(action: NavAction): void {
    switch (action.kind) {
      case 'motion':
        this.applyMotion(action.key);
        return;
      case 'docStart': {
        const editor = vscode.window.activeTextEditor;
        if (editor) this.setActivePosition(editor, new vscode.Position(0, 0));
        return;
      }
      case 'docEnd': {
        const editor = vscode.window.activeTextEditor;
        if (!editor) return;
        const lastLine = editor.document.lineCount - 1;
        this.setActivePosition(
          editor,
          new vscode.Position(lastLine, editor.document.lineAt(lastLine).text.length)
        );
        return;
      }
      case 'visual':
        this.toggleVisual();
        return;
      case 'visualLine':
        this.toggleVisualLine();
        return;
      case 'swap':
        this.swapSelectionEnds();
        return;
      case 'flash':
        this.startFlash(action.mode);
        return;
      case 'charFlash':
        this.startCharFlash(action.charKind, null);
        return;
      case 'repeatChar':
        this.repeatCharFlash(action.invert);
        return;
      case 'wordFlash':
        this.startWordFlash();
        return;
    }
  }

  private applyMotion(key: MotionKey): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const document = editor.document;
    const active = editor.selection.active;

    let target: vscode.Position;
    switch (key) {
      case 'h':
        target = new vscode.Position(active.line, Math.max(0, active.character - 1));
        break;
      case 'l':
        target = new vscode.Position(
          active.line,
          Math.min(document.lineAt(active.line).text.length, active.character + 1)
        );
        break;
      case 'j':
      case 'k': {
        const line = Math.max(
          0,
          Math.min(document.lineCount - 1, active.line + (key === 'j' ? 1 : -1))
        );
        target = new vscode.Position(
          line,
          Math.min(active.character, document.lineAt(line).text.length)
        );
        break;
      }
      case 'w':
        target = wordForward(document, active);
        break;
      case 'b':
        target = wordBackward(document, active);
        break;
      case 'e':
        target = wordEnd(document, active);
        break;
      case '0':
        target = new vscode.Position(active.line, 0);
        break;
      case '^':
        target = new vscode.Position(
          active.line,
          firstNonBlank(document.lineAt(active.line).text)
        );
        break;
      case '$':
        target = new vscode.Position(active.line, document.lineAt(active.line).text.length);
        break;
    }
    this.setActivePosition(editor, target);
  }

  private setActivePosition(editor: vscode.TextEditor, target: vscode.Position): void {
    const phase = this.phase;
    this.setSelection(() => {
      if (phase === 'visualLine') {
        editor.selection = linewiseSelection(
          editor.document,
          editor.selection.anchor.line,
          target.line
        );
      } else if (phase === 'visual') {
        editor.selection = new vscode.Selection(editor.selection.anchor, target);
      } else {
        editor.selection = new vscode.Selection(target, target);
      }
    });
  }

  private toggleVisual(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    if (this.phase === 'visual') {
      const active = editor.selection.active;
      this.setSelection(() => {
        editor.selection = new vscode.Selection(active, active);
      });
      this.phase = 'nav';
      this.syncUi();
      return;
    }

    if (this.phase === 'visualLine') {
      const active = editor.selection.active;
      this.setSelection(() => {
        editor.selection = new vscode.Selection(active, active);
      });
      this.phase = 'visual';
      this.syncUi();
      return;
    }

    const active = editor.selection.active;
    this.setSelection(() => {
      editor.selection = new vscode.Selection(active, active);
    });
    this.phase = 'visual';
    this.syncUi();
  }

  private toggleVisualLine(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    if (this.phase === 'visualLine') {
      const active = editor.selection.active;
      this.setSelection(() => {
        editor.selection = new vscode.Selection(active, active);
      });
      this.phase = 'nav';
      this.syncUi();
      return;
    }

    const selection = editor.selection;
    const anchorLine =
      this.phase === 'visual' ? selection.anchor.line : selection.active.line;
    const activeLine = selection.active.line;
    this.setSelection(() => {
      editor.selection = linewiseSelection(editor.document, anchorLine, activeLine);
    });
    this.phase = 'visualLine';
    this.syncUi();
  }

  // -------------------------------------------------------------- events

  private onDocumentChanged(): void {
    if (!this.flash) return;
    this.cancelFlash();
  }

  private onConfigurationChanged(event: vscode.ConfigurationChangeEvent): void {
    if (!event.affectsConfiguration('lazyvimFlash')) return;
    const editor = vscode.window.activeTextEditor;
    if (this.flash && editor) {
      this.recompute(editor);
    } else {
      this.syncUi();
    }
  }

  private onSelectionChanged(event: vscode.TextEditorSelectionChangeEvent): void {
    if (this.pendingG && !this.flash) this.pendingG = false;
    if (!this.flash || this.applying) return;
    const editor = vscode.window.activeTextEditor;
    if (!editor || event.textEditor !== editor) return;
    this.recompute(editor);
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
    vscode.commands.registerCommand('lazyvimFlash.toggleNavMode', () =>
      controller.toggleNavMode()
    ),
    vscode.commands.registerCommand('lazyvimFlash.flash', () =>
      controller.startFlash('exact')
    ),
    vscode.commands.registerCommand('lazyvimFlash.flashFuzzy', () =>
      controller.startFlash('fuzzy')
    ),
    vscode.commands.registerCommand('lazyvimFlash.flashWord', () =>
      controller.startWordFlash()
    ),
    vscode.commands.registerCommand('lazyvimFlash.swapSelectionEnds', () =>
      controller.swapSelectionEnds()
    ),
    vscode.commands.registerCommand('lazyvimFlash.halfPageDown', () =>
      controller.halfPage(1)
    ),
    vscode.commands.registerCommand('lazyvimFlash.halfPageUp', () =>
      controller.halfPage(-1)
    ),
    vscode.commands.registerCommand('lazyvimFlash.escape', () => controller.escape()),
    vscode.commands.registerCommand('lazyvimFlash.backspace', () => controller.backspace()),
    vscode.commands.registerCommand('lazyvimFlash.acceptNearest', () =>
      controller.acceptNearest()
    ),
    vscode.commands.registerCommand('lazyvimFlash.navEnter', () => controller.navEnter()),
    vscode.commands.registerCommand('lazyvimFlash.navBackspace', () =>
      controller.navBackspace()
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
