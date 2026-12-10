/**
 * Shared contracts for the LazyVim Flash VS Code extension (v4.1).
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
  /** Surface index: 0 is the captured/primary editor. */
  surface?: number;
  /** 0-based absolute document line. */
  line: number;
  /** Inclusive start offset in the line text. */
  start: number;
  /** Exclusive end offset in the line text. */
  end: number;
  /** The matched text: `text.slice(start, end)`. */
  text: string;
}

/** Search hit with an assigned hint label. */
export interface LabeledHit extends SearchHit {
  /** Single label character assigned by `assignLabels`. */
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

export interface LabelOptions {
  /** Ordered label characters, e.g. "asdfghjklqwertyuiopzxcvbnm". */
  charset: string;
  /** Nearest hit (by linear distance) receives the first character. */
  cursor: CursorPosition;
  /** Virtual column width used by the linear distance formula. */
  columns: number;
  /** Characters that must not be used as labels (continuation collisions). */
  exclude?: ReadonlySet<string>;
  /** Maximum number of labeled hits. Defaults to charset.length. */
  maxLabels?: number;
  /**
   * Labels assigned by the previous recompute of the same flash session, keyed
   * by `${surface}:${line}:${start}`. Surviving positions keep their label.
   */
  previousLabels?: ReadonlyMap<string, string>;
}

/** Phases exposed by the debug state command. */
export type Phase = 'off' | 'flash';

/** Flash modes; `text` is the only one that uses an exact text query. */
export type FlashMode = 'text' | 'symbol' | 'scope' | 'line' | 'word';

/** Debug search-mode label; `exact` is the historical name for text mode. */
export type SearchMode = 'exact' | 'symbol' | 'scope' | 'line' | 'word';

export type LabelPlacement = 'before' | 'after';

/** Shape returned by `lazyvimFlash._debugState` (used by E2E tests). */
export interface DebugState {
  phase: Phase;
  mode: FlashMode | null;
  searchMode: SearchMode | null;
  /** Current flash query (empty string when not flashing). */
  query: string;
  /**
   * Labeled hits currently rendered, aggregated across surfaces (primary
   * first) in flash.nvim distance order per surface.
   */
  hits: Array<{
    label: string;
    line: number;
    start: number;
    end: number;
    text: string;
    surface?: number;
  }>;
  /** Per-surface summary, primary first. */
  surfaces: Array<{ uri: string; hits: number; labels: number }>;
  /** Number of applied decoration ranges per decoration type. */
  decorations: { match: number; label: number; prompt: number };
  /** Text currently shown by the status bar item. */
  statusText: string;
  /** True while at least one origin entry can be restored. */
  canReturn: boolean;
  /** Number of origin history entries (max 30). */
  historyDepth: number;
  labelPlacement: LabelPlacement;
  autoScroll: boolean;
  multiWindow: boolean;
}
