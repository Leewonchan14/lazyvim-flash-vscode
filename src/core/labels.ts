import type { LabelOptions, LabeledHit, SearchHit } from '../shared';

/**
 * Label characters in configured order, deduplicated. Labels are the
 * configured (lowercase) charset only: there is no automatic uppercase
 * expansion, because `Shift`+label is reserved for adding a cursor.
 */
export function labelChars(charset: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const character of charset) {
    if (seen.has(character)) continue;
    seen.add(character);
    result.push(character);
  }
  return result;
}

/** flash.nvim linear distance: virtual position relative to the cursor. */
export function labelDistance(
  hit: SearchHit,
  cursor: { line: number; character: number },
  columns: number
): number {
  return Math.abs(
    hit.line * columns + hit.start - (cursor.line * columns + cursor.character)
  );
}

/**
 * De-duplicates positions, sorts by flash.nvim linear distance (ascending,
 * `(line, start)` tie-break), takes at most `maxLabels` (default: charset
 * length), and assigns label characters in charset order. The nearest hit gets
 * the first character.
 */
export function assignLabels(
  hits: readonly SearchHit[],
  options: LabelOptions
): LabeledHit[] {
  const { charset, cursor, columns } = options;

  const unique: SearchHit[] = [];
  const seen = new Set<string>();
  for (const hit of hits) {
    const key = `${hit.line}:${hit.start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(hit);
  }

  unique.sort(
    (a, b) =>
      labelDistance(a, cursor, columns) - labelDistance(b, cursor, columns) ||
      a.line - b.line ||
      a.start - b.start
  );

  const dedupedCharset: string[] = [];
  const charsetSeen = new Set<string>();
  for (const character of charset) {
    if (charsetSeen.has(character)) continue;
    charsetSeen.add(character);
    dedupedCharset.push(character);
  }

  const exclude = options.exclude;
  let allowed = exclude
    ? dedupedCharset.filter((character) => !exclude.has(character))
    : dedupedCharset;
  if (allowed.length === 0) allowed = dedupedCharset;

  const maxLabels = options.maxLabels ?? charset.length;
  const labels = allowed.slice(0, Math.max(0, maxLabels));

  const result: LabeledHit[] = [];
  const count = Math.min(labels.length, unique.length);
  for (let index = 0; index < count; index += 1) {
    const hit = unique[index];
    result.push({ ...hit, label: labels[index] });
  }
  return result;
}
