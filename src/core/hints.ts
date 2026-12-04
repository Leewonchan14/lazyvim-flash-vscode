import type { TextLine, SearchHit } from '../shared';

/** Unicode word character: letter, number or underscore. */
const WORD_CHARACTER = /[\p{L}\p{N}_]/u;
const WHITESPACE = /\s/u;

/**
 * Line-start hint hits: the first non-whitespace character of each non-blank
 * line. The hit range spans that single character.
 */
export function lineStartHits(lines: readonly TextLine[]): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const { line, text } of lines) {
    let start = 0;
    while (start < text.length && WHITESPACE.test(text[start])) start += 1;
    if (start >= text.length) continue;
    const codePoint = text.codePointAt(start);
    if (codePoint === undefined) continue;
    hits.push({
      line,
      start,
      end: start + 1,
      text: String.fromCodePoint(codePoint),
    });
  }
  return hits;
}

/**
 * Word-start hint hits: every Unicode word start (letter/number/underscore
 * whose previous character is not a word character) on each line.
 */
export function wordStartHits(lines: readonly TextLine[]): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const { line, text } of lines) {
    let index = 0;
    let previous: string | undefined;
    for (const character of text) {
      const isWord = WORD_CHARACTER.test(character);
      const previousIsWord =
        previous !== undefined && WORD_CHARACTER.test(previous);
      if (isWord && !previousIsWord) {
        hits.push({ line, start: index, end: index + 1, text: character });
      }
      index += character.length;
      previous = character;
    }
  }
  return hits;
}
