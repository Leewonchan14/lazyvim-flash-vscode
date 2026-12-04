import test from 'node:test';
import assert from 'node:assert/strict';

import {
  continuationChars,
  findExactMatches,
  isCaseSensitiveQuery,
} from '../../src/core/search.ts';
import type { TextLine } from '../../src/shared.ts';

function textLines(...texts: string[]): TextLine[] {
  return texts.map((text, line) => ({ line, text }));
}

function starts(hits: Array<{ start: number }>): number[] {
  return hits.map((hit) => hit.start);
}

test('exact: finds every occurrence on one line', () => {
  const text = 'flash fixture: flash';
  const hits = findExactMatches(textLines(text), 'flash');
  assert.equal(hits.length, 2);
  assert.deepEqual(starts(hits), [text.indexOf('flash'), text.indexOf('flash', 1)]);
  assert.deepEqual(
    hits.map((hit) => hit.text),
    ['flash', 'flash']
  );
});

test('exact: matches are non-overlapping and left to right', () => {
  // SPEC-core.md's example says "aaa" yields starts 0 and 2; a 2-character
  // match at 2 would end at 4, past the 3-character line, so the only
  // consistent non-overlapping example is "aaaa".
  const hits = findExactMatches(textLines('aaaa'), 'aa');
  assert.deepEqual(starts(hits), [0, 2]);
  assert.deepEqual(
    hits.map((hit) => [hit.start, hit.end]),
    [
      [0, 2],
      [2, 4],
    ]
  );

  // Residual shorter than the query is not a match.
  assert.deepEqual(starts(findExactMatches(textLines('aaa'), 'aa')), [0]);
});

test('exact: never matches across a line boundary', () => {
  const hits = findExactMatches(textLines('xxab', 'cdyy'), 'abc');
  assert.deepEqual(hits, []);
});

test('exact: empty query matches nothing', () => {
  assert.deepEqual(findExactMatches(textLines('flash', ''), ''), []);
});

test('exact: lowercase query folds Latin case', () => {
  const hits = findExactMatches(textLines('flash', 'Flash'), 'flash');
  assert.deepEqual(starts(hits), [0, 0]);
  assert.deepEqual(
    hits.map((hit) => hit.text),
    ['flash', 'Flash']
  );
});

test('exact: uppercase-containing query is case-sensitive', () => {
  const hits = findExactMatches(textLines('flash'), 'Flash');
  assert.deepEqual(hits, []);
});

test('exact: Korean query matches exactly with UTF-16 offsets', () => {
  const text = '// 한글 플래시 테스트: 한글 검색 한글';
  const expected: number[] = [];
  for (let at = text.indexOf('한글'); at >= 0; at = text.indexOf('한글', at + 2)) {
    expected.push(at);
  }
  assert.equal(expected.length, 3);

  const hits = findExactMatches(textLines(text), '한글');
  assert.deepEqual(starts(hits), expected);
  for (const hit of hits) {
    assert.equal(hit.end - hit.start, '한글'.length);
    assert.equal(hit.text, '한글');
    assert.equal(text.slice(hit.start, hit.end), '한글');
  }
});

test('exact: caseSensitive option forces the sensitivity', () => {
  const lines = textLines('FLASH', 'flash');
  const insensitive = findExactMatches(lines, 'flash', { caseSensitive: false });
  assert.deepEqual(starts(insensitive), [0, 0]);

  const sensitive = findExactMatches(lines, 'flash', { caseSensitive: true });
  assert.deepEqual(starts(sensitive), [0]);
  assert.equal(sensitive[0].line, 1);
});

test('exact: non-Latin queries never become smart-case sensitive', () => {
  assert.equal(isCaseSensitiveQuery('한글', true), false);
  assert.equal(isCaseSensitiveQuery('flash', true), false);
  assert.equal(isCaseSensitiveQuery('Flash', true), true);
  assert.equal(isCaseSensitiveQuery('Flash', false), false);
});

test('continuation: character right after the match, empty at end of line', () => {
  const lines = textLines('flash');
  const hits = findExactMatches(lines, 'fla');
  assert.deepEqual([...continuationChars(lines, hits)], ['s']);

  const endLines = textLines('fla');
  const endHits = findExactMatches(endLines, 'fla');
  assert.deepEqual([...continuationChars(endLines, endHits)], []);
});

test('continuation: folds Latin letters for insensitive queries', () => {
  const lines = textLines('flAsh');
  const hits = findExactMatches(lines, 'fla', { caseSensitive: false });
  assert.deepEqual(starts(hits), [0]);
  assert.ok(continuationChars(lines, hits, { caseSensitive: false }).has('s'));

  const sensitiveLines = textLines('flaSh');
  const sensitiveHits = findExactMatches(sensitiveLines, 'fla', { caseSensitive: true });
  assert.deepEqual(starts(sensitiveHits), [0]);
  const continuations = continuationChars(sensitiveLines, sensitiveHits, {
    caseSensitive: true,
  });
  assert.ok(continuations.has('S'));
  assert.equal(continuations.has('s'), false);
});
