# SPEC — LazyVim Flash for VS Code (v2)

Version 0.2.0. Flash-only: no nav layer, no fuzzy search, no character flash,
no multi-cursor addition. `SPEC-v2.md` records the breaking-change request;
this file and the three companion specs describe the implemented surface.

## Entry / exit

- `Alt+S` with `editorTextFocus` starts `lazyvimFlash.flash`.
- The controller captures `vscode.window.activeTextEditor` once. Every
  decoration, distance calculation and jump uses that captured editor. The
  focused side of a `vscode.diff` tab works.
- `Esc` cancels flash. The native selection is not modified by flash itself,
  so cancelling restores it by construction.
- Switching the active editor away from the captured editor cancels flash.
  Switching back to the same editor while still flashing is a no-op.
- Any document change cancels flash.

## Search

- Visible lines of the captured editor (`visibleRanges`, full line text,
  deduplicated and sorted).
- Exact substring search only; never across lines.
- Smart case: a query containing an uppercase Latin letter is
  case-sensitive, otherwise Latin letters are folded.
- Empty query: no hits, no labels, status `$(zap) s: … · 0`.

## Labels

- Only visible hits are labelled.
- Continuation characters (the character right after a match) are excluded
  from labels. For a case-insensitive query both cases are excluded; for a
  case-sensitive query only the exact character.
- Label order is flash.nvim `label.distance`:
  `|hit.line * columns + hit.start − (cursor.line * columns + cursor.character)|`
  ascending, `(line, start)` tie-break, where
  `columns = max(80, longest visible line length)`.
- Label characters are `lazyvimFlash.labelCharset` followed by each
  character's uppercase form, deduplicated, in order. At most 52 labels.
  The nearest hit receives the first character.
- The badge is rendered exactly once per labelled hit.

## Jump

- Printable text appends to the query (including composed Korean).
- `Backspace` removes one UTF-16 unit; on an empty query it is a no-op.
- `Enter` jumps to `hits[0]`; no hits is a no-op.
- A single character equal to a label (case-sensitive) jumps. Otherwise it
  appends to the query.
- Empty native selection at entry: cursor moves to the hit start.
- Non-empty native selection at entry: selection becomes
  `new Selection(anchor, hitStart)`; the anchor is preserved.
- After a jump: decorations clear, status returns to idle, the hit is
  revealed. Flash is off.
- Documents are never edited by flash or by the anchor swap.

## Anchor swap

`lazyvimFlash.swapSelectionEnds` (`Alt+O`, `editorHasSelection`) swaps the
primary selection's anchor and active position without editing.

## Status / debug

- Idle: `$(zap) FLASH`; clicking it starts flash. Tooltip mentions `Alt+S`.
- Flashing: `$(zap) s: ${query || '…'} · ${hits.length}`.
- Cursor style is never changed.
- `lazyvimFlash._debugState` returns
  `{ phase, searchMode, query, hits, decorations: {match,label,prompt}, statusText }`.

## Acceptance

See `SPEC-tests.md`. Version 0.2.0.
