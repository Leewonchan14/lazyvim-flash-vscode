# SPEC-extension — controller, commands, status (v3, 0.3.0)

## Commands (exactly these contributions)

| Command | Purpose |
| --- | --- |
| `lazyvimFlash.flash` | Start flash on the resolved text editor |
| `lazyvimFlash.swapSelectionEnds` | Swap primary selection anchor/active |
| `lazyvimFlash.escape` | Cancel flash (added cursors stay) |
| `lazyvimFlash.backspace` | Remove the last query UTF-16 unit, no-op when empty |
| `lazyvimFlash.acceptNearest` | Jump to the nearest hit, no-op when none |
| `lazyvimFlash._debugState` | Return `DebugState` for tests |

The extension also overrides VS Code's `type` command: while flash is off it
forwards to `default:type`; while flash is on, single printable characters
match labels first (lowercase = jump, uppercase = add cursor), otherwise
printable text appends to the query. No document edit happens while flash is
on.

## Keybindings

| Key | Command | When |
| --- | --- | --- |
| `alt+f` | `lazyvimFlash.flash` | `editorTextFocus \|\| editorFocus \|\| webviewFocus` |
| `alt+o` | `lazyvimFlash.swapSelectionEnds` | `editorTextFocus && editorHasSelection` |
| `escape` | `lazyvimFlash.escape` | `lazyvimFlash.flashActive` |
| `backspace` | `lazyvimFlash.backspace` | `lazyvimFlash.flashActive` |
| `enter` | `lazyvimFlash.acceptNearest` | `lazyvimFlash.flashActive` |

## Settings

- `lazyvimFlash.labelCharset` (string, default
  `asdfghjklqwertyuiopzxcvbnm`, lowercase labels only).
- `lazyvimFlash.smartCase` (boolean, default `true`).
- `lazyvimFlash.showStatusBar` (boolean, default `true`).

No other contributed settings.

## Surface tracking

- `lastFocusedEditor` initialises from `window.activeTextEditor`, updates on
  `onDidChangeActiveTextEditor` (non-null) and
  `onDidChangeTextEditorSelection` (`event.textEditor`), and is dropped when
  it leaves `window.visibleTextEditors`.
- `resolveFlashEditor()` delegates to `resolveSurfaceEditor` in
  `src/surfaces.ts` with `window.activeTextEditor`, `lastFocusedEditor`,
  `window.visibleTextEditors` and
  `window.tabGroups.activeTabGroup.activeTab?.input`.
- A `null` result shows the 2-second status-bar message and does not enter
  flash.

## Session

`FlashSession` is pinned to the resolved editor and stores `query`, `anchor`
(null for an empty selection), `entryCursor`, `allHits`, `hits`.
`computeFlashHits` reads only the captured editor.

- Active editor change away → cancel; same editor → keep.
- Edit to a document that has labels → cancel. Edits to other documents and
  dirty-state events keep flash.
- Configuration change while flashing → recompute; otherwise refresh status
  visibility.
- Cursor style is never modified.

## Input / jump / multi-cursor

- One character equal to a label → jump (existing).
- One uppercase character whose lowercase equals a label and which is not
  itself a label (`label !== text && label.toUpperCase() === text`) → add a
  selection at that hit, keep flash open, do not touch the query or labels.
  Duplicate selections are ignored.
- Otherwise printable text appends to the query; `Backspace` removes a unit;
  `Enter` jumps to `hits[0]`.
- `Esc` cancels flash; selections added by Shift+label remain.

## Jump semantics

- New selection is `Selection(anchor, hitStart)` when an anchor was captured,
  else `Selection(hitStart, hitStart)`.
- Decorations are cleared, phase returns to `off`, status returns to
  `$(zap) FLASH`, and the hit is revealed.
- `Esc` never writes the selection; the pre-flash native selection and any
  added cursors remain.

## Decorations (`src/decorations.ts`)

Three types: match background, single label badge (`before`) and one prompt
(`after`) at the active line. Counts are `{ match, label, prompt }`; there is
no char-hint type and no second badge path.

## Status (`src/status.ts`)

- Idle: `$(zap) FLASH`, command `lazyvimFlash.flash`, tooltip mentions `Alt+F`.
- Flash: `${statusIcon(mode)} ${modeLabel(mode)} ${query || '…'} · ${hits.length}`
  (text `$(zap) FLASH “f” · 13`, symbol `$(symbol-class) SYM “foo” · 3`).
  Query is quoted with `“…”`; empty query is `…`. The status item uses
  `statusBarItem.warningBackground` while flashing; the prompt uses
  `lazyvimFlash.statusBackground`/`statusForeground`.
- No editor: transient `flash: 이 화면에서는 텍스트 편집기를 찾을 수 없습니다`
  (2 s).

## Debug contract (`src/shared.ts`)

```ts
interface DebugState {
  phase: 'off' | 'flash';
  searchMode: 'exact' | null;
  query: string;
  hits: Array<{ label; line; start; end; text }>;
  decorations: { match: number; label: number; prompt: number };
  statusText: string;
}
```

No `navMode`, `charTarget`, `cursorStyle` or tracked cursor fields exist.
