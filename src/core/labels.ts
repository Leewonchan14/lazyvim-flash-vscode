import type { LabelOptions, LabeledHit, SearchHit } from '../shared';

/**
 * FROZEN signature. Implementation owned by the "core" work item
 * (SPEC-core.md).
 *
 * Sorts hits by distance from the cursor, de-duplicates positions, takes at
 * most `maxLabels` (default: charset length), and assigns label characters in
 * charset order. Nearest hit gets the first character.
 */
export function assignLabels(
  _hits: readonly SearchHit[],
  _options: LabelOptions
): LabeledHit[] {
  throw new Error('not implemented (core work item)');
}
