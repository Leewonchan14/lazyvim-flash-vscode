import test from 'node:test';
import assert from 'node:assert/strict';

import {
  flattenSymbols,
  scopeHits,
  symbolHits,
} from '../../src/core/symbols.ts';
import type {
  SymbolNodeLike,
  SymbolRangeLike,
} from '../../src/core/symbols.ts';

function range(
  startLine: number,
  startCharacter: number,
  endLine: number,
  endCharacter: number
): SymbolRangeLike {
  return {
    start: { line: startLine, character: startCharacter },
    end: { line: endLine, character: endCharacter },
  };
}

function symbol(
  name: string,
  line: number,
  character: number,
  children?: SymbolNodeLike[],
  endLine = line,
  endCharacter = character + name.length
): SymbolNodeLike {
  return {
    name,
    range: range(line, 0, endLine + 1, 0),
    selectionRange: range(line, character, endLine, endCharacter),
    children,
  };
}

const nested: SymbolNodeLike[] = [
  symbol('Outer', 0, 6, [
    symbol('innerA', 2, 2),
    symbol('innerB', 3, 2, [symbol('deep', 4, 4)]),
  ]),
  symbol('Sibling', 10, 2),
];

test('flattenSymbols: depth-first pre-order, children before later siblings', () => {
  assert.deepEqual(
    flattenSymbols(nested).map((node) => node.name),
    ['Outer', 'innerA', 'innerB', 'deep', 'Sibling']
  );
});

test('flattenSymbols: empty input and childless symbols', () => {
  assert.deepEqual(flattenSymbols([]), []);
  const flat = flattenSymbols([symbol('only', 1, 0)]);
  assert.equal(flat.length, 1);
  assert.equal(flat[0].name, 'only');
});

test('flattenSymbols: deeply nested chain stays in document order', () => {
  const chain = symbol('a', 0, 0, [
    symbol('b', 1, 0, [symbol('c', 2, 0, [symbol('d', 3, 0)])]),
  ]);
  assert.deepEqual(
    flattenSymbols([chain]).map((node) => node.name),
    ['a', 'b', 'c', 'd']
  );
});

test('symbolHits: one hit per symbol at selectionRange start/end', () => {
  assert.deepEqual(symbolHits(nested), [
    { name: 'Outer', line: 0, start: 6, endLine: 0, end: 11 },
    { name: 'innerA', line: 2, start: 2, endLine: 2, end: 8 },
    { name: 'innerB', line: 3, start: 2, endLine: 3, end: 8 },
    { name: 'deep', line: 4, start: 4, endLine: 4, end: 8 },
    { name: 'Sibling', line: 10, start: 2, endLine: 10, end: 9 },
  ]);
});

test('symbolHits: multi-line selectionRange keeps endLine and end', () => {
  const multi = symbol('spread', 5, 1, undefined, 7, 4);
  assert.deepEqual(symbolHits([multi]), [
    { name: 'spread', line: 5, start: 1, endLine: 7, end: 4 },
  ]);
});

test('symbolHits: Unicode names are preserved verbatim', () => {
  const korean = symbol('한글심볼', 1, 0);
  const emoji = symbol('café_🚀', 2, 3);
  assert.deepEqual(
    symbolHits([korean, emoji]).map((hit) => hit.name),
    ['한글심볼', 'café_🚀']
  );
  assert.deepEqual(symbolHits([korean])[0], {
    name: '한글심볼',
    line: 1,
    start: 0,
    endLine: 1,
    end: 4,
  });
});

test('symbolHits: empty input yields no hits', () => {
  assert.deepEqual(symbolHits([]), []);
});

test('scopeHits: zero-length ranges and duplicates are dropped', () => {
  const ranges = [
    range(0, 0, 10, 0),
    range(0, 0, 10, 0), // duplicate
    range(5, 5, 5, 5), // zero-length
    range(2, 0, 8, 0),
  ];
  assert.deepEqual(scopeHits(ranges), [
    { name: '', line: 2, start: 0, endLine: 8, end: 0 },
    { name: '', line: 0, start: 0, endLine: 10, end: 0 },
  ]);
});

test('scopeHits: innermost (smallest) range first', () => {
  const ranges = [
    range(0, 0, 20, 0),
    range(2, 0, 18, 0),
    range(4, 4, 6, 10),
    range(5, 0, 5, 3), // same start line as above but starts later
  ];
  assert.deepEqual(scopeHits(ranges), [
    { name: '', line: 5, start: 0, endLine: 5, end: 3 },
    { name: '', line: 4, start: 4, endLine: 6, end: 10 },
    { name: '', line: 2, start: 0, endLine: 18, end: 0 },
    { name: '', line: 0, start: 0, endLine: 20, end: 0 },
  ]);
});

test('scopeHits: equal starts order the earlier end first', () => {
  const ranges = [
    range(1, 0, 9, 0),
    range(1, 0, 3, 0),
    range(1, 0, 6, 0),
  ];
  assert.deepEqual(
    scopeHits(ranges).map((hit) => [hit.line, hit.start, hit.endLine, hit.end]),
    [
      [1, 0, 3, 0],
      [1, 0, 6, 0],
      [1, 0, 9, 0],
    ]
  );
});

test('scopeHits: multi-line ranges and empty input', () => {
  assert.deepEqual(scopeHits([]), []);
  assert.deepEqual(scopeHits([range(3, 2, 4, 0)]), [
    { name: '', line: 3, start: 2, endLine: 4, end: 0 },
  ]);
});
