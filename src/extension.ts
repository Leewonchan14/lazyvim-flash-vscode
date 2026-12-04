import * as vscode from 'vscode';
import { readConfig } from './config';
import { DecorationManager, ZERO_DECORATION_COUNTS, type DecorationCounts } from './decorations';
import { findFuzzyMatches } from './core/fuzzy';
import { findExactMatches, isCaseSensitiveQuery } from './core/search';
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

  /**
   * Authoritative nav-layer positions. The editor host's cached
   * `editor.selection` lags behind direct writes during rapid `type` bursts,
   * so motions compute from these until the host acknowledges the write.
   */
  private navCursor: vscode.Position | null = null;
  private navAnchor: vscode.Position | null = null;
  private lastNavWriteAt = 0;
  /**
   * Selections written by the nav layer not yet echoed back by the host.
   * A late echo of an older write must not be mistaken for an external move.
   */
  private recentNavWrites: { selection: vscode.Selection; at: number }[] = [];

  constructor() {
    this.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor((next) => this.onActiveEditorChanged(next)),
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
    const cursor = this.readCursor(editor);

    if (previousSession) {
      restorePhase = previousSession.restorePhase;
      anchor = previousSession.anchor;
      linewise = previousSession.linewise;
    } else {
      restorePhase =
        previousPhase === 'nav' || previousPhase === 'visual' || previousPhase === 'visualLine'
          ? previousPhase
          : 'off';
      const hasTrackedSelection = this.navAnchor !== null && !this.navAnchor.isEqual(cursor);
      anchor =
        previousPhase === 'visual' ||
        previousPhase === 'visualLine' ||
        hasTrackedSelection ||
        !editor.selection.isEmpty
          ? this.readAnchor(editor)
          : null;
      linewise = previousPhase === 'visualLine';
    }
    this.navCursor = cursor;
    this.navAnchor = anchor;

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
      entryCursor: cursor,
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
    const word = wordUnderCursor(editor, this.readCursor(editor));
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
    const active = this.readCursor(editor);
    const anchor = this.readAnchor(editor);

    if (this.phase === 'visualLine') {
      this.writeNavSelection(
        editor,
        linewiseSelection(editor.document, active.line, anchor.line)
      );
      return;
    }

    if (active.isEqual(anchor)) return;
    this.writeNavSelection(editor, new vscode.Selection(active, anchor));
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
      this.phase = 'nav';
      this.pendingG = false;
      this.collapseToCursor(editor);
      this.syncUi();
      return;
    }

    this.phase = 'off';
    this.pendingG = false;
    this.clearNavTracking();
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
      this.readCursor(editor).line + 1
    );
    this.setActivePosition(editor, new vscode.Position(targetLine, 0));
  }

  navBackspace(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !this.isNavPhase()) return;
    this.pendingG = false;
    const cursor = this.readCursor(editor);
    const target = new vscode.Position(cursor.line, Math.max(0, cursor.character - 1));
    this.setActivePosition(editor, target);
  }

  halfPage(direction: 1 | -1): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !this.isNavPhase()) return;
    this.pendingG = false;

    const active = this.readCursor(editor);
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
        trackedCursor: null,
        trackedAnchor: null,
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
      trackedCursor: this.navCursor
        ? { line: this.navCursor.line, character: this.navCursor.character }
        : null,
      trackedAnchor: this.navAnchor
        ? { line: this.navAnchor.line, character: this.navAnchor.character }
        : null,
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
    this.clearNavTracking();
    this.clearDecorations();
    this.restoreCursorStyle();
    this.syncUi();
  }

  private clearNavTracking(): void {
    this.navCursor = null;
    this.navAnchor = null;
    this.lastNavWriteAt = 0;
    this.recentNavWrites.length = 0;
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
      this.clearNavTracking();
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
    const result = computeFlashHits(
      editor,
      session,
      config.labelCharset,
      config.smartCase,
      this.navCursor
    );
    session.allHits = result.hits;
    session.hits = result.labeled;

    this.decorationCounts = this.decorations.apply(
      editor,
      session.allHits,
      session.hits,
      formatFlashPrompt(session),
      session.mode === 'char'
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
      // Exact mode: an uppercase character can be a smart-case query
      // continuation even though it also matches a lowercase label. Extend
      // only when `query + char` still has a hit; otherwise it is a Shift+label.
      if (
        session.mode === 'exact' &&
        uppercase &&
        isPrintableCharacter(character) &&
        this.exactCandidateHasHits(editor, session, character)
      ) {
        session.query += character;
        this.recompute(editor);
        return;
      }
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

  /** True when `query + character` still has at least one exact hit. */
  private exactCandidateHasHits(
    editor: vscode.TextEditor,
    session: FlashSession,
    character: string
  ): boolean {
    const query = session.query + character;
    if (query.length === 0) return false;
    const caseSensitive = isCaseSensitiveQuery(query, readConfig().smartCase);
    return findExactMatches(collectVisibleLines(editor), query, { caseSensitive }).length > 0;
  }

  private jumpTo(hit: LabeledHit): void {
    const editor = vscode.window.activeTextEditor;
    const session = this.flash;
    if (!editor || !session) return;

    const target = charLandingPosition(editor, session, hit);
    const extending = session.anchor !== null;

    const selection =
      extending && session.anchor
        ? session.linewise
          ? linewiseSelection(editor.document, session.anchor.line, target.line)
          : new vscode.Selection(session.anchor, target)
        : new vscode.Selection(target, target);

    const nextPhase: Phase = extending
      ? session.linewise
        ? 'visualLine'
        : 'visual'
      : session.restorePhase;

    this.phase = nextPhase;
    this.writeNavSelection(editor, selection);
    editor.revealRange(
      new vscode.Range(target, target),
      vscode.TextEditorRevealType.InCenterIfOutsideViewport
    );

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

  // ---------------------------------------------------- tracked positions

  /** Authoritative cursor for motion math; editor reads lag during bursts. */
  private readCursor(editor: vscode.TextEditor): vscode.Position {
    return this.navCursor ?? editor.selection.active;
  }

  private readAnchor(editor: vscode.TextEditor): vscode.Position {
    return this.navAnchor ?? this.navCursor ?? editor.selection.anchor;
  }

  /** Write a nav-layer selection and remember it synchronously. */
  private writeNavSelection(editor: vscode.TextEditor, selection: vscode.Selection): void {
    this.setSelection(() => {
      editor.selection = selection;
    });
    this.trackNavSelection(selection);
  }

  private collapseToCursor(editor: vscode.TextEditor): void {
    const cursor = this.readCursor(editor);
    this.writeNavSelection(editor, new vscode.Selection(cursor, cursor));
  }

  private trackNavSelection(selection: vscode.Selection): void {
    if (this.phase === 'off') return;
    this.navCursor = selection.active;
    const keepsAnchor =
      !selection.isEmpty || this.phase === 'visual' || this.phase === 'visualLine';
    this.navAnchor = keepsAnchor ? selection.anchor : null;
    this.lastNavWriteAt = Date.now();
    this.recentNavWrites.push({ selection, at: this.lastNavWriteAt });
    if (this.recentNavWrites.length > 16) this.recentNavWrites.shift();
  }

  private selectionMatchesTracked(selection: vscode.Selection): boolean {
    if (!this.navCursor || !this.navCursor.isEqual(selection.active)) return false;
    if (this.navAnchor) return this.navAnchor.isEqual(selection.anchor);
    return selection.isEmpty;
  }

  /**
   * Adopt an external selection (mouse, arrow keys, programmatic move) unless
   * it is the echo of one of our own writes. Late echoes of older writes are
   * dropped; once every write is acknowledged, external moves re-sync at once.
   */
  private syncTrackedSelection(selection: vscode.Selection): void {
    const now = Date.now();
    if (now - this.lastNavWriteAt > 120) this.recentNavWrites.length = 0;
    this.recentNavWrites = this.recentNavWrites.filter(
      (write) => now - write.at <= 120
    );

    if (this.selectionMatchesTracked(selection)) {
      this.recentNavWrites.length = 0;
      return;
    }

    const echoIndex = this.recentNavWrites.findIndex((write) =>
      selection.isEqual(write.selection)
    );
    if (echoIndex >= 0) {
      this.recentNavWrites.splice(0, echoIndex + 1);
      return;
    }

    // Stale echo of a burst: a mismatched selection inside the quiet window
    // after our last write is not trusted as an external move.
    if (this.lastNavWriteAt !== 0 && now - this.lastNavWriteAt <= 120) return;

    this.navCursor = selection.active;
    this.navAnchor = selection.isEmpty ? null : selection.anchor;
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
    const active = this.readCursor(editor);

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
    let selection: vscode.Selection;
    if (this.phase === 'visualLine') {
      selection = linewiseSelection(
        editor.document,
        this.readAnchor(editor).line,
        target.line
      );
    } else if (this.phase === 'visual') {
      selection = new vscode.Selection(this.readAnchor(editor), target);
    } else {
      selection = new vscode.Selection(target, target);
    }
    this.writeNavSelection(editor, selection);
  }

  private toggleVisual(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    this.phase = this.phase === 'visual' ? 'nav' : 'visual';
    this.collapseToCursor(editor);
    this.syncUi();
  }

  private toggleVisualLine(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    if (this.phase === 'visualLine') {
      this.phase = 'nav';
      this.collapseToCursor(editor);
      this.syncUi();
      return;
    }

    const cursor = this.readCursor(editor);
    const anchorLine = this.phase === 'visual' ? this.readAnchor(editor).line : cursor.line;
    this.phase = 'visualLine';
    this.writeNavSelection(
      editor,
      linewiseSelection(editor.document, anchorLine, cursor.line)
    );
    this.syncUi();
  }

  // -------------------------------------------------------------- events

  private onActiveEditorChanged(next: vscode.TextEditor | undefined): void {
    if (
      next !== undefined &&
      this.cursorOwner?.editor === next &&
      this.isNavMode()
    ) {
      return;
    }
    if (this.phase === 'off') {
      this.clearNavTracking();
      this.restoreCursorStyle();
      return;
    }
    this.endAll();
  }

  private onDocumentChanged(): void {
    this.clearNavTracking();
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
    const editor = vscode.window.activeTextEditor;
    if (
      editor &&
      event.textEditor === editor &&
      this.phase !== 'off' &&
      event.selections.length > 0
    ) {
      this.syncTrackedSelection(event.selections[0]);
    }
    if (!this.flash || this.applying) return;
    if (!editor || event.textEditor !== editor) return;
    if (this.phase === 'flash' && event.selections.length > 0) {
      // Track external moves during flash immediately, past the nav quiet
      // gate, so hits re-order around the new cursor. Our own jump writes
      // happen after the phase leaves `flash` and never reach this branch.
      const selection = event.selections[0];
      this.navCursor = selection.active;
      if (!selection.isEmpty) this.navAnchor = selection.anchor;
    }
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
