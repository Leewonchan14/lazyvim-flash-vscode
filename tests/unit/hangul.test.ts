import test from 'node:test';
import assert from 'node:assert/strict';

import {
  chosungQuery,
  findChosungHits,
  findJamoHits,
  hangulToKeys,
  isHangulText,
  jamoQuery,
} from '../../src/core/hangul.ts';
import type { TextLine } from '../../src/shared.ts';

function textLines(...texts: string[]): TextLine[] {
  return texts.map((text, line) => ({ line, text }));
}

function spans(query: string, text = '한글 값 밥'): Array<[number, number]> {
  return findJamoHits(textLines(text), query).map((hit) => [hit.start, hit.end]);
}

test('hangulToKeys: syllables and compatibility jamo convert to dubeolsik keys', () => {
  const expected: Array<[string, string]> = [
    ['한', 'gks'],
    ['한글', 'gksrmf'],
    ['값', 'rkqt'],
    ['밥', 'qkq'],
    ['앉', 'dksw'],
    ['닭', 'ekfr'],
    ['까', 'Rk'],
    ['ㅁ', 'a'],
    ['ㅎ', 'g'],
    ['ㅘ', 'hk'],
    ['ㄳ', 'rt'],
    ['ㄲ', 'R'],
    ['gks한rmf', 'gksgksrmf'],
    ['Flash', 'Flash'],
    ['🚀한', '🚀gks'],
    ['', ''],
  ];
  for (const [input, keys] of expected) {
    assert.equal(hangulToKeys(input), keys, input);
  }
});

test('hangulToKeys: drops other Hangul script characters and keeps Latin', () => {
  // U+1100 (conjoining kiyeok), U+A960 (extended-A), U+D7B0 (extended-B),
  // U+FFA1 (halfwidth kiyeok) are Hangul script characters but have no
  // dubeolsik conversion here, so they are dropped.
  assert.equal(hangulToKeys('a\u1100\uA960\uD7B0\uFFA1b'), 'ab');
  assert.equal(hangulToKeys('\u1100\uA960\uD7B0\uFFA1'), '');
  assert.equal(isHangulText('\u1100'), true);
  assert.equal(isHangulText('a'), false);
});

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
  assert.equal(jamoQuery('Rk'), 'Rk');
  assert.equal(jamoQuery('dlTdj'), 'dlTdj');
  assert.equal(jamoQuery('Q'), 'Q');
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

function chosungSpans(
  query: string,
  text = '한글 값 밥'
): Array<[number, number]> {
  return findChosungHits(textLines(text), query).map((hit) => [hit.start, hit.end]);
}

test('chosungQuery: syllables, compatibility jamo and the initial key set', () => {
  const expected: Array<[string, string]> = [
    ['한', 'g'],
    ['글', 'r'],
    ['한글', 'gr'],
    ['한국어', 'grd'],
    ['값', 'r'],
    ['밥', 'q'],
    ['까', 'R'],
    ['ㅎㄱ', 'gr'],
    ['ㄳ', 'rt'],
    ['gr', 'gr'],
    ['rr', 'rr'],
    ['rt', 'rt'],
    ['q', 'q'],
  ];
  for (const [query, keys] of expected) {
    assert.equal(chosungQuery(query), keys, query);
  }

  assert.equal(chosungQuery('gks'), null, 'k is a medial-vowel key');
  assert.equal(chosungQuery('flash'), null, 'l is a medial-vowel key');
  assert.equal(chosungQuery('한 a'), null, 'space disables the chosung path');
  assert.equal(chosungQuery('A'), null, 'non-chosung uppercase stays reserved');
  assert.equal(chosungQuery('R'), 'R', 'uppercase dubeolsik chosung key matches');
  assert.equal(chosungQuery('ㅏ'), null, 'compatibility vowel is not a chosung');
  assert.equal(chosungQuery(''), null);
});

test('findChosungHits: initial prefix matches at syllable starts', () => {
  assert.deepEqual(chosungSpans('g'), [[0, 1]]);
  assert.deepEqual(chosungSpans('gr'), [[0, 2]]);
  assert.deepEqual(chosungSpans('r'), [[1, 2], [3, 4]]);
  assert.deepEqual(chosungSpans('q'), [[5, 6]]);
  assert.deepEqual(chosungSpans('gk'), []);
  assert.deepEqual(chosungSpans('gz'), []);
  assert.deepEqual(chosungSpans('grd'), []);
});

test('findChosungHits: next initial key extends the run', () => {
  const nextKey = (text: string, query: string): string | undefined =>
    findChosungHits(textLines(text), query)[0]?.nextKey;

  assert.equal(nextKey('한글', 'g'), 'r');
  assert.equal(nextKey('한글', 'gr'), undefined);
  assert.equal(nextKey('한글자', 'gr'), 'w');
});

test('findChosungHits: UTF-16 offsets and Latin run boundaries', () => {
  const rocket = findChosungHits(textLines('🚀한글'), 'gr');
  assert.equal(rocket.length, 1);
  assert.equal(rocket[0].start, 2);
  assert.equal(rocket[0].end, 4);
  assert.equal(rocket[0].text, '한글');

  assert.deepEqual(chosungSpans('g', '한a글'), [[0, 1]]);
  assert.deepEqual(chosungSpans('gr', '한a글'), []);
});
