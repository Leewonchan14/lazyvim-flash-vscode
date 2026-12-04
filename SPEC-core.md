# SPEC — core (pure search/labels)

Owned files (only these may change):

- `src/core/search.ts`
- `src/core/fuzzy.ts`
- `src/core/labels.ts`
- `tests/unit/**`

Read `SPEC.md` and `src/shared.ts` first. Signatures in the stubs are frozen.
No `vscode` import, no Node import in `src/core` (tests may use anything).

## 1. `src/core/search.ts`

### `isCaseSensitiveQuery(query, smartCase)`

- If `smartCase === false` → `false`.
- Else `true` iff the query contains at least one **uppercase Latin** letter
  (`/\p{Script=Latin}/u` + `toUpperCase() !== toLowerCase()` and already
  uppercase). Korean/Japanese/etc. never make it case-sensitive.

### `findExactMatches(lines, query, options?)`

- Empty query → `[]` (never match empty strings).
- `caseSensitive` resolved once: `options.caseSensitive ?? isCaseSensitiveQuery(query, true)`.
- Filtering: case-insensitive matches fold **Latin letters only**; other
  scripts compare exactly. This is the Chrome extension's `foldLatin`.
- Non-overlapping matches per line, scanning left→right (`"aaaa"` + `"aa"` →
  hits at 0 and 2; `"aaa"` + `"aa"` → one hit at 0).
- Never crosses a line boundary.
- `start`/`end` are UTF-16 offsets into `line.text`, `text = slice(start,end)`.
- Preserve input line order; within a line, ascending `start`.

### `continuationChars(lines, hits, options?)`

- For each hit, take `line.text[hit.end]` (the character immediately after).
  End-of-line contributes nothing.
- Case-fold each collected character iff the same query sensitivity is
  case-insensitive (Latin-only folding again). Return a `Set<string>`.
- Empty hits → empty set.

## 2. `src/core/fuzzy.ts` — `findFuzzyMatches(lines, query, options?)`

- Empty query → `[]`.
- Sensitivity identical to exact (smart case, Latin-only folding). Perform the
  subsequence scan on the folded line, but map offsets back to the original
  string (fold Latin letters 1:1 code units; never change string length).
- Per line, per **starting position**: find the shortest greedy window where
  the query characters appear in order (non-overlapping). One hit per start
  position; de-duplicate identical `(start,end)` windows (keep the first).
- Never crosses lines.
- `score` (lower better), deterministic ordering:
  1. smaller score first, where `score = (end - start)` (window width);
  2. tie → smaller distance from the cursor is NOT known here, so tie → line
     ascending, then `start` ascending.
  (Label ordering by distance happens later in `assignLabels`.)
- Return all hits; the caller caps via labels.

## 3. `src/core/labels.ts` — `assignLabels(hits, options)`

- Deduplicate by `(line, start)`, keeping the first.
- Sort by distance from `options.cursor`:
  1. `|hit.line - cursor.line|` ascending,
  2. then, for hits on the same line as the cursor, `|hit.start - cursor.character|` ascending,
  3. then `hit.line`, then `hit.start` ascending.
  (Hits on different lines are ordered primarily by line distance; within equal
  line distance keep document order — the exact key is:
  `lineDistance`, then `hit.line`, then `hit.start`. This matches
  "nearest first" deterministically for the fixture.)
- `maxLabels` = `options.maxLabels ?? options.charset.length`.
- Allowed labels = charset characters not present in `options.exclude`
  (compare single UTF-16 characters). If that leaves nothing, fall back to the
  full charset. Take the first `maxLabels` allowed characters.
- Assign in charset order to the sorted hits; drop hits beyond the label count.
  Return `{...hit, label}` with the same `line/start/end/text`.
- `charset` may contain duplicate characters — ignore duplicates (keep first
  occurrence) but do not otherwise reorder.

## 4. Unit tests (`node --test tests/unit/`)

Use `node:test` + `node:assert/strict`. Import source with explicit `.ts`
extension (Node 26 type stripping; avoid TS enums/namespaces/parameter
properties in test files). Required cases (≥ 14 tests):

Exact:
1. basic multi-hit on one line (fixture-like `"flash fixture: flash"` → 2).
2. non-overlapping (`"aaa"` query `"aa"` → starts 0, 2).
3. no cross-line match (query spanning end of line 0 + start of line 1).
4. lowercase query folds Latin: `"Flash"` matches both `"flash"` and `"Flash"`.
5. uppercase-containing query is case-sensitive: `"Flash"` does not match
   `"flash"`.
6. Korean query `"한글"` matches 3 occurrences in
   `"// 한글 플래시 테스트: 한글 검색 한글"`; offsets are UTF-16.
7. `caseSensitive: false` forces insensitive; `caseSensitive: true` forces
   sensitive.
8. `continuationChars` returns `"s"` for query `"fla"` over `"flash"` and is
   empty for a match at end-of-line.
9. `continuationChars` folding: insensitive query `"fla"` over `"flAsh"` →
   contains `"s"` (folded).

Fuzzy:
10. `"flsh"` matches `"flash"` (f,l,s,h) at `[0,5)`; no match for `"xyz"`.
11. shortest window per start: `"fla"` on `"flash fuzzy flow fla"` (fixture
    line 0 text is `"// flash fixture: flash fuzzy flow fla"`): first hit
    starts at the first `flash` occurrence with `[3,6)`, and the end-of-line
    `fla` produces a hit at `[len-3, len)`.
12. fuzzy never crosses lines: query `"ab"` with `"a"` at end of line 0 and
    `"b"` at start of line 1 → no hits.
13. uppercase query `"FS"` does not match lowercase `"flash"`; `"fs"` does.

Labels:
14. distance ordering: hits `(line 0,start 10)`, `(line 5,start 0)`,
    `(line 0,start 2)`, cursor `(0,0)` with charset `"asd"` → labels
    `[a@ (0,2), s@ (0,10), d@ (5,0)]`.
15. exclusion: same hits, charset `"asdf"`, exclude `{"a"}` → labels start
    `s,d,f`.
16. fallback: exclude every charset char → full charset used.
17. `maxLabels` truncates; duplicates by `(line,start)` are removed.

Acceptance command (must print pass, 0 failures):

```
node --test tests/unit/
```

Also `npx tsc -p tsconfig.json --noEmit` must stay clean for your files.
Do not edit `tests/fixtures/sample.ts`, `package.json`, `src/shared.ts`, or
anything under `src/` outside `src/core/`.
