/**
 * Dubeolsik (두벌식) Hangul key tables, query normalization and jamo matching.
 *
 * Key values follow the standard 2-set Korean keyboard layout and were
 * cross-checked against the `qwerty-dubeolsik` npm package metadata (MIT
 * metadata; that repository ships no LICENSE file). Nothing is imported at
 * runtime: the tables live here directly.
 */

import type { SearchHit, TextLine } from '../shared';

/** 19 initial consonants, in Unicode choseong order. */
const INITIAL_KEYS = [
  'r', // ㄱ
  'R', // ㄲ
  's', // ㄴ
  'e', // ㄷ
  'E', // ㄸ
  'f', // ㄹ
  'a', // ㅁ
  'q', // ㅂ
  'Q', // ㅃ
  't', // ㅅ
  'T', // ㅆ
  'd', // ㅇ
  'w', // ㅈ
  'W', // ㅉ
  'c', // ㅊ
  'z', // ㅋ
  'x', // ㅌ
  'v', // ㅍ
  'g', // ㅎ
] as const;

/** 21 medial vowels, in Unicode jungseong order. */
const MEDIAL_KEYS = [
  'k', // ㅏ
  'o', // ㅐ
  'i', // ㅑ
  'O', // ㅒ
  'j', // ㅓ
  'p', // ㅔ
  'u', // ㅕ
  'P', // ㅖ
  'h', // ㅗ
  'hk', // ㅘ
  'ho', // ㅙ
  'hl', // ㅚ
  'y', // ㅛ
  'n', // ㅜ
  'nj', // ㅝ
  'np', // ㅞ
  'nl', // ㅟ
  'b', // ㅠ
  'm', // ㅡ
  'ml', // ㅢ
  'l', // ㅣ
] as const;

/** 28 final consonants, index 0 = no final (jongseong). */
const FINAL_KEYS = [
  '', // none
  'r', // ㄱ
  'R', // ㄲ
  'rt', // ㄳ
  's', // ㄴ
  'sw', // ㄵ
  'sg', // ㄶ
  'e', // ㄷ
  'f', // ㄹ
  'fr', // ㄺ
  'fa', // ㄻ
  'fq', // ㄼ
  'ft', // ㄽ
  'fx', // ㄾ
  'fv', // ㄿ
  'fg', // ㅀ
  'a', // ㅁ
  'q', // ㅂ
  'qt', // ㅄ
  't', // ㅅ
  'T', // ㅆ
  'd', // ㅇ
  'w', // ㅈ
  'c', // ㅊ
  'z', // ㅋ
  'x', // ㅌ
  'v', // ㅍ
  'g', // ㅎ
] as const;

interface CompatibilityJamo {
  keys: string;
  /** True for consonants: a run may start a match at this character. */
  start: boolean;
}

/**
 * Hangul Compatibility Jamo (U+3131..U+3163) mapped through the same tables.
 * Compound finals/vowels are two-key sequences.
 */
const COMPATIBILITY_JAMO = new Map<number, CompatibilityJamo>([
  [0x3131, { keys: 'r', start: true }], // ㄱ
  [0x3132, { keys: 'R', start: true }], // ㄲ
  [0x3133, { keys: 'rt', start: true }], // ㄳ
  [0x3134, { keys: 's', start: true }], // ㄴ
  [0x3135, { keys: 'sw', start: true }], // ㄵ
  [0x3136, { keys: 'sg', start: true }], // ㄶ
  [0x3137, { keys: 'e', start: true }], // ㄷ
  [0x3138, { keys: 'E', start: true }], // ㄸ
  [0x3139, { keys: 'f', start: true }], // ㄹ
  [0x313a, { keys: 'fr', start: true }], // ㄺ
  [0x313b, { keys: 'fa', start: true }], // ㄻ
  [0x313c, { keys: 'fq', start: true }], // ㄼ
  [0x313d, { keys: 'ft', start: true }], // ㄽ
  [0x313e, { keys: 'fx', start: true }], // ㄾ
  [0x313f, { keys: 'fv', start: true }], // ㄿ
  [0x3140, { keys: 'fg', start: true }], // ㅀ
  [0x3141, { keys: 'a', start: true }], // ㅁ
  [0x3142, { keys: 'q', start: true }], // ㅂ
  [0x3143, { keys: 'Q', start: true }], // ㅃ
  [0x3144, { keys: 'qt', start: true }], // ㅄ
  [0x3145, { keys: 't', start: true }], // ㅅ
  [0x3146, { keys: 'T', start: true }], // ㅆ
  [0x3147, { keys: 'd', start: true }], // ㅇ
  [0x3148, { keys: 'w', start: true }], // ㅈ
  [0x3149, { keys: 'W', start: true }], // ㅉ
  [0x314a, { keys: 'c', start: true }], // ㅊ
  [0x314b, { keys: 'z', start: true }], // ㅋ
  [0x314c, { keys: 'x', start: true }], // ㅌ
  [0x314d, { keys: 'v', start: true }], // ㅍ
  [0x314e, { keys: 'g', start: true }], // ㅎ
  [0x314f, { keys: 'k', start: false }], // ㅏ
  [0x3150, { keys: 'o', start: false }], // ㅐ
  [0x3151, { keys: 'i', start: false }], // ㅑ
  [0x3152, { keys: 'O', start: false }], // ㅒ
  [0x3153, { keys: 'j', start: false }], // ㅓ
  [0x3154, { keys: 'p', start: false }], // ㅔ
  [0x3155, { keys: 'u', start: false }], // ㅕ
  [0x3156, { keys: 'P', start: false }], // ㅖ
  [0x3157, { keys: 'h', start: false }], // ㅗ
  [0x3158, { keys: 'hk', start: false }], // ㅘ
  [0x3159, { keys: 'ho', start: false }], // ㅙ
  [0x315a, { keys: 'hl', start: false }], // ㅚ
  [0x315b, { keys: 'y', start: false }], // ㅛ
  [0x315c, { keys: 'n', start: false }], // ㅜ
  [0x315d, { keys: 'nj', start: false }], // ㅝ
  [0x315e, { keys: 'np', start: false }], // ㅞ
  [0x315f, { keys: 'nl', start: false }], // ㅟ
  [0x3160, { keys: 'b', start: false }], // ㅠ
  [0x3161, { keys: 'm', start: false }], // ㅡ
  [0x3162, { keys: 'ml', start: false }], // ㅢ
  [0x3163, { keys: 'l', start: false }], // ㅣ
]);

const SYLLABLE_FIRST = 0xac00;
const SYLLABLE_LAST = 0xd7a3;

const HANGUL_TEXT = /\p{Script=Hangul}/u;

/** True when `text` contains any Hangul script character (syllables, jamo, halfwidth). */
export function isHangulText(text: string): boolean {
  return HANGUL_TEXT.test(text);
}

/**
 * Convert Hangul syllables and compatibility jamo to their dubeolsik key
 * sequences. Other Hangul script characters (conjoining, extended, halfwidth)
 * are dropped; every other character passes through unchanged.
 */
export function hangulToKeys(text: string): string {
  let result = '';
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) continue;
    const cell = hangulCell(codePoint);
    if (cell) {
      result += cell.keys;
      continue;
    }
    if (isHangulText(character)) continue;
    result += character;
  }
  return result;
}

interface HangulCell {
  /** Keys produced by this character, in dubeolsik order. */
  keys: string;
  /** Whether a match may start here (syllable or compatibility consonant). */
  start: boolean;
}

/** Decompose one code point, or return null when it is not Hangul. */
function hangulCell(codePoint: number): HangulCell | null {
  if (codePoint >= SYLLABLE_FIRST && codePoint <= SYLLABLE_LAST) {
    const offset = codePoint - SYLLABLE_FIRST;
    const initial = Math.floor(offset / 588);
    const medial = Math.floor((offset % 588) / 28);
    const final = offset % 28;
    return {
      keys: INITIAL_KEYS[initial] + MEDIAL_KEYS[medial] + FINAL_KEYS[final],
      start: true,
    };
  }
  return COMPATIBILITY_JAMO.get(codePoint) ?? null;
}

/** Uppercase dubeolsik keys that appear in the initial/medial/final tables. */
const SHIFTED_JAMO_KEYS: ReadonlySet<string> = new Set([
  'R',
  'E',
  'Q',
  'T',
  'W',
  'O',
  'P',
]);

/**
 * Normalize a raw flash query to a dubeolsik key stream.
 *
 * Hangul syllables and compatibility jamo are decomposed; lowercase Latin
 * `[a-z]` passes through, as do uppercase dubeolsik keys (Shifted consonants
 * and vowels). Any other uppercase Latin disables the jamo path -> null.
 */
export function jamoQuery(query: string): string | null {
  if (query.length === 0) return null;
  let keys = '';
  for (const character of query) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) return null;
    if (codePoint >= 0x61 && codePoint <= 0x7a) {
      keys += character;
      continue;
    }
    if (codePoint >= 0x41 && codePoint <= 0x5a) {
      if (!SHIFTED_JAMO_KEYS.has(character)) return null;
      keys += character;
      continue;
    }
    const cell = hangulCell(codePoint);
    if (!cell) return null;
    keys += cell.keys;
  }
  return keys.length > 0 ? keys : null;
}

/** Initial-consonant keys; Latin membership gates chosung queries. */
const CHOSUNG_KEY_SET: ReadonlySet<string> = new Set(INITIAL_KEYS);

/**
 * Chosung key for one Hangul syllable code point: its initial consonant only,
 * independent of the medial vowel and final consonant (값 = ㄱㅏㅂㅅ -> `r`).
 */
function syllableChosungKey(codePoint: number): string {
  const initial = Math.floor((codePoint - SYLLABLE_FIRST) / 588);
  return INITIAL_KEYS[initial];
}

/**
 * Normalize a raw flash query to a chosung (initial consonant) key stream.
 *
 * Hangul syllables contribute one initial-consonant key; compatibility
 * consonants contribute their dubeolsik keys (compound jamo two keys, e.g.
 * ㄳ -> `rt`). Only Latin from the initial-consonant key set passes (lowercase
 * or uppercase). Compatibility vowels, medial-vowel keys (`k`, `l`, ...),
 * other uppercase Latin, digits, whitespace and punctuation disable the path
 * -> null.
 */
export function chosungQuery(query: string): string | null {
  if (query.length === 0) return null;
  let keys = '';
  for (const character of query) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) return null;
    if (codePoint >= 0x61 && codePoint <= 0x7a) {
      if (!CHOSUNG_KEY_SET.has(character)) return null;
      keys += character;
      continue;
    }
    if (codePoint >= 0x41 && codePoint <= 0x5a) {
      if (!CHOSUNG_KEY_SET.has(character)) return null;
      keys += character;
      continue;
    }
    if (codePoint >= SYLLABLE_FIRST && codePoint <= SYLLABLE_LAST) {
      keys += syllableChosungKey(codePoint);
      continue;
    }
    // Only compatibility consonants (U+3131..U+314E) belong to a chosung run.
    const cell = COMPATIBILITY_JAMO.get(codePoint);
    if (!cell || !cell.start) return null;
    keys += cell.keys;
  }
  return keys.length > 0 ? keys : null;
}

/** Search hit with the next key the user would type to extend the match. */
export interface JamoHit extends SearchHit {
  /** Next key in the same run (after the matched keys), if any. */
  nextKey?: string;
}

interface RunCell extends HangulCell {
  /** UTF-16 start offset of the character in the line. */
  startOffset: number;
  /** UTF-16 end offset of the character in the line. */
  end: number;
  /** Index of the first key in the run's key string. */
  keyStart: number;
}

/**
 * Build the searchable key stream for one line. Only consecutive Hangul
 * syllables/compatibility jamo form runs; Latin, digits, whitespace and
 * punctuation break them.
 */
function buildRuns(text: string): RunCell[][] {
  const runs: RunCell[][] = [];
  let run: RunCell[] = [];
  let keyLength = 0;

  let offset = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    const cell = codePoint === undefined ? null : hangulCell(codePoint);
    if (!cell) {
      if (run.length > 0) {
        runs.push(run);
        run = [];
        keyLength = 0;
      }
      offset += character.length;
      continue;
    }
    run.push({
      keys: cell.keys,
      start: cell.start,
      startOffset: offset,
      end: offset + character.length,
      keyStart: keyLength,
    });
    keyLength += cell.keys.length;
    offset += character.length;
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/**
 * Search visible lines for jamo-prefix hits.
 *
 * A hit starts only at a run's syllable/initial position and may end in the
 * middle of a syllable. `end` is always the end of the syllable containing
 * the last matched key.
 */
export function findJamoHits(
  lines: readonly TextLine[],
  query: string
): JamoHit[] {
  const keys = jamoQuery(query);
  if (!keys) return [];

  const hits: JamoHit[] = [];
  for (const { line, text } of lines) {
    for (const run of buildRuns(text)) {
      const keyText = run.map((cell) => cell.keys).join('');
      for (let index = 0; index < run.length; index++) {
        const cell = run[index];
        if (!cell.start) continue;
        const keyStart = cell.keyStart;
        if (!keyText.startsWith(keys, keyStart)) continue;

        const lastKeyIndex = keyStart + keys.length - 1;
        let endCell = index;
        while (endCell < run.length && run[endCell].keyStart + run[endCell].keys.length - 1 < lastKeyIndex) {
          endCell += 1;
        }
        const start = run[index].startOffset;
        const end = run[endCell].end;
        const nextKeyIndex = keyStart + keys.length;
        const nextKey = nextKeyIndex < keyText.length ? keyText[nextKeyIndex] : undefined;
        const hit: JamoHit = {
          line,
          start,
          end,
          text: text.slice(start, end),
        };
        if (nextKey !== undefined) hit.nextKey = nextKey;
        hits.push(hit);
      }
    }
  }
  return hits;
}

interface ChosungCell {
  /** Initial-consonant keys contributed by this character. */
  keys: string;
  /** UTF-16 start offset of the character in the line. */
  startOffset: number;
  /** UTF-16 end offset of the character in the line. */
  end: number;
  /** Index of the first key in the run's key string. */
  keyStart: number;
}

/**
 * Build chosung runs for one line. Only consecutive Hangul syllables and
 * compatibility consonants join a run; vowels, Latin, digits, whitespace and
 * punctuation break them.
 */
function buildChosungRuns(text: string): ChosungCell[][] {
  const runs: ChosungCell[][] = [];
  let run: ChosungCell[] = [];
  let keyLength = 0;
  let offset = 0;

  for (const character of text) {
    const codePoint = character.codePointAt(0);
    let keys: string | null = null;
    if (codePoint !== undefined) {
      if (codePoint >= SYLLABLE_FIRST && codePoint <= SYLLABLE_LAST) {
        keys = syllableChosungKey(codePoint);
      } else {
        const cell = COMPATIBILITY_JAMO.get(codePoint);
        if (cell?.start) keys = cell.keys;
      }
    }
    if (keys === null) {
      if (run.length > 0) {
        runs.push(run);
        run = [];
        keyLength = 0;
      }
      offset += character.length;
      continue;
    }
    run.push({
      keys,
      startOffset: offset,
      end: offset + character.length,
      keyStart: keyLength,
    });
    keyLength += keys.length;
    offset += character.length;
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/**
 * Search visible lines for chosung (initial-consonant) prefix hits.
 *
 * A hit starts only at a syllable/initial position and the query must be a
 * prefix of the run's chosung stream from there. `end` is the end of the last
 * matched syllable; `nextKey` is the following syllable's initial key.
 */
export function findChosungHits(
  lines: readonly TextLine[],
  query: string
): JamoHit[] {
  const keys = chosungQuery(query);
  if (!keys) return [];

  const hits: JamoHit[] = [];
  for (const { line, text } of lines) {
    if (!isHangulText(text)) continue;
    for (const run of buildChosungRuns(text)) {
      const keyText = run.map((cell) => cell.keys).join('');
      for (let index = 0; index < run.length; index++) {
        const cell = run[index];
        if (!keyText.startsWith(keys, cell.keyStart)) continue;

        const lastKeyIndex = cell.keyStart + keys.length - 1;
        let endCell = index;
        while (
          endCell < run.length &&
          run[endCell].keyStart + run[endCell].keys.length - 1 < lastKeyIndex
        ) {
          endCell += 1;
        }
        const start = run[index].startOffset;
        const end = run[endCell].end;
        const hit: JamoHit = {
          line,
          start,
          end,
          text: text.slice(start, end),
        };
        const nextCell = run[endCell + 1];
        if (nextCell !== undefined) hit.nextKey = nextCell.keys[0];
        hits.push(hit);
      }
    }
  }
  return hits;
}
