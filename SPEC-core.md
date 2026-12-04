# SPEC-core — exact search, labels, surfaces (v3, 0.3.0)

## Search (`src/core/search.ts`)

`findExactMatches(lines, query, { caseSensitive })`:

- Empty query returns `[]`.
- Matches are non-overlapping, left to right, per line.
- `caseSensitive` undefined means smart case: sensitive iff the query has an
  uppercase Latin letter.
- Case-insensitive folding applies to Latin letters only and preserves UTF-16
  length, so offsets index the original text.
- Korean and other non-Latin scripts compare exactly.
- Never matches across a line boundary.

`continuationChars(lines, hits, { caseSensitive })`:

- Returns the character immediately after each match (none at end of line).
- Case-insensitive: includes the raw character plus both its lower- and
  upper-case forms, so a label cannot extend a `query + char` that would
  otherwise still match.
- Case-sensitive: includes only the exact character.

## Labels (`src/core/labels.ts`)

`labelChars(charset)`:

- Deduplicates the configured characters in order.
- Does **not** append uppercase forms. Default charset yields 26 labels in
  configured order (`a`, `s`, `d`, …). Uppercase input is reserved for
  Shift+label multi-cursor.

`assignLabels(hits, { charset, cursor, columns, exclude?, maxLabels? })`:

1. De-duplicate `(line, start)`.
2. Sort by `|hit.line * columns + hit.start − (cursor.line * columns +
   cursor.character)|`; tie-break `(line, start)`.
3. Remove excluded characters; if everything is excluded, fall back to the
   full charset.
4. Take at most `maxLabels` (default `charset.length`, i.e. 26 by default).
5. Assign in order: nearest hit gets the first character.
6. Hits beyond the label count receive no label (highlight only).

The extension passes `columns = max(80, longest visible line length)` and the
case-aware continuation exclusion set.

## Surfaces (`src/surfaces.ts`)

`resolveSurfaceEditor(active, lastFocused, visible, tabInput)`:

1. `active` when set.
2. `lastFocused` when it is in `visible`.
3. Tab input:
   - `textDiffs` array → modified (else original) uris, preferring the last
     focused visible editor, then the first visible match;
   - `original`/`modified` → prefer modified, then original;
   - `uri` → visible editor with that document uri (a text tab, or a custom
     editor whose document still has a visible `TextEditor`);
   - `notebookType` → `null`;
   - a custom editor (`viewType` + `uri`) with no visible matching editor →
     `null`;
   - otherwise (webview/terminal) → `null`.
4. Exactly one visible editor (only when step 3 returned `undefined`).
5. `null`.

`null` from step 3 is final (webviews/notebooks/custom editors never fall
through to an unrelated visible editor); `undefined` allows step 4.

## Unit coverage (`tests/unit/`)

- `exact.test.ts`: occurrences, non-overlap, line boundaries, empty query,
  smart case, explicit case sensitivity, Korean offsets, continuation at
  line end, both-case exclusion for insensitive queries, exact-case exclusion
  for smart-case uppercase queries.
- `labels.test.ts`: linear distance, the `(1,10)` case where linear ordering
  differs from line-only ordering, lowercase-only labels, `labelChars`
  deduplication, the 27th hit getting no label, exclusion/fallback,
  `maxLabels`, duplicate positions/charset.
- `surfaces.test.ts`: active/last-focused order, text tab, diff modified
  preference and original fallback, multi-diff last-focused preference and
  original fallback, webview/notebook refusal, custom with/without a
  visible TextEditor, single-visible fallback, ambiguous null.
