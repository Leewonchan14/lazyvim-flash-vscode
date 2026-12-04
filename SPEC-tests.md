# SPEC-tests — verification plan (v2, 0.2.0)

## Commands

```sh
npm run typecheck
npm run build
node --test tests/unit/
npm run test:integration   # five consecutive runs required
npm run test:ui
```

## Unit (`tests/unit/`)

`node:test`, no extension host:

- `exact.test.ts` — exact matching, smart case, explicit sensitivity, Korean
  UTF-16 offsets, non-overlap, line boundaries, continuation at EOL,
  both-case continuation exclusion for insensitive queries, exact-case only
  for sensitive queries.
- `labels.test.ts` — flash.nvim linear distance with `columns: 80`
  (including the `(1,10)` case that differs from line-only ordering),
  uppercase labels after the charset, exclusion/fallback, `maxLabels`,
  duplicate positions/charset, `expandLabelCharset`.

## Integration (`tests/integration/suite/feature.test.ts`)

Runs in a real extension host under xvfb. Eighteen scenarios:

1. Activation + idle status `FLASH`.
2. Flash command (Alt+S path) → phase flash, empty query, no hits, status
   `s: … · 0`.
3. Fixture query `flash` → 6 hits, labels `a s d f g h`.
4. Query `fla` → 7 hits; first label jumps to `(0, 3)`, phase off, no
   decorations.
5. Scratch `m.failedLigands` ×3: labels exclude `a`/`A`; in separate runs,
   `s` jumps to `(0,0)` and `a` extends to `m.fa` with 3 hits.
6. `Enter` jumps to the nearest hit.
7. Backspace edits the query; Backspace on empty stays in flash; `Esc` exits.
8. Smart case: `Flash` → 0 hits; `flash` → 6.
9. Korean `한글` → 3 hits and a label jump.
10. Typing while flash is off inserts into the document.
11. `Esc` cancels with the document and native selection unchanged.
12. Non-empty selection at entry: jump extends from the preserved anchor.
13. `lazyvimFlash.swapSelectionEnds` on a native selection.
14. `vscode.diff`: right side focused, cursor `(0,0)`, query `m.f` → 3 hits,
    first label `s` → right cursor `(0,2)`, left side and both documents
    untouched/clean.
15. A full flash+jump sequence leaves the document pristine.
16. Status `$(zap) s: fla · 7` while flashing, `$(zap) FLASH` after.
17. Decorations `{ match: 7, label: 7, prompt: 1 }`.
18. Query emptied with Backspace → `s: … · 0`, no labels, flash still on.

## UI (`tests/ui/run.mjs`)

- Launch fixture; screenshot `01-launch.png`; assert idle status contains
  `FLASH`.
- Press `Alt+S`, type `fla`; screenshot `02-flash-labels.png`; assert status
  contains `fla`.
- Press `a` (first label for `fla`); screenshot `03-after-jump.png`; assert
  status returns to `FLASH`.
- CDP + Playwright primary path; xdotool/scrot fallback kept. Cleanup kills
  the process group and removes the temporary user-data directory.

## Acceptance

All of the above pass. `grep -r "navMode\|visualLine\|charFlash\|flashFuzzy\|moveLeft" src`
returns no matches.
