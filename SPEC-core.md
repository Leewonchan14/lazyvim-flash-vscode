# SPEC-core — exact search and labels (v2, 0.2.0)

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

`expandLabelCharset(charset)`:

- Configured characters first, in order, deduplicated.
- Then each character's single-code-unit uppercase form, in order,
  deduplicated. Default charset yields 52 labels (`a…m`, `A…M`).

`assignLabels(hits, { charset, cursor, columns, exclude?, maxLabels? })`:

1. De-duplicate `(line, start)`.
2. Sort by `|hit.line * columns + hit.start − (cursor.line * columns +
   cursor.character)|`; tie-break `(line, start)`.
3. Remove excluded characters; if everything is excluded, fall back to the
   full charset.
4. Take at most `maxLabels` (default `charset.length`).
5. Assign in order: nearest hit gets the first character.

The extension passes `columns = max(80, longest visible line length)` and the
case-aware continuation exclusion set.

## Unit coverage (`tests/unit/`)

- `exact.test.ts`: occurrences, non-overlap, line boundaries, empty query,
  smart case, explicit case sensitivity, Korean offsets, continuation at
  line end, both-case exclusion for insensitive queries, exact-case exclusion
  for smart-case uppercase queries.
- `labels.test.ts`: linear distance, the `(1,10)` case where linear ordering
  differs from line-only ordering, uppercase continuation after the charset,
  exclusion/fallback, `maxLabels`, duplicate positions/charset.
