# SPEC v3 — all text-editor surfaces + Shift+label multi-cursor

Owner feedback (latest, must follow):

1. Flash must work on **every text surface** VS Code shows: normal editors,
   `vscode.diff`, **multi-diff / PR "Changes" views** (`vscode.changes`),
   custom text editors, and other text editors — not only the simple diff.
   (Webviews such as a PR description/comments cannot be read by another
   extension; document that limitation and give feedback instead of silence.)
2. **Shift+label multi-cursor flash** must be (re-)added.
3. Keep v0.2 behavior: Alt+S entry, `Alt+O` anchor swap, exact-only flash,
   no fuzzy/nav/char flash, backspace on empty keeps flash, single badge,
   diff support, never edit the document, Korean IME.

## Label semantics (multi-cursor vs flash.nvim uppercase)

- Revert the uppercase label expansion: labels are the configured lowercase
  charset only (default 26). `Shift`+label is therefore free for multi-cursor.
- flash.nvim **ordering** stays: linear distance
  `|hit.line*columns + hit.start − (cursor.line*columns + cursor.character)|`
  ascending, tie-break `(line, start)`, nearest gets `a`, next `s`, …
  (`columns = max(80, longest visible line length)`).
- Continuation rule unchanged (case-insensitive queries exclude both cases).
- Hits beyond the label count get no label (highlight only).

### Shift+label multi-cursor

- While flash is open, a single uppercase character whose lowercase matches an
  assigned label (`label.toUpperCase() === text`) → **add a cursor** at that
  hit and keep flash open (query and labels unchanged). If flash was started
  with a native selection (anchor), add `new Selection(anchor, hitStart)` for
  that hit; otherwise add an empty selection.
- Ignore duplicates (same position). Do not append the uppercase character to
  the query when it matched a label.
- A character that is not a label (uppercase or not) appends to the query.
- Lowercase label → jump (existing). `Enter` → nearest (existing).
- Esc cancels flash and leaves the added cursors in place.
- Status text may stay `s: query · n`; no extra UI required (optional `· +n`
  is allowed only if the existing test expectations are updated).

## Surface resolution (all TextEditor surfaces)

- Track `lastFocusedEditor`: initialise from `window.activeTextEditor`, update
  on `onDidChangeActiveTextEditor` (non-null) and on
  `onDidChangeTextEditorSelection` (event.textEditor); prune entries no longer
  in `window.visibleTextEditors`.
- `resolveFlashEditor()` at entry:
  1. `window.activeTextEditor`;
  2. `lastFocusedEditor` if still visible;
  3. active tab input (`window.tabGroups.activeTabGroup.activeTab?.input`):
     - duck-typed `uri` (text tab) → visible editor with that document uri;
     - `original`/`modified` (diff tab) → prefer `modified`;
     - `textDiffs` array (multi-diff tab, vscode.changes/PR changes) → collect
       `modified ?? original` uris and pick the visible editor, preferring the
       most recently focused one;
     - notebook/custom/webview inputs otherwise → no editor.
  4. exactly one visible text editor → use it;
  5. otherwise `null`.
- If `null`: show a 2-second status-bar message
  `flash: 이 화면에서는 텍스트 편집기를 찾을 수 없습니다` and do not enter flash.
- Keybinding `alt+s` `when` must fire in editor surfaces beyond
  `editorTextFocus`: use `"editorTextFocus || editorFocus || webviewFocus"`
  so custom editors/webviews get the command (webviews then show the message).
- Keep the captured editor for decorations/jumps (v0.2 behavior). Editor switch
  while flashing cancels (v0.2).
- Webviews (PR description, PR comments, extension README) cannot be read by
  third-party extensions — document this. Any text editor surface (including
  multi-diff file diffs and notebook cells, if activeTextEditor is exposed)
  must work.

## E2E additions

- **Multi-diff**: open `vscode.changes` with
  `[[Uri.file(rightPath), Uri.file(leftPath), Uri.file(rightPath)]]` (label,
  original, modified — verified working). Focus the right side, set cursor,
  run flash, query `m.f` → 3 hits labels `s,d,f` (continuation excludes `a`),
  press a label → right cursor jumps, left untouched, docs clean.
- **Shift+label multi-cursor**: flash `flash` (6 hits), type uppercase of
  `hits[1].label` → `editor.selections.length === 2`, phase still flash,
  query unchanged, hits unchanged; Esc → flash off, 2 selections remain.
- **Diff** test stays.
- **Korean** integration test stays.
- Existing 21 tests keep passing (adjust the uppercase-label expectations if
  any assumed uppercase labels).
- UI runner: keep Alt+S scenario; add Korean evidence: after opening flash,
  `page.keyboard.insertText('한글')` and wait; if the status contains `한글`,
  screenshot `04-korean.png` and (if a label exists) press the first label,
  screenshot `05-korean-jump.png`; if injection yields no Korean, log
  `[ui] korean injection unavailable (skipped)` and continue (integration test
  covers the query path). Also assert the status bar contains `한글` when the
  injection succeeded.
- Unit tests: labels are lowercase only; distance ordering unchanged; no
  uppercase expansion. Add a case asserting a 27th hit gets no label.

## Acceptance

```
npm run typecheck
npm run build
node --test tests/unit/
for i in 1 2 3 4 5; do npm run test:integration; done   # all pass each run (>=23 tests)
npm run test:ui                                          # full run OK, screenshots
```

Report files, real summaries, screenshot paths, the webview limitation, and
deviations.
