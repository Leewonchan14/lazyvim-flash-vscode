import test from 'node:test';
import assert from 'node:assert/strict';

import { assignLabels, labelChars, labelKey } from '../../src/core/labels.ts';
import type { SearchHit } from '../../src/shared.ts';
// `node --test tests/unit/` resolves to index.js, which is outside this
// worktree's file ownership; import the new hint tests here so they still run.
import './hints.test.ts';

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

test('labels: previousLabels keeps surviving positions stable', () => {
  const previousLabels = new Map([
    ['0:0:2', 's'],
    ['0:0:5', 'd'],
  ]);
  const labeled = assignLabels([hit(0, 2), hit(0, 5), hit(0, 8)], {
    charset: 'asdf',
    cursor,
    columns,
    previousLabels,
  });
  assert.deepEqual(
    labeled.map((item) => [item.label, item.start]),
    [
      ['s', 2],
      ['d', 5],
      ['a', 8],
    ]
  );
});

test('labels: previousLabels never produces duplicate labels', () => {
  const previousLabels = new Map([
    ['0:0:2', 'a'],
    ['0:0:5', 'a'],
  ]);
  const labeled = assignLabels([hit(0, 2), hit(0, 5)], {
    charset: 'asd',
    cursor,
    columns,
    previousLabels,
  });
  assert.deepEqual(
    labeled.map((item) => [item.label, item.start]),
    [
      ['a', 2],
      ['s', 5],
    ]
  );
});

test('labels: previousLabels ignores labels removed by exclusion', () => {
  const previousLabels = new Map([
    ['0:0:2', 'a'],
    ['0:0:5', 's'],
  ]);
  const labeled = assignLabels([hit(0, 2), hit(0, 5)], {
    charset: 'asd',
    cursor,
    columns,
    exclude: new Set(['a']),
    previousLabels,
  });
  assert.deepEqual(
    labeled.map((item) => [item.label, item.start]),
    [
      ['d', 2],
      ['s', 5],
    ]
  );
});

test('labels: previousLabels ignores labels outside the charset', () => {
  const previousLabels = new Map([['0:0:2', 'z']]);
  const labeled = assignLabels([hit(0, 2)], {
    charset: 'asd',
    cursor,
    columns,
    previousLabels,
  });
  assert.deepEqual(
    labeled.map((item) => [item.label, item.start]),
    [['a', 2]]
  );
});

test('labels: previousLabels ignores labels truncated by maxLabels', () => {
  const byCharsetOrder = assignLabels(
    [hit(0, 2), hit(0, 5), hit(0, 8)],
    {
      charset: 'asd',
      cursor,
      columns,
      maxLabels: 2,
      previousLabels: new Map([['0:0:2', 'd']]),
    }
  );
  assert.deepEqual(
    byCharsetOrder.map((item) => [item.label, item.start]),
    [
      ['a', 2],
      ['s', 5],
    ]
  );

  const beyondTargets = assignLabels(
    [hit(0, 2), hit(0, 5), hit(0, 8)],
    {
      charset: 'asd',
      cursor,
      columns,
      maxLabels: 2,
      previousLabels: new Map([['0:0:8', 'a']]),
    }
  );
  assert.deepEqual(
    beyondTargets.map((item) => [item.label, item.start]),
    [
      ['a', 2],
      ['s', 5],
    ]
  );
});

test('labels: previousLabels for vanished positions frees their label', () => {
  const labeled = assignLabels([hit(0, 2)], {
    charset: 'asd',
    cursor,
    columns,
    previousLabels: new Map([['0:0:99', 'a']]),
  });
  assert.deepEqual(
    labeled.map((item) => [item.label, item.start]),
    [['a', 2]]
  );
});

test('labels: an empty previousLabels map behaves like no map', () => {
  const input = [hit(0, 10), hit(5, 0), hit(0, 2), hit(5, 0, 2)];
  assert.deepEqual(
    assignLabels(input, {
      charset: 'asd',
      cursor,
      columns,
      previousLabels: new Map(),
    }),
    assignLabels(input, { charset: 'asd', cursor, columns })
  );
});

test('labels: previousLabels are keyed per surface', () => {
  const previousLabels = new Map([
    ['0:0:2', 's'],
    ['1:0:2', 'a'],
  ]);
  const labeled = assignLabels(
    [
      { surface: 1, line: 0, start: 2, end: 3, text: 'x' },
      { surface: 0, line: 0, start: 2, end: 3, text: 'x' },
    ],
    { charset: 'asd', cursor, columns, previousLabels }
  );
  assert.deepEqual(
    labeled.map((item) => [item.label, item.surface]),
    [
      ['s', 0],
      ['a', 1],
    ]
  );
});

test('labels: identical positions in different surfaces stay distinct', () => {
  const labeled = assignLabels(
    [
      { surface: 0, line: 0, start: 0, end: 1, text: 'x' },
      { surface: 1, line: 0, start: 0, end: 1, text: 'x' },
      { surface: 0, line: 0, start: 0, end: 1, text: 'x' },
    ],
    { charset: 'asd', cursor, columns }
  );
  assert.deepEqual(
    labeled.map((item) => [item.label, item.surface]),
    [
      ['a', 0],
      ['s', 1],
    ]
  );
});

test('labels: stability keeps nearest-first output order', () => {
  const labeled = assignLabels([hit(5, 0), hit(0, 1)], {
    charset: 'asd',
    cursor,
    columns,
    previousLabels: new Map([['0:5:0', 'a']]),
  });
  assert.deepEqual(
    labeled.map((item) => [item.label, item.line, item.start]),
    [
      ['s', 0, 1],
      ['a', 5, 0],
    ]
  );
});

test('labels: several previous labels are reused regardless of map order', () => {
  const labeled = assignLabels([hit(0, 1), hit(0, 2)], {
    charset: 'asd',
    cursor,
    columns,
    previousLabels: new Map([
      ['0:0:2', 'a'],
      ['0:0:1', 'd'],
    ]),
  });
  assert.deepEqual(
    labeled.map((item) => [item.label, item.start]),
    [
      ['d', 1],
      ['a', 2],
    ]
  );
});

test('labels: labelKey is surface:line:start with surface defaulting to 0', () => {
  assert.equal(labelKey({ line: 3, start: 7 }), '0:3:7');
  assert.equal(labelKey({ surface: 2, line: 3, start: 7 }), '2:3:7');
});
