# SPEC-tests — verification plan (v3, 0.3.0)

## Commands

```sh
npm run typecheck
npm run build
node --test tests/unit/
for i in 1 2 3 4 5; do npm run test:integration; done
npm run test:ui
```

## Unit (`tests/unit/`)

`node:test`, no extension host (32 cases):

- `exact.test.ts` — exact matching, smart case, explicit sensitivity, Korean
  UTF-16 offsets, non-overlap, line boundaries, continuation at EOL,
  both-case continuation exclusion for insensitive queries, exact-case only
  for sensitive queries.
- `labels.test.ts` — flash.nvim linear distance with `columns: 80`
  (including the `(1,10)` case that differs from line-only ordering),
  lowercase-only labels, `labelChars` deduplication (no uppercase expansion),
  the 27th hit getting no label, exclusion/fallback, `maxLabels`, duplicate
  positions/charset.
- `surfaces.test.ts` — active editor first, visible last-focused fallback,
  text tab uri, diff modified-first with original fallback, multi-diff
  `textDiffs` (last-focused preference, original fallback), webview/notebook
  refusal, custom editor with/without a visible TextEditor, single-visible
  fallback, ambiguous `null`.

## Integration (`tests/integration/suite/feature.test.ts`)

Runs in a real extension host under xvfb. Twenty-four scenarios
(3 smoke + 21 feature):

1. Activation + idle status `FLASH`.
2. Flash command (Alt+S path) → phase flash, empty query, no hits, status
   `s: … · 0`.
3. Fixture query `flash` → 6 hits, labels `a s d f g h`.
4. Query `fla` → 7 hits; first label jumps, phase off, no decorations.
5. Scratch `m.failedLigands` ×3: labels exclude `a`/`A`; in separate runs,
   the first label jumps and `a` extends the query to `m.fa` with 3 hits.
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
15. **Multi-diff `vscode.changes`** with
    `[[Uri.file(rightPath), Uri.file(leftPath), Uri.file(rightPath)]]`:
    after closing other editors, the changes tab is active; query `m.f` → 3
    hits, labels `s,d,f`; a label jumps the right (modified) side, the left
    side and both documents stay clean.
16. **Shift+label multi-cursor**: fixture query `flash` (6 hits), typing the
    uppercase of `hits[1].label` yields `editor.selections.length === 2`,
    phase still flash, query and hits unchanged; `Esc` turns flash off and
    keeps 2 selections; document pristine.
17. **Webview surface**: with no editors open, the Settings webview tab is
    active and `activeTextEditor` is null; `lazyvimFlash.flash` stays off
    (no hits, idle `FLASH` status) instead of falling through.
18. A full flash+jump sequence leaves the document pristine.
19. Status `$(zap) s: fla · 7` while flashing, `$(zap) FLASH` after.
20. Decorations `{ match: 7, label: 7, prompt: 1 }`.
21. Query emptied with Backspace → `s: … · 0`, no labels, flash still on.

## UI (`tests/ui/run.mjs`)

- Launch fixture; wait for the idle status `FLASH`; screenshot
  `01-launch.png`.
- Press `Alt+S`, type `fla`; screenshot `02-flash-labels.png`; assert status
  contains `fla`.
- Press `a` (first label for `fla`); screenshot `03-after-jump.png`; assert
  status returns to `FLASH`.
- Korean evidence: reopen flash, `page.keyboard.insertText('한글')`; if the
  status contains `한글`, screenshot `04-korean.png` and, when hits exist,
  press `a`, wait for `FLASH`, screenshot `05-korean-jump.png`. If injection
  yields no Korean, log `[ui] korean injection unavailable (skipped)`.
- CDP + Playwright primary path; xdotool/scrot fallback kept. Startup polls
  the status bar instead of a fixed delay. Cleanup kills the process group
  and removes the temporary user-data directory.

## Acceptance

All of the above pass; `npm run test:integration` reports 24/24 five times in
a row and the UI run writes five non-blank screenshots.
`grep -r "navMode\|visualLine\|charFlash\|flashFuzzy\|moveLeft" src` returns
no matches.
