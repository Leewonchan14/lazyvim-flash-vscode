import type { FuzzyHit, FuzzyOptions, TextLine } from '../shared';
import { isCaseSensitiveQuery } from './search.ts';

/**
 * Subsequence ("fuzzy") search, per line, never across lines.
 *
 * For every start position the shortest greedy window containing the query
 * characters in order is produced; identical windows are de-duplicated.
 */

const LATIN = /\p{Script=Latin}/u;

/** Latin-only lower-case folding that preserves UTF-16 length. */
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

export function findFuzzyMatches(
  lines: readonly TextLine[],
  query: string,
  options?: FuzzyOptions
): FuzzyHit[] {
  if (query.length === 0) return [];

  const caseSensitive = options?.caseSensitive ?? isCaseSensitiveQuery(query, true);
  const needle = caseSensitive ? query : foldLatin(query);
  if (needle.length === 0) return [];

  const hits: FuzzyHit[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const haystack = caseSensitive ? line.text : foldLatin(line.text);
    const limit = haystack.length - needle.length;
    for (let start = 0; start <= limit; start += 1) {
      if (haystack[start] !== needle[0]) continue;

      let queryIndex = 1;
      let position = start + 1;
      while (queryIndex < needle.length) {
        while (position < haystack.length && haystack[position] !== needle[queryIndex]) {
          position += 1;
        }
        if (position >= haystack.length) break;
        queryIndex += 1;
        position += 1;
      }
      if (queryIndex < needle.length) continue;

      const end = position;
      const key = `${line.line}:${start}:${end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({
        line: line.line,
        start,
        end,
        text: line.text.slice(start, end),
        score: end - start,
      });
    }
  }

  hits.sort((a, b) => a.score - b.score || a.line - b.line || a.start - b.start);
  return hits;
}
