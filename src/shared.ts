/**
 * Shared, FROZEN contracts for the LazyVim Flash VS Code extension.
 *
 * Every parallel work item compiles against these types. Do not change this
 * file without stopping and reporting to Hermes: the other work items depend
 * on the exact shapes below.
 *
 * All offsets are UTF-16 code units (the unit VS Code uses for
 * `Position.character` and `Range`), 0-based.
 */

/** One full document line, as seen by the search engine. */
export interface TextLine {
  /** 0-based absolute document line number. */
  line: number;
  /** Full text of the line, without the trailing newline. */
  text: string;
}

/** A single search result inside one line. */
export interface SearchHit {
  /** 0-based absolute document line. */
  line: number;
  /** Inclusive start offset in the line text. */
  start: number;
  /** Exclusive end offset in the line text. */
  end: number;
  /** The matched text: `text.slice(start, end)`. */
  text: string;
}

/** Fuzzy subsequence result. */
export interface FuzzyHit extends SearchHit {
  /** Lower is better. Ranking is deterministic (see SPEC-core.md). */
  score: number;
}

/** Search hit with an assigned hint label. */
export interface LabeledHit extends SearchHit {
  /** Single character from `LabelOptions.charset`. */
  label: string;
}

export interface CursorPosition {
  line: number;
  character: number;
}

export interface ExactOptions {
  /**
   * true      -> case-sensitive
   * false     -> case-insensitive (only Latin letters are folded)
   * undefined -> smart case: sensitive only if the query contains an
   *              uppercase Latin letter
   */
  caseSensitive?: boolean;
}

export interface FuzzyOptions extends ExactOptions {}

export interface LabelOptions {
  /** Ordered label characters, e.g. "asdfghjklqwertyuiopzxcvbnm". */
  charset: string;
  /** Nearest hit (by distance) receives the first character. */
  cursor: CursorPosition;
  /** Characters that must not be used as labels (continuation collisions). */
  exclude?: ReadonlySet<string>;
  /** Maximum number of labeled hits. Defaults to charset.length. */
  maxLabels?: number;
}

/** Phases exposed by the debug state command. */
export type Phase = 'off' | 'nav' | 'visual' | 'visualLine' | 'flash';

export type SearchMode = 'exact' | 'fuzzy' | 'char';

/** Shape returned by `lazyvimFlash._debugState` (used by E2E tests). */
export interface DebugState {
  navMode: boolean;
  phase: Phase;
  searchMode: SearchMode | null;
  /** Current flash query (empty string when not flashing). */
  query: string;
  /** For char flash: the target character awaiting a label. */
  charTarget: string | null;
  /** Labeled hits currently rendered (label kept in nearest-first order). */
  hits: Array<{ label: string; line: number; start: number; end: number; text: string }>;
  /** Number of applied decoration ranges per decoration type. */
  decorations: { match: number; label: number; charHint: number; prompt: number };
  /** Text currently shown by the status bar item. */
  statusText: string;
  /** `TextEditorCursorStyle` value currently applied. */
  cursorStyle: number;
  /** Authoritative nav-layer cursor (null when the layer/tracking is off). */
  trackedCursor?: { line: number; character: number } | null;
  /**
   * Authoritative nav-layer anchor. Null for an empty tracked selection in
   * nav mode; visual phases keep the anchor (which may equal the cursor).
   */
  trackedAnchor?: { line: number; character: number } | null;
}
