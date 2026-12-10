import * as vscode from 'vscode';
import { findChosungHits, findJamoHits } from './core/hangul';
import { assignLabels, labelChars } from './core/labels';
import { continuationChars, findExactMatches, isCaseSensitiveQuery } from './core/search';
import type {
  FlashMode,
  LabeledHit,
  LabelOptions,
  SearchHit,
  TextLine,
} from './shared';

/** One editor taking part in a flash session (primary first). */
export interface FlashSurface {
  editor: vscode.TextEditor;
  /** Every hit on this surface for the current query/mode. */
  hits: SearchHit[];
  /** Labeled subset, in flash.nvim distance order. */
  labeled: LabeledHit[];
}

/** State of one flash session. */
export interface FlashSession {
  mode: FlashMode;
  /** Surfaces taking part; `surfaces[0]` is the primary editor's surface. */
  surfaces: FlashSurface[];
  /** Editor captured when flash started. */
  primary: vscode.TextEditor;
  /** Exact query; empty until the first printable character arrives. */
  query: string;
  /** Selection anchor captured at entry (selection mode always sets it). */
  anchor: vscode.Position | null;
  /** Cursor at entry; label distance is measured from it. */
  entryCursor: vscode.Position;
  /** Labels from the previous recompute, keyed `${surface}:${line}:${start}`. */
  previousLabels: Map<string, string>;
  /** Query value that already consumed its one automatic scroll. */
  autoScrolledQuery: string | null;
  /** True for Alt+S (every jump selects anchor→target). */
  selectMode: boolean;
  /** True until the user types after a selection-prefilled query. */
  prefill: boolean;
  /** Query value used by the previous text recompute (label reuse). */
  lastQuery: string;
}

/** Full lines currently visible in the editor, deduplicated and sorted. */
export function collectVisibleLines(editor: vscode.TextEditor): TextLine[] {
  const seen = new Set<number>();
  const lines: TextLine[] = [];
  const lineCount = editor.document.lineCount;
  for (const range of editor.visibleRanges) {
    const lastLine = Math.min(range.end.line, lineCount - 1);
    for (let line = range.start.line; line <= lastLine; line++) {
      if (seen.has(line)) continue;
      seen.add(line);
      lines.push({ line, text: editor.document.lineAt(line).text });
    }
  }
  lines.sort((left, right) => left.line - right.line);
  return lines;
}

/** Every line of the document, for whole-document auto-scroll searches. */
export function collectAllLines(document: vscode.TextDocument): TextLine[] {
  const lines: TextLine[] = [];
  for (let line = 0; line < document.lineCount; line++) {
    lines.push({ line, text: document.lineAt(line).text });
  }
  return lines;
}

/** Widest line in a set, clamped to the label-distance minimum of 80. */
export function columnWidth(lines: readonly TextLine[]): number {
  let longest = 0;
  for (const line of lines) {
    if (line.text.length > longest) longest = line.text.length;
  }
  return Math.max(80, longest);
}

/** Key used for `previousLabels` stability. */
export function labelKey(hit: Pick<SearchHit, 'surface' | 'line' | 'start'>): string {
  return `${hit.surface ?? 0}:${hit.line}:${hit.start}`;
}

/**
 * Exact, multi-surface text search plus global label assignment.
 *
 * Hits carry their surface index; labels are global (≤ charset length) and
 * assigned by distance from the entry cursor, de-duplicated across surfaces.
 * Mutates `surface.hits` / `surface.labeled`.
 */
export function computeTextSearch(
  surfaces: readonly FlashSurface[],
  query: string,
  smartCase: boolean,
  entryCursor: vscode.Position,
  labelCharset: string,
  koreanJamo: boolean,
  koreanChosung: boolean,
  previousLabels?: ReadonlyMap<string, string>
): LabeledHit[] {
  const allHits: SearchHit[] = [];
  const exclude = new Set<string>();
  let longest = 0;
  const caseSensitive = isCaseSensitiveQuery(query, smartCase);

  for (let index = 0; index < surfaces.length; index++) {
    const surface = surfaces[index];
    const lines = collectVisibleLines(surface.editor);
    const width = columnWidth(lines);
    if (width > longest) longest = width;

    if (query.length === 0) {
      surface.hits = [];
      surface.labeled = [];
      continue;
    }

    const exactHits = findExactMatches(lines, query, { caseSensitive });
    const jamoHits = koreanJamo ? findJamoHits(lines, query) : [];
    const chosungHits = koreanChosung ? findChosungHits(lines, query) : [];

    // Exact wins on the same (line, start); jamo fills new starts, then
    // chosung fills whatever the first two paths left.
    const seen = new Set(exactHits.map((hit) => `${hit.line}:${hit.start}`));
    const hits = exactHits.slice();
    for (const hit of jamoHits) {
      const key = `${hit.line}:${hit.start}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push(hit);
    }
    for (const hit of chosungHits) {
      const key = `${hit.line}:${hit.start}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push(hit);
    }
    for (const hit of hits) hit.surface = index;
    surface.hits = hits;
    allHits.push(...hits);

    if (exactHits.length > 0) {
      for (const character of continuationChars(lines, exactHits, { caseSensitive })) {
        exclude.add(character);
      }
    }
    // Jamo/chosung prefixes extend with keys, not document characters: exclude
    // the next key of every such hit. Uppercase keys never collide with the
    // (lowercase) label charset, so they stay assignable.
    for (const hit of jamoHits) {
      if (hit.nextKey !== undefined && /^[a-z]$/.test(hit.nextKey)) {
        exclude.add(hit.nextKey);
      }
    }
    for (const hit of chosungHits) {
      if (hit.nextKey !== undefined && /^[a-z]$/.test(hit.nextKey)) {
        exclude.add(hit.nextKey);
      }
    }
  }

  for (const surface of surfaces) surface.labeled = [];
  if (allHits.length === 0) return [];

  const chars = labelChars(labelCharset);
  const options: LabelOptions = {
    charset: chars.join(''),
    cursor: { line: entryCursor.line, character: entryCursor.character },
    columns: longest,
    exclude,
    maxLabels: Math.min(chars.length, 26),
  };
  if (previousLabels !== undefined) options.previousLabels = previousLabels;

  const labeled = assignLabels(allHits, options);
  for (const hit of labeled) {
    const index = hit.surface ?? 0;
    const surface = surfaces[index];
    if (surface) surface.labeled.push(hit);
  }
  return labeled;
}

/**
 * Label visible-line hint hits (line/word modes) with the shared distance
 * formula. Mutates `surface.hits` / `surface.labeled`.
 */
export function computeHintLabels(
  surface: FlashSurface,
  hits: SearchHit[],
  entryCursor: vscode.Position,
  labelCharset: string
): LabeledHit[] {
  surface.hits = hits;
  if (hits.length === 0) {
    surface.labeled = [];
    return [];
  }
  const lines = collectVisibleLines(surface.editor);
  const chars = labelChars(labelCharset);
  const labeled = assignLabels(hits, {
    charset: chars.join(''),
    cursor: { line: entryCursor.line, character: entryCursor.character },
    columns: columnWidth(lines),
    maxLabels: Math.min(chars.length, 26),
  });
  surface.labeled = labeled;
  return labeled;
}
