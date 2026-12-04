import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { findFuzzyMatches } from '../../src/core/fuzzy.ts';
import type { TextLine } from '../../src/shared.ts';

function textLines(...texts: string[]): TextLine[] {
  return texts.map((text, line) => ({ line, text }));
}

/** Fixture lines are read at runtime; offsets are never hard-coded. */
const fixtureText = readFileSync(new URL('../fixtures/sample.ts', import.meta.url), 'utf8');
const fixtureLines = fixtureText.split(/\r?\n/);
const fixture = fixtureLines.map((text, line) => ({ line, text }));

test('fuzzy: subsequence hits the enclosing window', () => {
  const hits = findFuzzyMatches(textLines('flash'), 'flsh');
  assert.equal(hits.length, 1);
  assert.deepEqual([hits[0].start, hits[0].end], [0, 5]);
  assert.equal(hits[0].text, 'flash');
  assert.equal(hits[0].score, 5);

  assert.deepEqual(findFuzzyMatches(textLines('flash'), 'xyz'), []);
});

test('fuzzy: shortest greedy window per start position on the fixture line', () => {
  const line = fixture[0].text;
  assert.equal(line, '// flash fixture: flash fuzzy flow fla');
  const length = line.length;

  const hits = findFuzzyMatches(fixture.slice(0, 1), 'fla');
  assert.ok(hits.length >= 2);

  const firstStart = line.indexOf('flash');
  assert.deepEqual([hits[0].start, hits[0].end], [firstStart, firstStart + 3]);
  assert.equal(hits[0].text, 'fla');

  const tail = hits.find((hit) => hit.start === length - 3);
  assert.ok(tail, 'end-of-line "fla" produces its own hit');
  assert.deepEqual([tail.start, tail.end], [length - 3, length]);
  assert.equal(tail.text, 'fla');

  const emptyQuery = findFuzzyMatches(fixture.slice(0, 1), '');
  assert.deepEqual(emptyQuery, []);
});

test('fuzzy: never matches across a line boundary', () => {
  const hits = findFuzzyMatches(textLines('xxa', 'byy'), 'ab');
  assert.deepEqual(hits, []);
});

test('fuzzy: uppercase query is case-sensitive, lowercase is not', () => {
  assert.deepEqual(findFuzzyMatches(textLines('flash'), 'FS'), []);
  const folded = findFuzzyMatches(textLines('flash'), 'fs');
  assert.equal(folded.length, 1);
  assert.deepEqual([folded[0].start, folded[0].end], [0, 4]);
  assert.equal(folded[0].text, 'flas');
});

test('fuzzy: results are ordered by window width, then line, then start', () => {
  const hits = findFuzzyMatches(textLines('a---a', 'aa'), 'aa');
  assert.ok(hits.length >= 2);
  for (let index = 1; index < hits.length; index += 1) {
    const previous = hits[index - 1];
    const current = hits[index];
    const previousKey = [previous.score, previous.line, previous.start];
    const currentKey = [current.score, current.line, current.start];
    assert.ok(
      previousKey[0] < currentKey[0] ||
        (previousKey[0] === currentKey[0] &&
          (previousKey[1] < currentKey[1] ||
            (previousKey[1] === currentKey[1] && previousKey[2] <= currentKey[2])))
    );
  }
});
