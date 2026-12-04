import * as vscode from 'vscode';
import { assignLabels, expandLabelCharset } from './core/labels';
import { continuationChars, findExactMatches, isCaseSensitiveQuery } from './core/search';
import type {
  LabeledHit,
  LabelOptions,
  SearchHit,
  TextLine,
} from './shared';

/** State of one flash session, pinned to the editor captured at entry. */
export interface FlashSession {
  /** Editor captured when flash started (`activeTextEditor` at that moment). */
  editor: vscode.TextEditor;
  /** Exact query; empty until the first printable character arrives. */
  query: string;
  /** Selection anchor captured at entry, null for an empty selection. */
  anchor: vscode.Position | null;
  /** Cursor at entry; label distance is measured from it. */
  entryCursor: vscode.Position;
  /** Every hit for the current query (rendered as match highlights). */
  allHits: SearchHit[];
  /** Labeled hits in flash.nvim distance order. */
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
 * Exact search over the session editor's visible lines and label assignment.
 * Empty queries produce no hits and no labels.
 */
export function computeFlashHits(
  session: FlashSession,
  labelCharset: string,
  smartCase: boolean
): { hits: SearchHit[]; labeled: LabeledHit[] } {
  if (session.query.length === 0) return { hits: [], labeled: [] };

  const lines = collectVisibleLines(session.editor);
  const caseSensitive = isCaseSensitiveQuery(session.query, smartCase);
  const hits = findExactMatches(lines, session.query, { caseSensitive });

  if (hits.length === 0) return { hits, labeled: [] };

  let longest = 0;
  for (const line of lines) {
    if (line.text.length > longest) longest = line.text.length;
  }
  const columns = Math.max(80, longest);

  const labelChars = expandLabelCharset(labelCharset);
  const labelOptions: LabelOptions = {
    charset: labelChars.join(''),
    cursor: {
      line: session.entryCursor.line,
      character: session.entryCursor.character,
    },
    columns,
    exclude: continuationChars(lines, hits, { caseSensitive }),
  };
  return { hits, labeled: assignLabels(hits, labelOptions) };
}
