import type { FuzzyHit, FuzzyOptions, TextLine } from '../shared';

/**
 * FROZEN signature. Implementation owned by the "core" work item
 * (SPEC-core.md).
 *
 * Subsequence ("fuzzy") search, per line, never across lines. Only one
 * candidate window per starting position is produced (the shortest greedy
 * window from that start), and identical windows are de-duplicated.
 */
export function findFuzzyMatches(
  _lines: readonly TextLine[],
  _query: string,
  _options?: FuzzyOptions
): FuzzyHit[] {
  throw new Error('not implemented (core work item)');
}
