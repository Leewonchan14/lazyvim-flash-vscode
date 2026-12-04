# SPEC — extension (VS Code wiring)

Owned files:

- `src/extension.ts` (replace stub)
- new files under `src/` (suggested: `src/config.ts`, `src/status.ts`,
  `src/decorations.ts`, `src/nav.ts`, `src/flash.ts`, `src/motions.ts`)
- **NOT** `src/shared.ts`, **NOT** `src/core/**` (calls core functions; they
  are implemented by the core work item), **NOT** `package.json`, **NOT**
  `tests/**`.

Read `SPEC.md` and `src/shared.ts` first. The command ids, keybindings and
settings in `package.json` are fixed — register exactly those command ids.
Import core functions from `./core/search`, `./core/fuzzy`, `./core/labels`
(signatures frozen; stubs throw until the core work item lands — that is fine
for your build-only acceptance).

## Activation (global, once)

`activate(context)` must:

1. Create one status bar item (left, priority 100) whose text follows the
   mapping below and whose command is `lazyvimFlash.toggleNavMode`.
2. Register every command from `package.json`:
   `lazyvimFlash.toggleNavMode`, `flash`, `flashFuzzy`, `flashWord`,
   `swapSelectionEnds`, `halfPageDown`, `halfPageUp`, `escape`, `backspace`,
   `acceptNearest`, `navEnter`, `navBackspace`, `_debugState`.
3. Register an override of the **`type`** command (do this exactly once):
   ```ts
   vscode.commands.registerCommand('type', (args: { text: string }) => {...})
   ```
   - flash active ⇒ the flash session consumes the text; return.
   - nav layer active ⇒ handle as a nav key (below); if not consumed and
     auto-exit is on ⇒ exit nav layer, then fall through to default typing.
   - otherwise ⇒ fall through.
   - Fall-through **must** be
     `vscode.commands.executeCommand('default:type', args)`.
4. Set context keys with `vscode.commands.executeCommand('setContext', ...)`:
   - `lazyvimFlash.navMode` — true when nav/visual/visualLine layer active
     (even while a flash started from it is open).
   - `lazyvimFlash.flashActive` — true while a flash session is open.
   - `lazyvimFlash.escapeable` — `navMode || flashActive`.
5. Subscribe to `onDidChangeActiveTextEditor` (end all state, restore the
   previous cursor style, clear context keys), `onDidChangeTextDocument`
   (cancel any flash — our own code never edits), `onDidChangeConfiguration`
   (refresh status text / label charset lazily), and `onDidChangeTextEditorSelection`
   (while flash is open and the change did not originate from us, re-run the
   query around the new cursor).
6. Dispose everything in `context.subscriptions`.

Do not intercept anything when `vscode.window.activeTextEditor` is undefined.
No command may ever call `edit`/`insert`/`delete`/`applyEdit` — this extension
never modifies the document.

## Layers / state machine

Phases exposed by `_debugState().phase`:

- `off` — nothing active.
- `nav` — nav layer.
- `visual` — char-wise selection (anchor held).
- `visualLine` — line-wise selection.
- `flash` — flash session open (remember which phase to restore).

`navMode` (context/debug) is true for `nav`, `visual`, `visualLine`, and is
still true while `phase === 'flash'` if the flash was started from the nav
layer. A one-shot flash started from the palette / direct command has
`navMode === false`; after jumping/cancelling it returns to `off`.

`toggleNavMode`: `off` → `nav`; any nav-layer phase → `off` (clear selection?
No — keep the selection, just disable the layer; restore cursor style).
Starting flash from `off` uses palette/`Ctrl+Alt+S`.

### Status bar text (exact format, used in tests)

- off: `$(zap) FLASH`
- nav: `$(zap) NAV`
- visual / visualLine: `$(zap) VIS`
- flash: `$(zap) ${modeLabel}: ${query || '…'} · ${hits.length}`
  where `modeLabel` = `s` (exact), `S` (fuzzy), `f` (char).
  For char flash `query` is the target character (or `…` before it is typed).
The item is hidden entirely when `lazyvimFlash.showStatusBar` is false.

## Nav key map (consumed by the `type` handler unless noted)

| key | nav | visual | visualLine |
| --- | --- | --- | --- |
| `h j k l` | move | extend selection | extend line selection |
| `w b e` | word motions | extend | extend |
| `0` `^` `$` | line start / first non-blank / line end | extend | extend |
| `gg` / `G` | document start / end | extend to doc start/end | extend |
| `v` | enter visual (empty selection at cursor) | exit to nav (collapse to active) | switch to visual at cursor |
| `V` | select current line (linewise) | switch to linewise | exit to nav |
| `o` | — | swap anchor ↔ active | swap lines |
| `s` / `S` | flash exact / fuzzy | flash, selection extends | flash, line selection extends |
| `f F t T` | char flash (await target) | same, extends | same, extends |
| `*` | flash word under cursor | same | same |
| `;` / `,` | repeat last char flash (same / opposite direction) | same | same |

- `Ctrl+d` / `Ctrl+u` are keybindings (not `type`) → half-page down/up
  (implement manually: move by `max(2, floor(visibleLineCount/2))` lines,
  keep the column clamped, reveal the cursor near center). Work in `nav` and
  `visual`/`visualLine` (extend).
- `Escape` (keybinding → `lazyvimFlash.escape`):
  flash → cancel flash and restore the previous nav-layer phase (or `off`);
  visual/visualLine → collapse to active end, phase `nav`;
  nav → `off` (selection kept).
- `Enter` in nav (`navEnter`): move cursor to the start of the next line
  (last line ⇒ clamp), **no edit**. In visual: extend to next line start.
- `Backspace` in nav (`navBackspace`): move the cursor one column left,
  clamped at column 0 (never wraps to the previous line; collapses a
  selection), **no edit**.
- Arrow keys / Home / End / PageUp / PageDown: not intercepted (native moves).
- Unmapped printable character in the nav layer:
  - `lazyvimFlash.autoExitNavOnUnmappedKey` true (default) ⇒ end the layer
    (restore cursor style, phase off) and let the character be typed.
  - false ⇒ consume it (do nothing).
- **Multi-character `type` text (IME commit / paste reasons): if flash is open,
  append as-is to the query. In the nav layer, treat as an unmapped key with
  auto-exit semantics (never swallow composed text silently).
- If the setting `lazyvimFlash.autoExitNavOnUnmappedKey` is off, `Escape`
  still exits via the escape binding.

### Fuzzy label/query disambiguation (required)

Exact mode keeps flash.nvim semantics: labels never use continuation
characters, so a label press always jumps. Fuzzy mode cannot guarantee that
(an extension can skip characters), so it must disambiguate dynamically:

> When a single printable character is typed in **fuzzy** mode and it matches
> an assigned label, first compute the hits for `query + char` on the same
> visible lines with the same smart case. If that candidate query has at least
> one hit, **append the character** to the query and recompute (do not jump).
> Only when the extended query has zero hits is the character treated as a
> label press (jump, or add cursor for Shift+label).

This keeps fuzzy queries typeable character-by-character (e.g. `f` → `l` →
`s` → `h`) while still allowing terminal label jumps. Exact and char modes do
not need this check.

### Motions

- Nav input must stay ordered under rapid key bursts (key repeat): the
  extension keeps an authoritative `navCursor`/`navAnchor` that is updated
  synchronously on every selection write, and computes subsequent motions from
  those tracked positions until the editor's selection change acknowledges the
  write. External selection changes (mouse, arrow keys) are adopted when the
  observed selection differs and no write is recent (≈120 ms).
- `h/j/k/l`, `0`, `$`, `gg`, `G` may use built-in editor commands
  (`cursorLeft`, `cursorRight`, `cursorUp`, `cursorDown`, `cursorLineStart`,
  `cursorLineEnd`, `cursorTop`, `cursorBottom`) and their `…Select` variants
  in visual phases. `^` targets the first non-whitespace character (custom).
- `w`, `b`, `e` are custom (word chars = `[\p{L}\p{N}_]`), computed per line,
  wrapping across lines in reading order: `w` = start of next word (from the
  middle of a word first skip to its end), `b` = start of previous word,
  `e` = last character of the next word. Never leave the document.
- In `visual`/`visualLine` every motion replaces `selection.active` while the
  anchor stays fixed (`new Selection(anchor, target)`); directions may cross.
- Multi-cursor selections: `editor.selections.length > 1` during motions is
  out of scope for exactness — just apply the built-in command variants.

## Flash session

### Entry

- `s` (nav) / `lazyvimFlash.flash` (any) → exact mode, empty query.
- `S` (nav) / `lazyvimFlash.flashFuzzy` → fuzzy mode, empty query.
- `*` / `lazyvimFlash.flashWord` → exact mode, query = word under the cursor
  (`[\p{L}\p{N}_]+` run containing the cursor; ignore if none). At
  end-of-line (cursor on or past the last character) the word immediately
  before the cursor is used, so `*` still works with the cursor after a word.
- `f`/`F`/`t`/`T` (nav) → char mode, `charTarget = null` until the next
  printable character is typed. `f`/`t` search forward (document order after
  the cursor), `F`/`T` backward, case-sensitive; `t`/`T` land one character
  before/after the target (clamped to the line).
- `;`/`,` repeat the last char flash if any (`;` same direction, `,` inverted).
- While a flash is open, if a selection exists **at entry** (visual phase or
  a native selection), remember `anchor` and extend the selection when
  jumping; otherwise jumping moves the cursor.

### Query / hits (every query change, including empty query)

1. Collect visible lines: for every `editor.visibleRanges` line span, include
   the full line text (`document.lineAt(line).text`) with absolute line
   numbers; de-duplicate and sort. This is the search scope.
2. `caseSensitive = isCaseSensitiveQuery(query, smartCaseSetting)` for
   exact/fuzzy; char mode always `true`.
3. exact → `findExactMatches(lines, query, { caseSensitive })`.
   fuzzy → `findFuzzyMatches(lines, query, { caseSensitive })`.
   char → `findExactMatches(lines, charTarget, { caseSensitive: true })`
   filtered by direction relative to the cursor position at flash entry
   (forward: `line > cursor.line || (line === cursor.line && start > cursor.character)`;
   backward mirrored). Empty query ⇒ no hits, no labels.
4. Labels: `assignLabels(hits, { charset (setting; dedupe chars, drop
   whitespace), cursor: current editor position, exclude })` where `exclude`
   is `continuationChars(lines, hits, { caseSensitive })` **only in exact
   mode**; fuzzy/char pass no exclude.
5. Render:
   - all hits: match highlight decoration over `[start, end)`;
   - labeled hits: label badge at `start` (before-content badge with label
     character) + a charHint decoration (same style) — count both for debug;
   - one prompt decoration: `after` text on the active line's last character,
     e.g. ` ⟨ s:fla · 7 ⟩`, styled like a small dark badge.
   - `decorations` in debug = number of ranges actually applied per type.
6. `hits` in debug = labeled hits (nearest-first order).

Recompute on every query change, Backspace, selection change, and after
opening (empty query ⇒ labels for zero hits). Clear all decorations when the
session ends (jump, cancel, editor switch, document change).

### Input

- Printable text (including composed Korean) → append to query (char mode:
  first character sets `charTarget`; later characters are ignored once the
  target is set; `Backspace` clears it back to awaiting state).
- `Backspace` (command): remove the last UTF-16 code unit of the query
  (char mode: unset `charTarget` first). Empty query ⇒ cancel the flash.
- `Enter` (command): jump to the nearest hit (labeled hits are nearest-first;
  if there are no hits, cancel).
- `Escape` (command): cancel, restoring the previous phase; selection from
  before the flash stays untouched.
- Label character (single char, case-insensitive match against a labeled
  hit's label):
  - without Shift (lowercase label text) ⇒ **jump**: set the selection/cursor
    to the hit start (char `t`/`T`: one character before/after), end the flash
    and restore the nav-layer phase (one-shot flashes go `off`).
  - with Shift (e.g. label `s`, user types `S`) ⇒ **add cursor**: append
    `new Selection(hitPos, hitPos)` to `editor.selections`, keep the flash
    open (same query, same labels) so several cursors can be added. Ignore
    duplicates. If no labeled hit matches the uppercased character, fall
    through to normal query append.
- Other keys while flashing: consume (do nothing) except arrows/Home/End,
  which are allowed to move the cursor (a selection change re-runs the
  search around the new position).
- Every jump calls
  `editor.revealRange(new Range(pos,pos), TextEditorRevealType.InCenterIfOutsideViewport)`.

### Selection-extending jumps

If the flash was opened with a selection (or in visual/visualLine), a jump
sets `editor.selection = new Selection(anchor, target)`, where `anchor` is the
selection anchor captured at flash entry. Stay in the visual phase after the
jump (phase becomes `visual`/`visualLine` again). In linewise mode, expand the
result to whole lines.

### Char flash landing

- `f`: cursor at hit start.
- `t`: `hit.start - 1` clamped to ≥ 0 on the same line; if the line is empty
  of that char, no hit.
- `F` / `T`: mirrored (`T`: `hit.end` on that line, i.e. one after the char).
- Multi-cursor add works for char flash too.

## `o` — swap selection ends

`lazyvimFlash.swapSelectionEnds` and nav `o` (visual phases):

- If the primary selection is empty in `nav`: no-op.
- Else swap: `editor.selection = new Selection(selection.active, selection.anchor)`.
- In `visualLine`, rebuild the line selection with swapped anchor/active lines
  (keep whole-line expansion).
- Works with native selections too (command + `Ctrl+Alt+O` keybinding).

## Decorations (visual design)

Create decoration types once per extension activation (dispose on deactivate):

- match: background `rgba(255, 164, 60, 0.22)`, border `1px solid rgba(255, 164, 60, 0.45)`.
- label / charHint: `before` attachment:
  `contentText: <label>`, `color: '#1b1b1b'`, `backgroundColor: '#ff9d2e'`,
  `fontWeight: 'bold'`, `margin: '0 -0.55ch 0 0'` (badge overlays the first
  matched character; if the negative margin misbehaves on the current VS Code
  version, use `margin: '0 0.1ch 0 0'` instead — no layout breakage allowed).
- prompt: `after` attachment with a dark translucent background
  (`rgba(28, 28, 28, 0.92)`), color `#ffb26b`, border
  `1px solid rgba(255, 158, 46, 0.45)`, text as described above.
- Exactly one badge per labeled hit. exact / fuzzy flash applies the badge
  ranges to the `label` type and leaves `charHint` empty; char flash
  (`f`/`F`/`t`/`T`) applies them to `charHint` and leaves `label` empty.
  Never set the same badge ranges on both types — that renders two identical
  badges side by side.
- Label badges must appear at the hit start character (left edge of the
  match); when a hit is a multi-character exact match, the badge sits on the
  first character and the match background covers the whole range.
- Decoration counts report what was actually applied: `match` = all hit
  ranges, `label` = number of exact/fuzzy badges, `charHint` = number of
  char-mode badges (exactly one of `label`/`charHint` is non-zero), `prompt` = 1.
- While a flash is open, set `editor.options.cursorStyle` to
  `vscode.TextEditorCursorStyle.Block`; in nav mode also Block. Remember the
  previous value per editor and restore it when the layer ends, when switching
  editors, or on deactivate. (Reading it back is fine:
  `editor.options.cursorStyle`.)

## Debug state

`lazyvimFlash._debugState` returns a `DebugState` (see `src/shared.ts`) built
from the live session for `vscode.window.activeTextEditor`:

- `phase`, `navMode`, `searchMode`, `query`, `charTarget`,
- `hits` = labeled hits (label, line, start, end, text),
- `decorations` = applied range counts,
- `statusText` = exact current status bar text (without codicon rendering),
- `cursorStyle` = numeric `TextEditorCursorStyle` currently applied
  (`editor.options.cursorStyle`),
- `trackedCursor` / `trackedAnchor` = the authoritative nav-layer positions
  (line/character) or `null`; used by the integration suite to wait for the
  host to reflect a selection write (the host can apply late under load).

When no editor is active, return phase `off`, empty hits, zero counts.

## Correctness details

- `editor.selections` may have multiple entries; flash jumping uses the
  primary selection's anchor if extending and sets `editor.selection` (which
  collapses to one selection) — except multi-cursor add, which appends.
- Never leave stale decorations: every exit path clears them, including
  editor switch and document change.
- Restore the cursor style on every exit path.
- Guard against re-entrancy: `onDidChangeTextEditorSelection` fires for our
  own jumps; do not re-run the search after ending the session, and use a
  `applying` flag while writing selections.
- Values from settings are read per activation/each use (no stale caching
  needed, but do not crash on an empty `labelCharset` — fall back to the
  package.json default).
- No Node APIs (`fs`, `path`, `process`, `Buffer`, …) anywhere under `src/`.

## Acceptance (run in this worktree)

```
npm run typecheck && npm run build
node -e "const fs=require('fs');const s=fs.readFileSync('dist/extension.js','utf8');if(!s.includes('lazyvimFlash._debugState'))throw new Error('missing debug command');if(!s.includes('default:type'))throw new Error('missing pass-through');console.log('bundle ok', s.length)"
```

Both must pass. You cannot run the integration suite here (owned by another
work item; it needs the combined tree) — but re-read this spec and make sure
every contract is implemented. Report deviations explicitly.
