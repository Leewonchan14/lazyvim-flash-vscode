import * as vscode from 'vscode';
import { readConfig, type FlashConfig } from './config';
import { labelChars, labelDistance } from './core/labels';
import { lineStartHits, wordStartHits } from './core/hints';
import { findExactMatches, isCaseSensitiveQuery } from './core/search';
import { findChosungHits, findJamoHits, hangulToKeys, isHangulText } from './core/hangul';
import {
  scopeHits,
  symbolHits,
  type SymbolHitLike,
  type SymbolNodeLike,
  type SymbolRangeLike,
} from './core/symbols';
import {
  DecorationManager,
  ZERO_DECORATION_COUNTS,
  type DecorationCounts,
} from './decorations';
import {
  collectAllLines,
  collectVisibleLines,
  columnWidth,
  computeHintLabels,
  computeTextSearch,
  labelKey,
  type FlashSession,
  type FlashSurface,
} from './flash';
import { formatFlashPrompt, formatStatus, searchModeOf, StatusBar } from './status';
import type {
  DebugState,
  FlashMode,
  LabeledHit,
  Phase,
  SearchHit,
} from './shared';
import { resolveSurfaceEditor, type SurfaceTabInput } from './surfaces';

/** Text with no control/format/line-separator code points. */
function isPrintableText(text: string): boolean {
  if (text.length === 0) return false;
  return !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text);
}

/** Status-bar message shown when the active surface exposes no text editor. */
const NO_EDITOR_MESSAGE = 'flash: 이 화면에서는 텍스트 편집기를 찾을 수 없습니다';
const NO_SYMBOL_MESSAGE = 'flash: 심볼을 찾을 수 없습니다';
const NO_SCOPE_MESSAGE = 'flash: 스코프를 찾을 수 없습니다';

const MAX_ORIGIN_ENTRIES = 30;

/**
 * How long a composing jamo that matches a label waits for the syllable to
 * grow before it selects the label. IMEs keep a lone jamo composing until the
 * next key, so waiting for `compositionEnd` alone would leave the caret stuck.
 */
const COMPOSITION_LABEL_HOLD_MS = 250;

/** Hit with the extra metadata scope mode needs (multi-line range). */
interface InternalHit extends SearchHit {
  endLine?: number;
  name?: string;
}

/** One restorable cursor/selection snapshot. */
interface OriginEntry {
  document: vscode.TextDocument;
  viewColumn: vscode.ViewColumn | undefined;
  selections: vscode.Selection[];
}

/** Payload of VS Code's `compositionType` command. */
interface CompositionTypeArgs {
  text: string;
  replacePrevCharCnt: number;
  replaceNextCharCnt: number;
  positionDelta: number;
}

/** Minimal structural view of the symbol values providers return. */
interface RawSymbol {
  name: string;
  range?: vscode.Range;
  selectionRange?: vscode.Range;
  location?: { range: vscode.Range };
  children?: RawSymbol[];
}

function copySelection(selection: vscode.Selection): vscode.Selection {
  return new vscode.Selection(selection.anchor, selection.active);
}

function sameSelections(left: readonly vscode.Selection[], right: readonly vscode.Selection[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (!left[index].isEqual(right[index])) return false;
  }
  return true;
}

function sameKeys(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const key of left) {
    if (!right.has(key)) return false;
  }
  return true;
}

function toNodeLike(symbol: RawSymbol): SymbolNodeLike | null {
  const enclosing = symbol.range ?? symbol.location?.range;
  const selection = symbol.selectionRange ?? symbol.location?.range ?? enclosing;
  if (!enclosing || !selection) return null;
  const children = symbol.children
    ?.map(toNodeLike)
    .filter((child): child is SymbolNodeLike => child !== null);
  return {
    name: symbol.name,
    range: {
      start: { line: enclosing.start.line, character: enclosing.start.character },
      end: { line: enclosing.end.line, character: enclosing.end.character },
    },
    selectionRange: {
      start: { line: selection.start.line, character: selection.start.character },
      end: { line: selection.end.line, character: selection.end.character },
    },
    children,
  };
}

function toRangeLike(range: vscode.Range): SymbolRangeLike {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  };
}

/** Flatten `SelectionRange` parents of an executeSelectionRangeProvider result. */
function flattenSelectionRanges(result: unknown): SymbolRangeLike[] {
  const ranges: SymbolRangeLike[] = [];
  if (!Array.isArray(result)) return ranges;
  for (const group of result) {
    if (group === null || typeof group !== 'object') continue;
    const entries: unknown[] = Array.isArray(group) ? group : [group];
    for (const entry of entries) {
      let current = entry as { range?: vscode.Range; parent?: unknown } | undefined;
      while (current && current.range) {
        ranges.push(toRangeLike(current.range));
        current = current.parent as typeof current;
      }
    }
  }
  return ranges;
}

function toInternalHit(like: SymbolHitLike, text: string): InternalHit {
  const multiLine = like.endLine !== like.line;
  return {
    surface: 0,
    line: like.line,
    start: like.start,
    end: like.end,
    text,
    endLine: multiLine ? like.endLine : undefined,
    name: like.name,
  };
}

/**
 * Flash controller. The editor captured at entry is authoritative; with
 * multi-window text flash, every participating surface is decorated and a
 * label jump focuses the hit's own editor.
 */
class Controller implements vscode.Disposable {
  private phase: Phase = 'off';
  private flash: FlashSession | null = null;

  private readonly status = new StatusBar();
  private readonly decorations = new DecorationManager();
  private readonly subscriptions: vscode.Disposable[] = [];

  private decoratedEditors = new Set<vscode.TextEditor>();
  private decorationCounts: DecorationCounts = { ...ZERO_DECORATION_COUNTS };
  /** Last text editor that held focus; used when `activeTextEditor` is null. */
  private lastFocusedEditor: vscode.TextEditor | null = vscode.window.activeTextEditor ?? null;
  /** Guards delayed re-assertions of the last flash jump. */
  private jumpSeq = 0;
  /** Restorable origin snapshots (max 30, newest last). */
  private originHistory: OriginEntry[] = [];
  /** Whole-document symbol candidates for the running symbol session. */
  private symbolCandidates: InternalHit[] = [];
  /** IME state: `compositionStart` was received, no Hangul text yet. */
  private compositionActive = false;
  /** Real IME text arrived: `query = base + tail` until it commits. */
  private composing = false;
  private compositionBase = '';
  private compositionTail = '';
  /** Newest composition key, held back because it matches a label. */
  private pendingCompositionKey: string | null = null;
  /** Selects the pending label when the syllable stops growing. */
  private pendingCompositionTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Flash ended while the IME was still composing: the rest of that
   * composition belongs to flash and must not reach the document.
   * Drain is released only by a new `compositionStart` or a non-Hangul `type`.
   */
  private drainingComposition = false;
  /** Jamo/chosung hit positions from the previous text recompute. */
  private previousKoreanKeys = new Set<string>();

  constructor() {
    this.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor((next) => this.onActiveEditorChanged(next)),
      vscode.window.onDidChangeTextEditorSelection((event) => this.onSelectionChanged(event)),
      vscode.workspace.onDidChangeTextDocument((event) => this.onDocumentChanged(event)),
      vscode.workspace.onDidChangeConfiguration((event) => this.onConfigurationChanged(event))
    );
    this.syncUi();
  }

  // ---------------------------------------------------------------- public

  async handleType(args: { text: string } | undefined): Promise<unknown> {
    const text = args?.text ?? '';
    if (this.phase === 'flash') {
      if (text.length === 0) return undefined;
      if (this.composing) {
        if (isHangulText(text)) {
          this.compositionTail += text;
          this.applyCompositionTail();
          return undefined;
        }
        // A non-Hangul character commits the IME text, then acts as ordinary
        // flash input (label jump, multi-cursor or query extension).
        this.commitComposition();
        const keys = hangulToKeys(text);
        if (keys.length > 0) await this.handleFlashText(keys);
        return undefined;
      }
      if (this.compositionActive) {
        if (isHangulText(text)) {
          this.beginComposition(text);
          return undefined;
        }
        // `compositionStart` without Hangul text is spurious (VS Code/CDP
        // typing emits it for latin input): drop it and type normally.
        this.resetComposition();
      }
      const keys = hangulToKeys(text);
      if (keys.length === 0) return undefined;
      await this.handleFlashText(keys);
      return undefined;
    }
    if (this.drainingComposition) {
      if (text.length === 0) return undefined;
      if (isHangulText(text)) return undefined; // leftover composition commit — never reach the document
      this.drainingComposition = false;
    }
    return vscode.commands.executeCommand('default:type', args ?? { text });
  }

  async handleCompositionStart(): Promise<unknown> {
    if (this.phase === 'flash' && this.flash) {
      this.compositionActive = true;
      this.composing = false;
      this.compositionBase = this.flash.query;
      this.compositionTail = '';
      this.clearPendingKey();
      return undefined;
    }
    this.drainingComposition = false;
    return vscode.commands.executeCommand('default:compositionStart');
  }

  async handleCompositionEnd(): Promise<unknown> {
    if (this.phase === 'flash' && this.flash) {
      if (this.composing) {
        if (this.pendingCompositionKey !== null) {
          const key = this.pendingCompositionKey;
          this.resetComposition();
          await this.handleFlashText(key);
          return undefined;
        }
        this.commitComposition();
        return undefined;
      }
      this.resetComposition();
      return undefined;
    }
    if (this.drainingComposition) return undefined; // do not release: commit deltas may still arrive
    return vscode.commands.executeCommand('default:compositionEnd');
  }

  async handleReplacePreviousChar(
    args: { text?: string; replaceCharCnt?: number } | undefined
  ): Promise<unknown> {
    if (this.phase === 'flash' && this.flash) {
      const text = args?.text ?? '';
      if (this.composing) {
        const count = Math.max(0, args?.replaceCharCnt ?? 0);
        const remove = Math.min(count, this.compositionTail.length);
        const kept =
          remove > 0 ? this.compositionTail.slice(0, -remove) : this.compositionTail;
        this.compositionTail = kept + text;
        this.applyCompositionTail();
        return undefined;
      }
      if (this.compositionActive && isHangulText(text)) {
        this.beginComposition(text);
      }
      return undefined;
    }
    if (this.drainingComposition) return undefined;
    return vscode.commands.executeCommand(
      'default:replacePreviousChar',
      args ?? { text: '', replaceCharCnt: 0 }
    );
  }

  /**
   * VS Code sends composition updates through `compositionType` instead of
   * `replacePreviousChar` when the caret is not right after the composed text,
   * e.g. once a label jump moved it.
   */
  async handleCompositionType(args: CompositionTypeArgs | undefined): Promise<unknown> {
    if (this.phase === 'flash' && this.flash) {
      return this.handleReplacePreviousChar({
        text: args?.text,
        replaceCharCnt: args?.replacePrevCharCnt,
      });
    }
    if (this.drainingComposition) return undefined; // leftover composition — swallow and keep draining
    return vscode.commands.executeCommand('default:compositionType', args);
  }

  startFlash(): void {
    this.startTextFlash(false);
  }

  startSelectionFlash(): void {
    this.startTextFlash(true);
  }

  async startSymbolFlash(): Promise<void> {
    const editor = this.resolveFlashEditor();
    if (!editor) {
      void vscode.window.setStatusBarMessage(NO_EDITOR_MESSAGE, 2000);
      return;
    }

    let raw: unknown;
    try {
      raw = await vscode.commands.executeCommand(
        'vscode.executeDocumentSymbolProvider',
        editor.document.uri
      );
    } catch {
      raw = undefined;
    }
    const symbols = Array.isArray(raw) ? (raw as RawSymbol[]) : [];
    const nodes = symbols
      .filter((symbol) => symbol && typeof symbol.name === 'string')
      .map(toNodeLike)
      .filter((node): node is SymbolNodeLike => node !== null);
    const likes = nodes.length > 0 ? symbolHits(nodes) : [];
    if (likes.length === 0) {
      void vscode.window.setStatusBarMessage(NO_SYMBOL_MESSAGE, 2000);
      return;
    }

    this.symbolCandidates = likes.map((like) => toInternalHit(like, like.name));
    this.beginSession('symbol', editor, '', null);
  }

  async startScopeFlash(): Promise<void> {
    const editor = this.resolveFlashEditor();
    if (!editor) {
      void vscode.window.setStatusBarMessage(NO_EDITOR_MESSAGE, 2000);
      return;
    }

    const cursor = editor.selection.active;
    let raw: unknown;
    try {
      raw = await vscode.commands.executeCommand(
        'vscode.executeSelectionRangeProvider',
        editor.document.uri,
        [cursor]
      );
    } catch {
      raw = undefined;
    }
    const ranges = flattenSelectionRanges(raw);
    const likes = ranges.length > 0 ? scopeHits(ranges) : [];
    if (likes.length === 0) {
      void vscode.window.setStatusBarMessage(NO_SCOPE_MESSAGE, 2000);
      return;
    }

    const hits = likes.map((like) => {
      const range = new vscode.Range(
        new vscode.Position(like.line, like.start),
        new vscode.Position(like.endLine, like.end)
      );
      return toInternalHit(like, editor.document.getText(range));
    });
    this.beginSession('scope', editor, '', null);
    const session = this.flash;
    if (session) {
      session.surfaces[0].hits = hits;
      this.recompute();
    }
  }

  startLineHints(): void {
    this.startHints('line');
  }

  startWordHints(): void {
    this.startHints('word');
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
    if (this.composing) {
      if (this.compositionTail.length > 0) {
        this.compositionTail = Array.from(this.compositionTail).slice(0, -1).join('');
        this.applyCompositionTail();
        return;
      }
      this.commitComposition();
    } else if (this.compositionActive) {
      this.resetComposition();
    }
    if (session.mode !== 'text' && session.mode !== 'symbol') return;
    // Removing the last UTF-16 unit is a no-op on an empty query: flash stays
    // alive. Honour JS `slice` semantics for surrogate pairs exactly.
    session.query = session.query.slice(0, -1);
    this.recompute();
  }

  async acceptNearest(): Promise<void> {
    const session = this.flash;
    if (this.phase !== 'flash' || !session) return;
    const nearest = this.nearestHit(session);
    if (!nearest) return;
    await this.jumpTo(nearest);
  }

  async backToOrigin(): Promise<void> {
    if (this.flash) this.cancelFlash();
    // Stop any pending jump re-assertion from overwriting the restore.
    this.jumpSeq += 1;

    while (this.originHistory.length > 0) {
      const entry = this.originHistory.pop() as OriginEntry;
      // Match the exact TextDocument instance: VS Code can reuse an untitled
      // URI across a close/open, and a stale entry must not restore into the
      // new document.
      let editor = vscode.window.visibleTextEditors.find(
        (candidate) => candidate.document === entry.document
      );
      if (!editor) {
        if (!vscode.workspace.textDocuments.includes(entry.document)) continue;
        const options: vscode.TextDocumentShowOptions = { preserveFocus: false, preview: false };
        if (entry.viewColumn !== undefined) options.viewColumn = entry.viewColumn;
        try {
          editor = await vscode.window.showTextDocument(entry.document, options);
        } catch {
          continue;
        }
      } else if (vscode.window.activeTextEditor !== editor) {
        // A visible editor in another split still has to take focus back.
        const options: vscode.TextDocumentShowOptions = { preserveFocus: false, preview: false };
        if (editor.viewColumn !== undefined) options.viewColumn = editor.viewColumn;
        try {
          editor = await vscode.window.showTextDocument(editor.document, options);
        } catch {
          /* Keep the visible editor instance. */
        }
      }

      editor.selections = entry.selections.map(copySelection);
      editor.revealRange(
        entry.selections[0],
        vscode.TextEditorRevealType.InCenterIfOutsideViewport
      );
      this.syncUi();
      return;
    }
    this.syncUi();
  }

  selectAllHits(): void {
    const session = this.flash;
    if (!session || session.mode !== 'text' || session.query.length === 0) return;
    const primary = session.surfaces[0];
    if (!primary || primary.hits.length === 0) return;

    const unique = new Map<string, vscode.Selection>();
    for (const hit of primary.hits) {
      const key = `${hit.line}:${hit.start}:${hit.end}`;
      if (unique.has(key)) continue;
      unique.set(
        key,
        new vscode.Selection(
          new vscode.Position(hit.line, hit.start),
          new vscode.Position(hit.line, hit.end)
        )
      );
    }

    primary.editor.selections = [...unique.values()];
    this.phase = 'off';
    this.flash = null;
    this.drainComposition();
    this.clearDecorations();
    this.syncUi();
  }

  debugState(): DebugState {
    const session = this.flash;
    const config = readConfig();

    const hits: DebugState['hits'] = [];
    const surfaces: DebugState['surfaces'] = [];
    if (session) {
      for (let index = 0; index < session.surfaces.length; index++) {
        const surface = session.surfaces[index];
        surfaces.push({
          uri: surface.editor.document.uri.toString(),
          hits: surface.hits.length,
          labels: surface.labeled.length,
        });
        for (const hit of surface.labeled) {
          hits.push({
            label: hit.label,
            line: hit.line,
            start: hit.start,
            end: hit.end,
            text: hit.text,
            surface: hit.surface ?? index,
          });
        }
      }
    }

    return {
      phase: this.phase,
      mode: session?.mode ?? null,
      searchMode: searchModeOf(session),
      query: session ? session.query : '',
      hits,
      surfaces,
      decorations: { ...this.decorationCounts },
      statusText: formatStatus(this.phase, session),
      canReturn: this.originHistory.length > 0,
      historyDepth: this.originHistory.length,
      labelPlacement: config.labelPlacement,
      autoScroll: config.autoScroll,
      multiWindow: config.multiWindow,
    };
  }

  dispose(): void {
    this.flash = null;
    this.phase = 'off';
    this.resetComposition();
    this.clearDecorations();
    for (const subscription of this.subscriptions) subscription.dispose();
    this.subscriptions.length = 0;
    this.originHistory = [];
    this.decorations.dispose();
    this.status.dispose();
    void vscode.commands.executeCommand('setContext', 'lazyvimFlash.flashActive', false);
    void vscode.commands.executeCommand('setContext', 'lazyvimFlash.canReturn', false);
  }

  // ------------------------------------------------------------- sessions

  private beginSession(
    mode: FlashMode,
    editor: vscode.TextEditor,
    query: string,
    anchor: vscode.Position | null
  ): FlashSession {
    this.resetComposition();
    this.drainingComposition = false;
    this.previousKoreanKeys.clear();
    this.clearDecorations();
    const session: FlashSession = {
      mode,
      surfaces: [{ editor, hits: [], labeled: [] }],
      primary: editor,
      query,
      anchor,
      entryCursor: editor.selection.active,
      previousLabels: new Map(),
      autoScrolledQuery: null,
      selectMode: false,
      lastQuery: '',
    };
    this.flash = session;
    this.phase = 'flash';
    this.recompute();
    return session;
  }

  private startTextFlash(selectionMode: boolean): void {
    const editor = this.resolveFlashEditor();
    if (!editor) {
      void vscode.window.setStatusBarMessage(NO_EDITOR_MESSAGE, 2000);
      return;
    }

    const selection = editor.selection;
    // Column/block selection becomes one selection per line, so more than one
    // selection means the primary range is not the whole user selection.
    const multi = editor.selections.length > 1;
    const anchor = selectionMode
      ? multi || selection.isEmpty
        ? selection.active
        : selection.anchor
      : multi || selection.isEmpty
        ? null
        : selection.anchor;

    this.beginSession('text', editor, '', anchor);
    const session = this.flash;
    if (session) session.selectMode = selectionMode;
  }

  private startHints(mode: 'line' | 'word'): void {
    const editor = this.resolveFlashEditor();
    if (!editor) {
      void vscode.window.setStatusBarMessage(NO_EDITOR_MESSAGE, 2000);
      return;
    }
    this.beginSession(mode, editor, '', null);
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
    const grew =
      session.mode === 'text' &&
      session.query.length > session.lastQuery.length &&
      session.query.startsWith(session.lastQuery);
    const reuse = config.labelReuse && grew;

    switch (session.mode) {
      case 'text':
        this.recomputeText(session, config, reuse);
        break;
      case 'symbol':
        this.recomputeSymbol(session, config);
        break;
      case 'scope':
        this.recomputeScope(session, config);
        break;
      case 'line':
      case 'word':
        this.recomputeHint(session, config);
        break;
    }

    this.render(config);
    this.syncUi();
    this.maybeAutoScroll(session, config);
  }

  private recomputeText(session: FlashSession, config: FlashConfig, reuse: boolean): void {
    session.surfaces = this.buildTextSurfaces(session.primary, config);
    // Jamo/chosung prefix hits compete for label slots. When their positions
    // change between queries (a Hangul run stops matching a Latin/jamo query),
    // a label held by the vanished hit would stay unused and surviving exact
    // hits would keep labels inherited from the larger hit set (e.g. the
    // `f` → `fl` step leaves the nearest label at `d` instead of `a`).
    // Reusing labels only across an unchanged jamo/chosung hit set keeps the
    // surviving-label rule without that gap.
    const koreanKeys = this.currentKoreanKeys(session, config);
    const previous =
      reuse && sameKeys(koreanKeys, this.previousKoreanKeys)
        ? session.previousLabels
        : undefined;
    const labeled = computeTextSearch(
      session.surfaces,
      session.query,
      config.smartCase,
      session.entryCursor,
      config.labelCharset,
      config.koreanJamo,
      config.koreanChosung,
      previous
    );

    this.previousKoreanKeys = koreanKeys;
    session.previousLabels.clear();
    for (const hit of labeled) session.previousLabels.set(labelKey(hit), hit.label);
    session.lastQuery = session.query;
  }

  /** Positions of the jamo/chosung prefix hits the current query produces. */
  private currentKoreanKeys(session: FlashSession, config: FlashConfig): Set<string> {
    const keys = new Set<string>();
    if (!config.koreanJamo && !config.koreanChosung) return keys;
    for (let index = 0; index < session.surfaces.length; index++) {
      const lines = collectVisibleLines(session.surfaces[index].editor);
      if (config.koreanJamo) {
        for (const hit of findJamoHits(lines, session.query)) {
          keys.add(`${index}:${hit.line}:${hit.start}`);
        }
      }
      if (config.koreanChosung) {
        for (const hit of findChosungHits(lines, session.query)) {
          keys.add(`${index}:${hit.line}:${hit.start}`);
        }
      }
    }
    return keys;
  }

  private recomputeSymbol(session: FlashSession, config: FlashConfig): void {
    const needle = session.query.toLowerCase();
    const filtered = this.symbolCandidates.filter((hit) =>
      (hit.name ?? hit.text).toLowerCase().includes(needle)
    );
    const surface = session.surfaces[0] as FlashSurface;
    for (const hit of filtered) hit.surface = 0;
    // Symbol labels are uppercase so lowercase typing filters symbol names
    // instead of jumping to the first symbol whose label happens to be that
    // letter. Shift+letter (the label itself) jumps.
    const symbolCharset = labelChars(config.labelCharset).join('').toUpperCase();
    computeHintLabels(surface, filtered, session.entryCursor, symbolCharset);
  }

  private recomputeScope(session: FlashSession, config: FlashConfig): void {
    const surface = session.surfaces[0] as FlashSurface;
    const chars = labelChars(config.labelCharset);
    const count = Math.min(chars.length, 26, surface.hits.length);
    surface.labeled = [];
    for (let index = 0; index < count; index++) {
      surface.labeled.push({ ...surface.hits[index], label: chars[index], surface: 0 });
    }
  }

  private recomputeHint(session: FlashSession, config: FlashConfig): void {
    const surface = session.surfaces[0] as FlashSurface;
    const lines = collectVisibleLines(surface.editor);
    const hits =
      session.mode === 'line' ? lineStartHits(lines) : wordStartHits(lines);
    for (const hit of hits) hit.surface = 0;
    computeHintLabels(surface, hits, session.entryCursor, config.labelCharset);
  }

  private buildTextSurfaces(primary: vscode.TextEditor, config: FlashConfig): FlashSurface[] {
    const surfaces: FlashSurface[] = [{ editor: primary, hits: [], labeled: [] }];
    if (!config.multiWindow || this.isDiffSurface()) return surfaces;

    const seen = new Set([primary.document.uri.toString()]);
    for (const editor of vscode.window.visibleTextEditors) {
      const key = editor.document.uri.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      surfaces.push({ editor, hits: [], labeled: [] });
    }
    return surfaces;
  }

  private isDiffSurface(): boolean {
    const input = this.activeTabInput();
    if (!input) return false;
    if (Array.isArray(input.textDiffs)) return true;
    return input.original !== undefined && input.modified !== undefined;
  }

  private maybeAutoScroll(session: FlashSession, config: FlashConfig): void {
    if (session.mode !== 'text' || session.query.length === 0 || !config.autoScroll) return;
    if (session.autoScrolledQuery === session.query) return;

    let total = 0;
    for (const surface of session.surfaces) total += surface.hits.length;
    if (total > 0) return;

    session.autoScrolledQuery = session.query;
    const lines = collectAllLines(session.primary.document);
    const hits = findExactMatches(lines, session.query, {
      caseSensitive: isCaseSensitiveQuery(session.query, config.smartCase),
    });
    // Exact matches win over jamo-prefix and chosung matches at the same
    // position; jamo wins over chosung.
    const seen = new Set(hits.map((hit) => `${hit.line}:${hit.start}`));
    const addKorean = (found: readonly SearchHit[]): void => {
      for (const hit of found) {
        const key = `${hit.line}:${hit.start}`;
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push(hit);
      }
    };
    if (config.koreanJamo) addKorean(findJamoHits(lines, session.query));
    if (config.koreanChosung) addKorean(findChosungHits(lines, session.query));
    if (hits.length === 0) return;

    const columns = columnWidth(lines);
    const cursor = { line: session.entryCursor.line, character: session.entryCursor.character };
    let nearest = hits[0];
    let best = labelDistance(nearest, cursor, columns);
    for (const hit of hits) {
      const distance = labelDistance(hit, cursor, columns);
      if (distance < best) {
        best = distance;
        nearest = hit;
      }
    }

    const range = new vscode.Range(nearest.line, nearest.start, nearest.line, nearest.end);
    session.primary.revealRange(range, vscode.TextEditorRevealType.InCenter);
    this.waitForReveal(session, session.query, nearest.line, 0);
  }

  /** Recompute once the revealed line is rendered (bounded polling). */
  private waitForReveal(
    session: FlashSession,
    query: string,
    line: number,
    attempt: number
  ): void {
    setTimeout(
      () => {
        if (this.flash !== session || session.query !== query) return;
        const visible = session.primary.visibleRanges.some(
          (range) => range.start.line <= line && range.end.line >= line
        );
        if (visible || attempt >= 10) {
          this.recompute();
          return;
        }
        this.waitForReveal(session, query, line, attempt + 1);
      },
      attempt === 0 ? 30 : 20
    );
  }

  private render(config: FlashConfig): void {
    const session = this.flash;
    if (!session) return;

    const counts: DecorationCounts = { ...ZERO_DECORATION_COUNTS };
    const active = new Set<vscode.TextEditor>();
    for (let index = 0; index < session.surfaces.length; index++) {
      const surface = session.surfaces[index];
      const applied = this.decorations.apply(
        surface.editor,
        surface.hits,
        surface.labeled,
        index === 0 ? formatFlashPrompt(session) : null,
        config.labelPlacement
      );
      counts.match += applied.match;
      counts.label += applied.label;
      counts.prompt += applied.prompt;
      active.add(surface.editor);
      this.decoratedEditors.add(surface.editor);
    }

    for (const editor of [...this.decoratedEditors]) {
      if (active.has(editor)) continue;
      this.decorations.clear(editor);
      this.decoratedEditors.delete(editor);
    }
    this.decorationCounts = counts;
  }

  private handleFlashText(text: string): Promise<void> | void {
    const session = this.flash;
    if (!session || text.length === 0) return;
    switch (session.mode) {
      case 'symbol':
        return this.handleSymbolInput(session, text);
      case 'scope':
        return this.handleScopeInput(session, text);
      case 'line':
      case 'word':
        return this.handleHintInput(session, text);
      case 'text':
      default:
        return this.handleTextInput(session, text);
    }
  }

  private async handleTextInput(session: FlashSession, text: string): Promise<void> {
    if (text.length === 1) {
      const labeled = this.findLabel(session, text);
      if (labeled) {
        await this.jumpTo(labeled);
        return;
      }

      // Shift+label adds a cursor without changing the query or labels.
      const extension = this.findShiftLabel(session, text);
      if (extension) {
        this.addCursorAt(extension);
        return;
      }
    }

    if (!isPrintableText(text)) return;
    session.query += text;
    this.recompute();
  }

  private async handleSymbolInput(session: FlashSession, text: string): Promise<void> {
    if (text.length === 1) {
      const labeled = this.findLabel(session, text);
      if (labeled) {
        await this.jumpTo(labeled);
        return;
      }
    }
    if (!isPrintableText(text)) return;
    session.query += text;
    this.recompute();
  }

  private async handleScopeInput(session: FlashSession, text: string): Promise<void> {
    if (text.length !== 1) return;
    const labeled = this.findLabel(session, text);
    if (labeled) await this.jumpTo(labeled);
  }

  private async handleHintInput(session: FlashSession, text: string): Promise<void> {
    if (text.length !== 1) return;
    const labeled = this.findLabel(session, text);
    if (labeled) await this.jumpTo(labeled);
  }

  private findLabel(session: FlashSession, label: string): LabeledHit | undefined {
    for (const surface of session.surfaces) {
      const hit = surface.labeled.find((candidate) => candidate.label === label);
      if (hit) return hit;
    }
    return undefined;
  }

  private findShiftLabel(session: FlashSession, text: string): LabeledHit | undefined {
    for (const surface of session.surfaces) {
      const hit = surface.labeled.find(
        (candidate) => candidate.label !== text && candidate.label.toUpperCase() === text
      );
      if (hit) return hit;
    }
    return undefined;
  }

  private nearestHit(session: FlashSession): LabeledHit | undefined {
    if (session.mode !== 'text') return session.surfaces[0]?.labeled[0];
    const columns = columnWidth(collectVisibleLines(session.primary));
    const cursor = {
      line: session.entryCursor.line,
      character: session.entryCursor.character,
    };
    let nearest: LabeledHit | undefined;
    let best = Number.POSITIVE_INFINITY;
    for (const surface of session.surfaces) {
      for (const hit of surface.labeled) {
        const distance = labelDistance(hit, cursor, columns);
        if (distance < best) {
          best = distance;
          nearest = hit;
        }
      }
    }
    return nearest;
  }

  private editorForHit(session: FlashSession, hit: LabeledHit): vscode.TextEditor {
    return session.surfaces[hit.surface ?? 0]?.editor ?? session.primary;
  }

  private selectionForHit(session: FlashSession, hit: LabeledHit): vscode.Selection {
    if (session.mode === 'scope') {
      const endLine = (hit as InternalHit).endLine ?? hit.line;
      return new vscode.Selection(
        new vscode.Position(hit.line, hit.start),
        new vscode.Position(endLine, hit.end)
      );
    }
    const target = new vscode.Position(hit.line, hit.start);
    if (session.selectMode) {
      return new vscode.Selection(session.anchor ?? target, target);
    }
    if (session.anchor) return new vscode.Selection(session.anchor, target);
    return new vscode.Selection(target, target);
  }

  /** Add a selection/cursor at `hit` and keep flash open. */
  private addCursorAt(hit: LabeledHit): void {
    const session = this.flash;
    if (!session) return;

    const editor = this.editorForHit(session, hit);
    const target = new vscode.Position(hit.line, hit.start);
    // In selection mode an anchor-based second range would overlap the first
    // and VS Code collapses overlapping ranges; add an empty cursor instead.
    const selection = session.selectMode
      ? new vscode.Selection(target, target)
      : this.selectionForHit(session, hit);
    if (editor.selections.some((current) => current.isEqual(selection))) return;
    editor.selections = [...editor.selections, selection];
  }

  private async jumpTo(hit: LabeledHit): Promise<void> {
    const session = this.flash;
    if (!session) return;

    const targetEditor = this.editorForHit(session, hit);
    const expected = this.selectionForHit(session, hit);
    const before = targetEditor.selection;

    this.pushOrigin(session.primary);

    this.phase = 'off';
    this.flash = null;
    this.drainComposition();
    this.clearDecorations();

    let editor = targetEditor;
    if (vscode.window.activeTextEditor !== targetEditor) {
      try {
        editor = await vscode.window.showTextDocument(targetEditor.document, {
          viewColumn: targetEditor.viewColumn,
          preserveFocus: false,
          preview: false,
        });
      } catch {
        editor = targetEditor;
      }
    }

    editor.selection = expected;
    editor.revealRange(
      new vscode.Range(expected.start, expected.end),
      vscode.TextEditorRevealType.InCenterIfOutsideViewport
    );
    this.syncUi();
    this.reassertJumpSelection(editor, expected, before);
  }

  private pushOrigin(primary: vscode.TextEditor): void {
    const selections = primary.selections.map(copySelection);
    const document = primary.document;
    const last = this.originHistory[this.originHistory.length - 1];
    if (
      last &&
      last.document === document &&
      last.viewColumn === primary.viewColumn &&
      sameSelections(last.selections, selections)
    ) {
      return;
    }

    this.originHistory.push({ document, viewColumn: primary.viewColumn, selections });
    if (this.originHistory.length > MAX_ORIGIN_ENTRIES) this.originHistory.shift();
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

  /** Start a composition with `text` as its first tail character. */
  private beginComposition(text: string): void {
    const session = this.flash;
    if (!session) return;
    this.composing = true;
    this.clearPendingKey();
    this.compositionTail = text;
    this.applyCompositionTail();
  }

  /** Mirror `compositionBase + hangulToKeys(tail)` into the query. */
  private applyCompositionTail(): void {
    const session = this.flash;
    if (!session) return;
    const next = this.compositionBase + hangulToKeys(this.compositionTail);
    // The key this update added on top of the query, if it is exactly one:
    // a new jamo (`ㅁ`) or a final consonant joining the syllable (하 → 함).
    const added = next.startsWith(session.query) ? next.slice(session.query.length) : '';
    if (added.length === 1 && this.findLabel(session, added) !== undefined) {
      // It may select the label or start/extend a syllable. Keep the query and
      // labels as they are until the syllable grows, commits or stays put.
      this.holdPendingKey(session, added);
      return;
    }
    this.clearPendingKey();
    if (session.query !== next) {
      session.query = next;
      this.recompute();
    }
  }

  /** Hold a label key; it selects the label unless the syllable grows. */
  private holdPendingKey(session: FlashSession, key: string): void {
    if (this.pendingCompositionKey === key) return;
    this.clearPendingKey();
    this.pendingCompositionKey = key;
    // Only text/symbol sessions have a query the syllable could extend.
    const hasQuery = session.mode === 'text' || session.mode === 'symbol';
    this.pendingCompositionTimer = setTimeout(
      () => {
        if (this.flash !== session || this.pendingCompositionKey !== key) return;
        this.clearPendingKey();
        void this.handleFlashText(key);
      },
      hasQuery ? COMPOSITION_LABEL_HOLD_MS : 0
    );
  }

  private clearPendingKey(): void {
    clearTimeout(this.pendingCompositionTimer);
    this.pendingCompositionTimer = undefined;
    this.pendingCompositionKey = null;
  }

  /** Commit the in-flight IME text into the query and clear IME state. */
  private commitComposition(): void {
    const session = this.flash;
    if (session && this.composing) {
      const next = this.compositionBase + hangulToKeys(this.compositionTail);
      if (session.query !== next) {
        session.query = next;
        this.recompute();
      }
    }
    this.resetComposition();
  }

  private resetComposition(): void {
    this.compositionActive = false;
    this.composing = false;
    this.compositionBase = '';
    this.compositionTail = '';
    this.clearPendingKey();
  }

  /** End-of-session reset: swallow what is left of a running composition. */
  private drainComposition(): void {
    if (this.compositionActive || this.composing) this.drainingComposition = true;
    this.resetComposition();
  }

  private cancelFlash(): void {
    if (!this.flash) return;
    this.drainComposition();
    this.phase = 'off';
    this.flash = null;
    this.clearDecorations();
    this.syncUi();
  }

  private clearDecorations(): void {
    for (const editor of this.decoratedEditors) {
      this.decorations.clear(editor);
    }
    this.decoratedEditors.clear();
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
    void vscode.commands.executeCommand(
      'setContext',
      'lazyvimFlash.canReturn',
      this.originHistory.length > 0
    );
  }

  // ------------------------------------------------------------- surfaces

  private activeTabInput(): SurfaceTabInput | undefined {
    return vscode.window.tabGroups.activeTabGroup.activeTab?.input as
      | SurfaceTabInput
      | undefined;
  }

  /** The editor flash may use on the active surface. */
  private resolveFlashEditor(): vscode.TextEditor | null {
    return resolveSurfaceEditor(
      vscode.window.activeTextEditor ?? null,
      this.lastFocusedEditor,
      vscode.window.visibleTextEditors,
      this.activeTabInput()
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
    // Any active-editor change away from the captured primary ends the flash
    // (decorations on every touched surface are cleared by `cancelFlash`).
    if (!next || next !== session.primary) this.cancelFlash();
  }

  private onSelectionChanged(event: vscode.TextEditorSelectionChangeEvent): void {
    this.lastFocusedEditor = event.textEditor;
  }

  private onDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
    const session = this.flash;
    // Dirty-state events carry no edits, and edits to documents without labels
    // (background files, output channels) cannot invalidate a hit.
    if (!session || event.contentChanges.length === 0) return;
    if (session.surfaces.some((surface) => surface.editor.document === event.document)) {
      this.cancelFlash();
    }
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
    vscode.commands.registerCommand('lazyvimFlash.flashSelect', () =>
      controller.startSelectionFlash()
    ),
    vscode.commands.registerCommand('lazyvimFlash.symbolFlash', () =>
      controller.startSymbolFlash()
    ),
    vscode.commands.registerCommand('lazyvimFlash.scopeFlash', () =>
      controller.startScopeFlash()
    ),
    vscode.commands.registerCommand('lazyvimFlash.lineHints', () => controller.startLineHints()),
    vscode.commands.registerCommand('lazyvimFlash.wordHints', () => controller.startWordHints()),
    vscode.commands.registerCommand('lazyvimFlash.backToOrigin', () =>
      controller.backToOrigin()
    ),
    vscode.commands.registerCommand('lazyvimFlash.selectAllHits', () =>
      controller.selectAllHits()
    ),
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
      }),
      vscode.commands.registerCommand('compositionStart', () => {
        if (activeController) return activeController.handleCompositionStart();
        return vscode.commands.executeCommand('default:compositionStart');
      }),
      vscode.commands.registerCommand('compositionEnd', () => {
        if (activeController) return activeController.handleCompositionEnd();
        return vscode.commands.executeCommand('default:compositionEnd');
      }),
      vscode.commands.registerCommand(
        'replacePreviousChar',
        (args: { text?: string; replaceCharCnt?: number } | undefined) => {
          if (activeController) return activeController.handleReplacePreviousChar(args);
          return vscode.commands.executeCommand(
            'default:replacePreviousChar',
            args ?? { text: '', replaceCharCnt: 0 }
          );
        }
      ),
      vscode.commands.registerCommand(
        'compositionType',
        (args: CompositionTypeArgs | undefined) => {
          if (activeController) return activeController.handleCompositionType(args);
          return vscode.commands.executeCommand('default:compositionType', args);
        }
      )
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
