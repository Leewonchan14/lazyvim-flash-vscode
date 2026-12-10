import test from 'node:test';
import assert from 'node:assert/strict';

import { findJamoHits, jamoQuery } from '../../src/core/hangul.ts';
import type { TextLine } from '../../src/shared.ts';

function textLines(...texts: string[]): TextLine[] {
  return texts.map((text, line) => ({ line, text }));
}

function spans(query: string, text = '한글 값 밥'): Array<[number, number]> {
  return findJamoHits(textLines(text), query).map((hit) => [hit.start, hit.end]);
}

test('jamoQuery: dubeolsik prefixes', () => {
  const expected: Array<[string, string]> = [
    ['한', 'gks'],
    ['ㅎ', 'g'],
    ['하', 'gk'],
    ['글', 'rmf'],
    ['값', 'rkqt'],
    ['밥', 'qkq'],
    ['앉', 'dksw'],
    ['닭', 'ekfr'],
    ['까', 'Rk'],
    ['한글', 'gksrmf'],
    ['flash', 'flash'],
  ];
  for (const [query, keys] of expected) {
    assert.equal(jamoQuery(query), keys, query);
  }
  assert.equal(jamoQuery('Flash'), null);
  assert.equal(jamoQuery('한 a'), null);
});

test('jamoQuery: compatibility jamo and compound vowels', () => {
  assert.equal(jamoQuery('ㅏ'), 'k');
  assert.equal(jamoQuery('ㄴ'), 's');
  assert.equal(jamoQuery('ㄲ'), 'R');
  assert.equal(jamoQuery('ㅘ'), 'hk');
  assert.equal(jamoQuery('ㄳ'), 'rt');
});

test('findJamoHits: prefix matches at syllable starts', () => {
  assert.deepEqual(spans('g'), [[0, 1]]);
  assert.deepEqual(spans('gk'), [[0, 1]]);
  assert.deepEqual(spans('gks'), [[0, 1]]);
  assert.deepEqual(spans('gksr'), [[0, 2]]);
  assert.deepEqual(spans('gksrmf'), [[0, 2]]);
  assert.deepEqual(spans('rkqt'), [[3, 4]]);
  assert.deepEqual(spans('qkq'), [[5, 6]]);
  assert.deepEqual(spans('k'), []);
  assert.deepEqual(spans('gksx'), []);
});

test('findJamoHits: reports the matched text and line', () => {
  const hits = findJamoHits(textLines('한글 값 밥'), 'gksrmf');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 0);
  assert.equal(hits[0].text, '한글');
});

test('findJamoHits: next key extends the current syllable or run', () => {
  const lines = textLines('한글 값 밥');
  const nextKey = (query: string): string | undefined =>
    findJamoHits(lines, query)[0]?.nextKey;

  assert.equal(nextKey('g'), 'k');
  assert.equal(nextKey('gks'), 'r');
  assert.equal(nextKey('gksrmf'), undefined);
});

test('findJamoHits: UTF-16 offsets after a surrogate pair', () => {
  const hits = findJamoHits(textLines('🚀한글'), 'gks');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].start, 2);
  assert.equal(hits[0].end, 3);
  assert.equal(hits[0].text, '한');
});

test('findJamoHits: Latin breaks runs', () => {
  const lines = textLines('한a글');
  const gks = findJamoHits(lines, 'gks');
  const rmf = findJamoHits(lines, 'rmf');
  assert.deepEqual(
    gks.map((hit) => [hit.start, hit.end, hit.text]),
    [[0, 1, '한']]
  );
  assert.deepEqual(
    rmf.map((hit) => [hit.start, hit.end, hit.text]),
    [[2, 3, '글']]
  );
});

test('findJamoHits: raw Hangul queries normalize before matching', () => {
  assert.deepEqual(spans('한글'), [[0, 2]]);
  assert.deepEqual(spans('값'), [[3, 4]]);
  assert.deepEqual(spans('Flash'), []);
});
