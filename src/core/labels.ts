import type { LabelOptions, LabeledHit, SearchHit } from '../shared';

/**
 * Sorts hits by distance from the cursor, de-duplicates positions, takes at
 * most `maxLabels` (default: charset length), and assigns label characters in
 * charset order. Nearest hit gets the first character.
 */
export function assignLabels(
  hits: readonly SearchHit[],
  options: LabelOptions
): LabeledHit[] {
  const { charset, cursor } = options;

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
      Math.abs(a.line - cursor.line) - Math.abs(b.line - cursor.line) ||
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
