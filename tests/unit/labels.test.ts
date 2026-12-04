import test from 'node:test';
import assert from 'node:assert/strict';

import { assignLabels } from '../../src/core/labels.ts';
import type { SearchHit } from '../../src/shared.ts';

function hit(line: number, start: number, end = start + 1): SearchHit {
  return { line, start, end, text: 'x' };
}

const hits = [hit(0, 10), hit(5, 0), hit(0, 2)];
const cursor = { line: 0, character: 0 };

test('labels: nearest first by line distance, then document order', () => {
  const labeled = assignLabels(hits, { charset: 'asd', cursor });
  assert.deepEqual(
    labeled.map((item) => [item.label, item.line, item.start]),
    [
      ['a', 0, 2],
      ['s', 0, 10],
      ['d', 5, 0],
    ]
  );
});

test('labels: exclusion removes label characters', () => {
  const labeled = assignLabels(hits, { charset: 'asdf', cursor, exclude: new Set(['a']) });
  assert.deepEqual(
    labeled.map((item) => item.label),
    ['s', 'd', 'f']
  );
});

test('labels: fallback to the full charset when everything is excluded', () => {
  const labeled = assignLabels(hits, {
    charset: 'asd',
    cursor,
    exclude: new Set(['a', 's', 'd']),
  });
  assert.deepEqual(
    labeled.map((item) => item.label),
    ['a', 's', 'd']
  );
});

test('labels: maxLabels truncates and duplicate positions are removed', () => {
  const duplicated = [...hits, hit(0, 2, 3)];
  const labeled = assignLabels(duplicated, { charset: 'asdf', cursor, maxLabels: 2 });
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
  const labeled = assignLabels(hits, { charset: 'aasd', cursor });
  assert.deepEqual(
    labeled.map((item) => item.label),
    ['a', 's', 'd']
  );
});
