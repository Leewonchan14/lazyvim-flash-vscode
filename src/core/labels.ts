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

/** Stability key shared by `assignLabels` and its `previousLabels` options. */
export function labelKey(hit: Pick<SearchHit, 'surface' | 'line' | 'start'>): string {
  return `${hit.surface ?? 0}:${hit.line}:${hit.start}`;
}

/**
 * De-duplicates positions, sorts by flash.nvim linear distance (ascending,
 * `(line, start)` tie-break), takes at most `maxLabels` (default: charset
 * length), and assigns label characters in charset order. The nearest hit gets
 * the first character.
 *
 * When `previousLabels` is given, a surviving position keeps its previous
 * label as long as that label is still assignable (charset, exclusions and
 * `maxLabels`) and not already claimed by a nearer hit; remaining hits take
 * the remaining labels in charset order. Hits stay nearest-first.
 */
export function assignLabels(
  hits: readonly SearchHit[],
  options: LabelOptions
): LabeledHit[] {
  const { charset, cursor, columns } = options;

  const unique: SearchHit[] = [];
  const seen = new Set<string>();
  for (const hit of hits) {
    const key = labelKey(hit);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(hit);
  }

  unique.sort(
    (a, b) =>
      labelDistance(a, cursor, columns) - labelDistance(b, cursor, columns) ||
      a.line - b.line ||
      a.start - b.start ||
      (a.surface ?? 0) - (b.surface ?? 0)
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

  const count = Math.min(labels.length, unique.length);
  const assigned: Array<string | undefined> = new Array(count).fill(undefined);
  const used = new Set<string>();

  const previous = options.previousLabels;
  if (previous !== undefined && previous.size > 0) {
    const assignable = new Set(labels);
    for (let index = 0; index < count; index += 1) {
      const label = previous.get(labelKey(unique[index]));
      if (label === undefined || used.has(label) || !assignable.has(label)) {
        continue;
      }
      used.add(label);
      assigned[index] = label;
    }
  }

  let nextLabel = 0;
  for (let index = 0; index < count; index += 1) {
    if (assigned[index] !== undefined) continue;
    while (
      nextLabel < labels.length &&
      used.has(labels[nextLabel])
    ) {
      nextLabel += 1;
    }
    if (nextLabel >= labels.length) break;
    used.add(labels[nextLabel]);
    assigned[index] = labels[nextLabel];
    nextLabel += 1;
  }

  const result: LabeledHit[] = [];
  for (let index = 0; index < count; index += 1) {
    const label = assigned[index];
    if (label === undefined) continue;
    result.push({ ...unique[index], label });
  }
  return result;
}
