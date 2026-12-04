import * as vscode from 'vscode';
import { assignLabels } from './core/labels';
import { findFuzzyMatches } from './core/fuzzy';
import { continuationChars, findExactMatches, isCaseSensitiveQuery } from './core/search';
import type {
  LabeledHit,
  LabelOptions,
  SearchHit,
  SearchMode,
  TextLine,
} from './shared';

export type CharKind = 'f' | 'F' | 't' | 'T';

export type NavRestorePhase = 'off' | 'nav' | 'visual' | 'visualLine';

export interface FlashSession {
  mode: SearchMode;
  /** Exact/fuzzy query. Always empty for char mode (see `charTarget`). */
  query: string;
  charTarget: string | null;
  charKind: CharKind | null;
  /** `1` for `f`/`t`, `-1` for `F`/`T`. */
  charDirection: 1 | -1;
  /** Fixed selection anchor when the flash extends a selection. */
  anchor: vscode.Position | null;
  /** True when the flash extends a visual-line selection. */
  linewise: boolean;
  /** Phase to restore on cancel / after a non-extending jump. */
  restorePhase: NavRestorePhase;
  /** Cursor at flash entry; char-mode hits are filtered by it. */
  entryCursor: vscode.Position;
  /** Every hit for the current query (rendered as match highlights). */
  allHits: SearchHit[];
  /** Labeled hits in nearest-first order. */
  hits: LabeledHit[];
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

/**
 * Run the frozen core search for the session's current state and assign
 * labels. Empty query/char-target produces no hits and no labels.
 */
export function computeFlashHits(
  editor: vscode.TextEditor,
  session: FlashSession,
  labelCharset: string,
  smartCase: boolean,
  trackedCursor?: vscode.Position | null
): { hits: SearchHit[]; labeled: LabeledHit[] } {
  const lines = collectVisibleLines(editor);
  const cursor = trackedCursor ?? editor.selection.active;
  const cursorPosition = { line: cursor.line, character: cursor.character };

  let hits: SearchHit[] = [];
  let caseSensitive = true;

  if (session.mode === 'exact') {
    if (session.query.length === 0) return { hits: [], labeled: [] };
    caseSensitive = isCaseSensitiveQuery(session.query, smartCase);
    hits = findExactMatches(lines, session.query, { caseSensitive });
  } else if (session.mode === 'fuzzy') {
    if (session.query.length === 0) return { hits: [], labeled: [] };
    caseSensitive = isCaseSensitiveQuery(session.query, smartCase);
    hits = findFuzzyMatches(lines, session.query, { caseSensitive });
  } else {
    if (session.charTarget === null) return { hits: [], labeled: [] };
    caseSensitive = true;
    const entry = session.entryCursor;
    hits = findExactMatches(lines, session.charTarget, { caseSensitive: true }).filter(
      (hit) => {
        if (session.charDirection > 0) {
          return (
            hit.line > entry.line ||
            (hit.line === entry.line && hit.start > entry.character)
          );
        }
        return (
          hit.line < entry.line ||
          (hit.line === entry.line && hit.start < entry.character)
        );
      }
    );
  }

  if (hits.length === 0) return { hits, labeled: [] };

  const labelOptions: LabelOptions = { charset: labelCharset, cursor: cursorPosition };
  if (session.mode === 'exact') {
    labelOptions.exclude = continuationChars(lines, hits, { caseSensitive });
  }
  return { hits, labeled: assignLabels(hits, labelOptions) };
}

/** Where a char hit lands (`t`/`T` land beside the target character). */
export function charLandingPosition(
  editor: vscode.TextEditor,
  session: FlashSession,
  hit: SearchHit
): vscode.Position {
  if (session.mode !== 'char') return new vscode.Position(hit.line, hit.start);
  const text = editor.document.lineAt(hit.line).text;
  if (session.charKind === 't') {
    return new vscode.Position(hit.line, Math.max(0, hit.start - 1));
  }
  if (session.charKind === 'T') {
    return new vscode.Position(hit.line, Math.min(text.length, hit.end));
  }
  return new vscode.Position(hit.line, hit.start);
}

/** `[\p{L}\p{N}_]+` run containing the cursor (or immediately before it at EOL). */
export function wordUnderCursor(
  editor: vscode.TextEditor,
  position?: vscode.Position
): string | null {
  const cursor = position ?? editor.selection.active;
  const line = editor.document.lineAt(cursor.line).text;
  if (line.length === 0) return null;

  let character = cursor.character;
  if (character >= line.length) character = line.length - 1;
  if (character < 0) return null;

  if (!/[\p{L}\p{N}_]/u.test(line[character])) {
    const atLineEnd =
      cursor.character >= line.length || cursor.character === line.length - 1;
    if (!atLineEnd || character === 0 || !/[\p{L}\p{N}_]/u.test(line[character - 1])) {
      return null;
    }
    character--;
  }

  let start = character;
  let end = character;
  while (start > 0 && /[\p{L}\p{N}_]/u.test(line[start - 1])) start--;
  while (end + 1 < line.length && /[\p{L}\p{N}_]/u.test(line[end + 1])) end++;
  return line.slice(start, end + 1);
}
