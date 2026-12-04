import test from 'node:test';
import assert from 'node:assert/strict';

import { lineStartHits, wordStartHits } from '../../src/core/hints.ts';
import type { SearchHit, TextLine } from '../../src/shared.ts';

function line(lineNumber: number, text: string): TextLine {
  return { line: lineNumber, text };
}

const sorted = (hits: readonly SearchHit[]) =>
  hits.map((hit) => [hit.line, hit.start, hit.end, hit.text]);

test('hints: line starts skip leading spaces', () => {
  assert.deepEqual(
    sorted(lineStartHits([line(0, '  hello'), line(1, 'world')])),
    [
      [0, 2, 3, 'h'],
      [1, 0, 1, 'w'],
    ]
  );
});

test('hints: line starts skip leading tabs', () => {
  assert.deepEqual(
    sorted(lineStartHits([line(0, '\t\tvalue'), line(1, ' \t x')])),
    [
      [0, 2, 3, 'v'],
      [1, 3, 4, 'x'],
    ]
  );
});

test('hints: line starts skip empty and all-whitespace lines', () => {
  const hits = lineStartHits([
    line(0, ''),
    line(1, '   '),
    line(2, '\t\t'),
    line(3, ' x '),
  ]);
  assert.deepEqual(sorted(hits), [[3, 1, 2, 'x']]);
});

test('hints: line starts keep absolute line numbers', () => {
  assert.deepEqual(
    sorted(lineStartHits([line(5, '   target'), line(9, '\ttail')])),
    [
      [5, 3, 4, 't'],
      [9, 1, 2, 't'],
    ]
  );
});

test('hints: line starts handle Korean text', () => {
  assert.deepEqual(
    sorted(lineStartHits([line(0, '  안녕하세요'), line(1, '세계')])),
    [
      [0, 2, 3, '안'],
      [1, 0, 1, '세'],
    ]
  );
});

test('hints: line starts report a full code point for an emoji first character', () => {
  assert.deepEqual(
    sorted(lineStartHits([line(0, '  😀 hi')])),
    [[0, 2, 3, '😀']]
  );
});

test('hints: line starts return one hit per non-blank line only', () => {
  const hits = lineStartHits([
    line(0, 'alpha beta'),
    line(1, '  gamma'),
  ]);
  assert.deepEqual(sorted(hits), [
    [0, 0, 1, 'a'],
    [1, 2, 3, 'g'],
  ]);
});

test('hints: line starts on an empty line list', () => {
  assert.deepEqual(lineStartHits([]), []);
});

test('hints: word starts split on spaces', () => {
  assert.deepEqual(
    sorted(wordStartHits([line(0, 'hello world')])),
    [
      [0, 0, 1, 'h'],
      [0, 6, 7, 'w'],
    ]
  );
});

test('hints: word starts treat underscore as a word character', () => {
  assert.deepEqual(
    sorted(wordStartHits([line(0, 'foo_bar baz')])),
    [
      [0, 0, 1, 'f'],
      [0, 8, 9, 'b'],
    ]
  );
});

test('hints: word starts split on punctuation', () => {
  assert.deepEqual(
    sorted(wordStartHits([line(0, 'foo-bar'), line(1, '(hello)')])),
    [
      [0, 0, 1, 'f'],
      [0, 4, 5, 'b'],
      [1, 1, 2, 'h'],
    ]
  );
});

test('hints: word starts skip leading whitespace and tabs', () => {
  assert.deepEqual(
    sorted(wordStartHits([line(0, '\thello\tworld')])),
    [
      [0, 1, 2, 'h'],
      [0, 7, 8, 'w'],
    ]
  );
});

test('hints: word starts handle Korean words', () => {
  assert.deepEqual(
    sorted(wordStartHits([line(0, '안녕하세요 세계')])),
    [
      [0, 0, 1, '안'],
      [0, 6, 7, '세'],
    ]
  );
});

test('hints: word starts keep Korean and digits in one word', () => {
  assert.deepEqual(
    sorted(wordStartHits([line(0, '가나다123 abc')])),
    [
      [0, 0, 1, '가'],
      [0, 7, 8, 'a'],
    ]
  );
});

test('hints: word starts at digits', () => {
  assert.deepEqual(
    sorted(wordStartHits([line(0, '123abc 45')])),
    [
      [0, 0, 1, '1'],
      [0, 7, 8, '4'],
    ]
  );
});

test('hints: word starts at an underscore', () => {
  assert.deepEqual(
    sorted(wordStartHits([line(0, '_x y_z')])),
    [
      [0, 0, 1, '_'],
      [0, 3, 4, 'y'],
    ]
  );
});

test('hints: word starts treat emoji as a non-word boundary', () => {
  assert.deepEqual(
    sorted(wordStartHits([line(0, '😀hello')])),
    [[0, 2, 3, 'h']]
  );
  assert.deepEqual(
    sorted(wordStartHits([line(0, 'hi😀there')])),
    [
      [0, 0, 1, 'h'],
      [0, 4, 5, 't'],
    ]
  );
});

test('hints: word starts skip punctuation-only, empty and blank lines', () => {
  assert.deepEqual(
    wordStartHits([
      line(0, '---'),
      line(1, ''),
      line(2, ' \t '),
      line(3, 'ok'),
    ]).map((hit) => [hit.line, hit.start, hit.text]),
    [[3, 0, 'o']]
  );
});

test('hints: word starts across several lines keep absolute line numbers', () => {
  assert.deepEqual(
    sorted(wordStartHits([line(2, 'one two'), line(7, ' three')])),
    [
      [2, 0, 1, 'o'],
      [2, 4, 5, 't'],
      [7, 1, 2, 't'],
    ]
  );
});

test('hints: every word hit spans one character and matches the line', () => {
  const lines = [line(0, 'x y_z 42 가나 😀ok')];
  for (const hit of wordStartHits(lines)) {
    assert.equal(hit.end, hit.start + 1);
    assert.equal(hit.text, lines[0].text.slice(hit.start, hit.end));
  }
});

test('hints: word starts on an empty line list', () => {
  assert.deepEqual(wordStartHits([]), []);
});
