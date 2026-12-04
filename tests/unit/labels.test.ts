import test from 'node:test';
import assert from 'node:assert/strict';

import { assignLabels, labelChars } from '../../src/core/labels.ts';
import type { SearchHit } from '../../src/shared.ts';

function hit(line: number, start: number, end = start + 1): SearchHit {
  return { line, start, end, text: 'x' };
}

const hits = [hit(0, 10), hit(5, 0), hit(0, 2)];
const cursor = { line: 0, character: 0 };
const columns = 80;
const defaultCharset = 'asdfghjklqwertyuiopzxcvbnm';

test('labels: nearest first by linear distance, then document order', () => {
  const labeled = assignLabels(hits, { charset: 'asd', cursor, columns });
  assert.deepEqual(
    labeled.map((item) => [item.label, item.line, item.start]),
    [
      ['a', 0, 2],
      ['s', 0, 10],
      ['d', 5, 0],
    ]
  );
});

test('labels: flash.nvim linear distance uses the columns width', () => {
  const labeled = assignLabels(
    [hit(1, 2), hit(0, 0), hit(2, 2)],
    { charset: 'asd', cursor: { line: 1, character: 10 }, columns }
  );
  // |82 - 90| = 8, |162 - 90| = 72, |0 - 90| = 90.
  assert.deepEqual(
    labeled.map((item) => [item.label, item.line, item.start]),
    [
      ['a', 1, 2],
      ['s', 2, 2],
      ['d', 0, 0],
    ]
  );
});

test('labels: configured lowercase characters only, no uppercase expansion', () => {
  const labeled = assignLabels(
    [hit(0, 1), hit(0, 2), hit(0, 3)],
    { charset: 'ab', cursor, columns }
  );
  // Labels are the two configured characters; the third hit gets no label.
  assert.deepEqual(
    labeled.map((item) => [item.label, item.start]),
    [
      ['a', 1],
      ['b', 2],
    ]
  );
});

test('labels: labelChars deduplicates without adding uppercase forms', () => {
  assert.deepEqual(labelChars('ab'), ['a', 'b']);
  assert.deepEqual(labelChars('aA'), ['a', 'A']);
  assert.deepEqual(labelChars('aasdf'), ['a', 's', 'd', 'f']);
  assert.deepEqual(labelChars(defaultCharset), [...defaultCharset]);
});

test('labels: the 27th hit gets no label', () => {
  const many = Array.from({ length: 27 }, (_, index) => hit(0, index));
  const labeled = assignLabels(many, { charset: defaultCharset, cursor, columns });

  assert.equal(labeled.length, 26);
  assert.deepEqual(
    labeled.map((item) => item.label),
    [...defaultCharset]
  );
  assert.equal(labeled.some((item) => item.label === 'A'), false);
  assert.equal(
    labeled.some((item) => item.start === 26),
    false,
    'hit beyond the label count must stay unlabeled'
  );
});

test('labels: exclusion removes label characters', () => {
  const labeled = assignLabels(hits, {
    charset: 'asdf',
    cursor,
    columns,
    exclude: new Set(['a']),
  });
  assert.deepEqual(
    labeled.map((item) => item.label),
    ['s', 'd', 'f']
  );
});

test('labels: fallback to the full charset when everything is excluded', () => {
  const labeled = assignLabels(hits, {
    charset: 'asd',
    cursor,
    columns,
    exclude: new Set(['a', 's', 'd']),
  });
  assert.deepEqual(
    labeled.map((item) => item.label),
    ['a', 's', 'd']
  );
});

test('labels: maxLabels truncates and duplicate positions are removed', () => {
  const duplicated = [...hits, hit(0, 2, 3)];
  const labeled = assignLabels(duplicated, {
    charset: 'asdf',
    cursor,
    columns,
    maxLabels: 2,
  });
  assert.equal(labeled.length, 2);
  assert.deepEqual(
    labeled.map((item) => [item.label, item.line, item.start]),
    [
      ['a', 0, 2],
      ['s', 0, 10],
    ]
  );
  assert.equal(labeled[0].text, 'x');
});

test('labels: duplicate charset characters are ignored, order preserved', () => {
  const labeled = assignLabels(hits, { charset: 'aasd', cursor, columns });
  assert.deepEqual(
    labeled.map((item) => item.label),
    ['a', 's', 'd']
  );
});
