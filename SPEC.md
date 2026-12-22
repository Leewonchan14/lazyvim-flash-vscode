# SPEC — LazyVim Flash for VS Code (v3)

Version 0.3.0. Flash-only: no nav layer, no fuzzy search, no character flash.
`SPEC-v3.md` records the request; this file and the three companion specs
describe the implemented surface.

## Entry / exit

- `Alt+F` starts `lazyvimFlash.flash`. The keybinding fires for
  `editorTextFocus || editorFocus || webviewFocus`, so custom editors and
  webviews reach the command too.
- On entry the controller resolves an editor across **all text surfaces**
  (`src/surfaces.ts`; see `SPEC-extension.md`):
  1. `window.activeTextEditor`;
  2. the last focused editor while still visible;
  3. the active tab input: text tab by uri, diff tab (prefer modified), or a
     multi-diff tab (`textDiffs`, e.g. PR "Changes") picking the visible
     modified/original editor, preferring the most recently focused one;
  4. exactly one visible text editor;
  5. otherwise `null`.
- When no editor resolves, a 2-second status-bar message
  `flash: 이 화면에서는 텍스트 편집기를 찾을 수 없습니다` is shown and flash
  does not start.
- Webviews (PR description/comments, extension READMEs, custom webview
  editors) cannot be read by a third-party extension; they get the message.
- The resolved editor is captured for the whole session. Every decoration,
  distance calculation and jump uses that editor, including the focused side
  of a `vscode.diff` and the modified side of a multi-diff.
- `Esc` cancels flash. The native selection is not modified by flash itself,
  so cancelling restores it by construction.
- Switching the active editor away from the captured editor cancels flash.
  Switching back to the same editor while still flashing is a no-op.
- An edit to a flashed document cancels flash; other documents do not.

## Search

- Visible lines of the captured editor (`visibleRanges`, full line text,
  deduplicated and sorted).
- Exact substring search only; never across lines.
- Smart case: a query containing an uppercase Latin letter is
  case-sensitive, otherwise Latin letters are folded.
- Empty query: no hits, no labels, status `$(zap) s: … · 0`.

## Labels

- Only visible hits are labelled, at most one label per hit; hits beyond the
  label count are highlighted only.
- Label characters are the configured charset only, default 26 lowercase
  characters (`asdfghjklqwertyuiopzxcvbnm`). There is no uppercase expansion;
  `Shift`+label is reserved for multi-cursor.
- Continuation characters (the character right after a match) are excluded
  from labels. For a case-insensitive query both cases are excluded; for a
  case-sensitive query only the exact character.
- Label order is flash.nvim `label.distance`:
  `|hit.line * columns + hit.start − (cursor.line * columns + cursor.character)|`
  ascending, `(line, start)` tie-break, where
  `columns = max(80, longest visible line length)`.
  The nearest hit receives the first character.
- The badge is rendered exactly once per labelled hit.

## Jump / multi-cursor

- Printable text appends to the query (including composed Korean).
- `Backspace` removes one UTF-16 unit; on an empty query it is a no-op.
- `Enter` jumps to `hits[0]`; no hits is a no-op.
- A single lowercase character equal to a label (case-sensitive) jumps.
  Otherwise it appends to the query.
- **Shift+label**: a single uppercase character whose lowercase is an
  assigned label adds a cursor at that hit and keeps flash open (query and
  labels unchanged). With an entry anchor the new selection is
  `new Selection(anchor, hitStart)`, otherwise an empty selection at the hit.
  Duplicates at the same position are ignored, and the uppercase character is
  not appended to the query.
- Empty native selection at entry: cursor moves to the hit start.
- Non-empty native selection at entry: selection becomes
  `new Selection(anchor, hitStart)`; the anchor is preserved.
- After a jump: decorations clear, status returns to idle, the hit is
  revealed. Flash is off.
- `Esc` cancels flash and leaves any added cursors in place.
- Documents are never edited by flash or by the anchor swap.

## Anchor swap

`lazyvimFlash.swapSelectionEnds` (`Alt+O`, `editorHasSelection`) swaps the
primary selection's anchor and active position without editing.

## Status / debug

- Idle: `$(zap) FLASH`; clicking it starts flash. Tooltip mentions `Alt+F`.
- Flashing: `$(zap) s: ${query || '…'} · ${hits.length}`.
- Cursor style is never changed.
- `lazyvimFlash._debugState` returns
  `{ phase, searchMode, query, hits, decorations: {match,label,prompt}, statusText }`.

## Acceptance

See `SPEC-tests.md`. Version 0.3.0.
