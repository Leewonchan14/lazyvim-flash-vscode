# SPEC v2 — flash-only LazyVim Flash (breaking simplification)

> Status: implemented in 0.2.0. See `SPEC.md`, `SPEC-core.md`, `SPEC-extension.md`, `SPEC-tests.md`.

Owner feedback on v0.1.0 (must follow exactly):

1. Flash entry shortcut must be **Alt+S** (not Ctrl+Alt+S, no nav-mode `s`).
2. Pressing a label like `a` must jump. (Root cause in v1: fuzzy mode labels a
   continuation character, and the fuzzy disambiguation then extends the query
   instead of jumping. Fuzzy is being removed.)
3. **Remove** from extras: `f/F/t/T` char flash + `;`/`,` repeat, **fuzzy mode**,
   **vim/nav mode** (motions, `v/V`, half-page, cursor-style switching, nav
   status/toggle).
4. **Backspace deleting the whole query must NOT exit flash** — flash stays
   alive with an empty query (`Esc` is the only cancel).
5. **Diff editors must work** (real `vscode.diff` scenario in E2E).
6. **Labels must follow flash.nvim order.**

Keep: `o` anchor swap (now a standalone command/shortcut), exact flash with
label jumps, query typing (incl. Korean IME), Enter nearest, Backspace, Esc,
status bar, single badge, "never edit the document".

## What stays from v1 (reuse code, trim surface)

- `src/core/search.ts` exact matching + smart case + continuation chars.
- `src/core/labels.ts` label assignment (update ordering + uppercase labels).
- `src/decorations.ts` single-badge rendering (remove charHint path).
- `src/status.ts` status bar (idle/flash only).
- tests harness (`node --test` units, `@vscode/test-electron` integration,
  Playwright CDP UI runner).

## Required behavior

### Entry / exit

- `Alt+S` (`editorTextFocus`) → `lazyvimFlash.flash`: capture
  `vscode.window.activeTextEditor` (the focused side of a diff editor works;
  v1 diag confirmed `activeTextEditor` is the focused diff side) and keep that
  editor in the session. All decorations/jumps use the captured editor, never
  a later `activeTextEditor`.
- Status bar item: idle `$(zap) FLASH` (click = flash); flashing
  `$(zap) s: ${query || '…'} · ${hits.length}`. Tooltip mentions Alt+S.
- `Esc` → cancel flash (keep native selection as it was before jumping).
- If the active editor changes away from the captured editor while flashing,
  cancel. If it changes back to the same editor, keep.
- Document change → cancel (never edit).

### Query / hits

- Visible lines of the captured editor (`visibleRanges`, full line text,
  dedupe/sort).
- Exact search only, smart case (`isCaseSensitiveQuery`), never across lines.
- Labels only over visible hits; continuation rule (chars right after a match)
  must exclude **both cases** of the char when the query is case-insensitive
  (flash.nvim `ignorecase` behavior), e.g. query `m.f` excludes `a`/`A`
  because `m.fa...` follows.
- `assignLabels` ordering = flash.nvim `label.distance`:
  sort labeled hits by `|(hit.line * columns + hit.start) − (cursor.line *
  columns + cursor.character)|` ascending, stable with `(line, start)` as
  tie-break. `columns` comes from `LabelOptions.columns`; the extension
  computes `Math.max(80, longest visible line length)`.
- Label characters = `lazyvimFlash.labelCharset` + its uppercase form
  (flash.nvim `label.uppercase = true`), deduped, in that order. Up to 52
  labels; hits beyond that get no label. Nearest hit gets the first character.
- Empty query: no hits/labels, status `s: … · 0`.

### Flash input / jump

- Printable text (including composed Korean) appends to query; recompute.
- **Backspace** removes the last UTF-16 unit; on an empty query it is a no-op
  (flash stays open). No exit.
- **Enter** jumps to the nearest hit (labeled order, hit[0]); no hits → no-op.
- **Label key** (single char, exact case-sensitive match against the assigned
  label; labels are lowercase + uppercase now) → jump:
  - no selection at entry → put the cursor at the hit start;
  - non-empty native selection at entry → `new Selection(anchor, hitStart)`
    (extend, anchor preserved) and end flash.
  - after jump: clear decorations, status back to idle; reveal the hit.
- No label ⇔ append char to query. No separate multi-cursor add-cursor feature
  (uppercase letters are labels now).
- No fuzzy/char/repeat/word-flash/nav code may remain reachable.

### `o` anchor swap

- Command `lazyvimFlash.swapSelectionEnds`, keybinding **Alt+O** when
  `editorTextFocus && editorHasSelection`: swap anchor ↔ active of the primary
  selection (native selections too), no document edits. No nav mode involved.

### Status / debug

- DebugState simplifies to:
  `{ phase: 'off'|'flash', searchMode: 'exact'|null, query, hits (labels),
     decorations: {match,label,prompt}, statusText }`
  (`_debugState` command stays). Remove navMode/charTarget/cursorStyle/
  tracked*.
- Cursor style must NEVER be changed.

### Files

Delete: `src/nav.ts`, `src/motions.ts`, `src/core/fuzzy.ts`,
`tests/unit/fuzzy.test.ts`. Remove their imports/exports and tests.
Rewrite/extend: `src/extension.ts` (small flash-only controller),
`src/flash.ts` (keep collectVisibleLines; exact hits only),
`src/decorations.ts`, `src/status.ts`, `src/config.ts`, `src/shared.ts`,
`src/core/search.ts`, `src/core/labels.ts`, `package.json`,
`tests/unit/*`, `tests/integration/suite/*`, `tests/ui/run.mjs`,
`README.md`, `CHANGELOG.md`, `SPEC*.md` (update to v2; version 0.2.0).

`package.json` contributes exactly:
- commands: `lazyvimFlash.flash`, `lazyvimFlash.swapSelectionEnds`,
  `lazyvimFlash.escape`, `lazyvimFlash.backspace`,
  `lazyvimFlash.acceptNearest`, `lazyvimFlash._debugState`.
- keybindings: `alt+s` → flash; `alt+o` → swapSelectionEnds
  (`editorHasSelection`); `escape` → escape (`lazyvimFlash.flashActive`);
  `backspace` → backspace (flashActive); `enter` → acceptNearest (flashActive).
- settings: `labelCharset`, `smartCase`, `showStatusBar` (drop
  `autoExitNavOnUnmappedKey`). Version `0.2.0`.

## Unit tests (node:test)

Keep exact tests + labels tests; delete fuzzy tests. Add:
- continuation excludes both cases for an insensitive query (`fla` over
  `flAs` → contains `s` and `S`; smart-case uppercase query excludes only the
  exact case).
- label distance = flash.nvim linear formula with `columns: 80` and a case
  where it differs from line-only ordering (cursor `(1,10)`, hits
  `(1,2)`/`(0,0)`/`(2,2)` → order `(1,2)`, `(2,2)`, `(0,0)` or compute
  precisely; assert the array).
- uppercase labels continue after the charset (`"abAB"` → hits get a,b,A,B).
Everything else must pass.

## Integration E2E (rewrite `feature.test.ts`)

Required tests (~18):
1. activation + idle status `FLASH`.
2. `Alt`+entry via command → phase flash, query '', no hits.
3. exact hits on fixture query `flash` (6, labels a..h as before).
4. **label jump**: query `fla` (7 hits), press the first label → cursor at
   `(0, firstFlashIndex)`, phase off, no decorations.
5. **continuation label rule**: query `m.f` on a scratch doc `m.failedLigands`
   ×3 → labels must NOT include `a`/`A`; pressing `s` (first label) jumps to
   `(0,0)`; pressing `a` instead extends the query (`m.fa`, hits 3) — assert
   both behaviors in two separate runs.
6. Enter nearest jump.
7. Backspace edits query; **backspace on empty stays flash** (query '', phase
   flash; Esc exits).
8. smartcase `Flash` (0 hits) vs `flash` (6).
9. Korean query `한글` (3 hits, jump).
10. typing when flash is off passes through (`type` inserts).
11. `Esc` cancels with no document change.
12. selection-extending jump: native selection anchor preserved.
13. `o` swap command on a native selection.
14. **diff editor**: write two temp files, `vscode.diff`; focus the right side,
    cursor `(0,0)`, enter flash (command / Alt+S), type `m.f`, assert 3 hits,
    press first label → right editor cursor at the expected hit, left editor
    untouched, both documents clean.
15. no document edits across a full flash+jump sequence (`isDirty` false).
16. status text while flashing (`s: fla · 7`) and after jump (`FLASH`).
17. decorations single badge: match 7/label 7/prompt 1 (no double badge).
18. empty query after backspace shows `· 0` and no labels.
Unit/integration counts can be adjusted if a case merges, but every behavior
above must be asserted.

## UI runner (`npm run test:ui`)

Update scenario: launch, screenshot `01-launch.png`, press **Alt+S**, type
`fla`, screenshot `02-flash-labels.png`, press the first visible label key
(read it from the status/hits? simplest: press `a` only if it is a label —
for query `fla` it is: labels a,s,d...) → screenshot `03-after-jump.png`;
assert status bar contains `FLASH` idle and `fla` while flashing. Update the
artifact names used by README. Keep CDP + xdotool fallback and cleanup.

## Acceptance (run in this worktree; no git)

```
npm run typecheck
npm run build
node --test tests/unit/            # all pass
for i in 1 2 3 4 5; do npm run test:integration; done   # all tests pass each run
npm run test:ui                    # full run OK, screenshots written
grep -r "navMode\|visualLine\|charFlash\|flashFuzzy\|moveLeft" src || true
```

`grep` must return no matches in `src/`. Report files, real command output,
test counts, screenshot paths, and deviations.
