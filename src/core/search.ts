import type { ExactOptions, SearchHit, TextLine } from '../shared';

/**
 * FROZEN signatures. The implementation is owned by the "core" work item
 * (SPEC-core.md); this stub exists only so the extension work item compiles.
 */

/**
 * Smart-case rule shared by every search mode.
 * Case-sensitive iff `smartCase` is on and the query contains an uppercase
 * Latin letter. Non-Latin characters never trigger case sensitivity.
 */
export function isCaseSensitiveQuery(_query: string, _smartCase: boolean): boolean {
  throw new Error('not implemented (core work item)');
}

/** Exact substring search per line (never across lines), smart case by default. */
export function findExactMatches(
  _lines: readonly TextLine[],
  _query: string,
  _options?: ExactOptions
): SearchHit[] {
  throw new Error('not implemented (core work item)');
}

/**
 * Characters that immediately follow an exact match. Used to keep hint labels
 * from extending the current flash query (flash.nvim rule).
 */
export function continuationChars(
  _lines: readonly TextLine[],
  _hits: readonly SearchHit[],
  _options?: ExactOptions
): Set<string> {
  throw new Error('not implemented (core work item)');
}
