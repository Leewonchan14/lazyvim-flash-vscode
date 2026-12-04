import type { ExactOptions, SearchHit, TextLine } from '../shared';

/**
 * Exact substring search, smart case by default.
 *
 * Case-insensitive matching folds Latin letters only; other scripts compare
 * exactly. Folding is per code point and preserves UTF-16 length, so offsets
 * into the folded string are valid offsets into the original line.
 */

const LATIN = /\p{Script=Latin}/u;

/**
 * Smart-case rule.
 * Case-sensitive iff `smartCase` is on and the query contains an uppercase
 * Latin letter. Non-Latin characters never trigger case sensitivity.
 */
export function isCaseSensitiveQuery(query: string, smartCase: boolean): boolean {
  if (!smartCase) return false;
  for (const character of query) {
    if (
      LATIN.test(character) &&
      character === character.toUpperCase() &&
      character !== character.toLowerCase()
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Fold Latin letters to lower case without changing the UTF-16 length of the
 * string. Code points whose lower-case form changes length (e.g. "İ") are kept
 * as-is so folded offsets stay aligned with the original text.
 */
function foldLatin(text: string): string {
  let folded = '';
  for (const character of text) {
    if (!LATIN.test(character)) {
      folded += character;
      continue;
    }
    const lower = character.toLowerCase();
    folded += lower.length === character.length ? lower : character;
  }
  return folded;
}

/** Exact substring search per line (never across lines), smart case by default. */
export function findExactMatches(
  lines: readonly TextLine[],
  query: string,
  options?: ExactOptions
): SearchHit[] {
  if (query.length === 0) return [];

  const caseSensitive = options?.caseSensitive ?? isCaseSensitiveQuery(query, true);
  const needle = caseSensitive ? query : foldLatin(query);
  if (needle.length === 0) return [];

  const hits: SearchHit[] = [];
  for (const line of lines) {
    const haystack = caseSensitive ? line.text : foldLatin(line.text);
    let from = 0;
    for (;;) {
      const at = haystack.indexOf(needle, from);
      if (at < 0) break;
      const end = at + needle.length;
      hits.push({
        line: line.line,
        start: at,
        end,
        text: line.text.slice(at, end),
      });
      from = end;
    }
  }
  return hits;
}

/**
 * Characters that immediately follow an exact match. Used to keep hint labels
 * from extending the current flash query (flash.nvim rule).
 *
 * For a case-insensitive query both cases of the continuation character are
 * excluded (`ignorecase` behavior); for a case-sensitive query only the exact
 * character is excluded.
 */
export function continuationChars(
  lines: readonly TextLine[],
  hits: readonly SearchHit[],
  options?: ExactOptions
): Set<string> {
  const continuations = new Set<string>();
  if (hits.length === 0) return continuations;

  const caseSensitive = options?.caseSensitive ?? false;
  const textByLine = new Map<number, string>();
  for (const line of lines) textByLine.set(line.line, line.text);

  for (const hit of hits) {
    const text = textByLine.get(hit.line);
    if (text === undefined) continue;
    const continuation = text[hit.end];
    if (continuation === undefined) continue;
    continuations.add(continuation);
    if (caseSensitive) continue;
    const lower = continuation.toLowerCase();
    const upper = continuation.toUpperCase();
    if (lower.length === 1) continuations.add(lower);
    if (upper.length === 1) continuations.add(upper);
  }
  return continuations;
}
