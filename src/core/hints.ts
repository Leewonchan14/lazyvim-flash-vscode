import type { TextLine, SearchHit } from '../shared';

/**
 * Line-start hint hits: the first non-whitespace character of each non-blank
 * line. The hit range spans that single character.
 */
export function lineStartHits(_lines: readonly TextLine[]): SearchHit[] {
  throw new Error('lineStartHits is implemented in the v41-labels worktree');
}

/**
 * Word-start hint hits: every Unicode word start (letter/number/underscore
 * whose previous character is not a word character) on each line.
 */
export function wordStartHits(_lines: readonly TextLine[]): SearchHit[] {
  throw new Error('wordStartHits is implemented in the v41-labels worktree');
}
