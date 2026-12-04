# SPEC-extension — controller, commands, status (v2, 0.2.0)

## Commands (exactly these contributions)

| Command | Purpose |
| --- | --- |
| `lazyvimFlash.flash` | Start flash on the active editor |
| `lazyvimFlash.swapSelectionEnds` | Swap primary selection anchor/active |
| `lazyvimFlash.escape` | Cancel flash |
| `lazyvimFlash.backspace` | Remove the last query UTF-16 unit, no-op when empty |
| `lazyvimFlash.acceptNearest` | Jump to the nearest hit, no-op when none |
| `lazyvimFlash._debugState` | Return `DebugState` for tests |

The extension also overrides VS Code's `type` command: while flash is off it
forwards to `default:type`; while flash is on, single printable characters
match labels first, otherwise printable text appends to the query. No
document edit happens while flash is on.

## Keybindings

| Key | Command | When |
| --- | --- | --- |
| `alt+s` | `lazyvimFlash.flash` | `editorTextFocus` |
| `alt+o` | `lazyvimFlash.swapSelectionEnds` | `editorTextFocus && editorHasSelection` |
| `escape` | `lazyvimFlash.escape` | `lazyvimFlash.flashActive` |
| `backspace` | `lazyvimFlash.backspace` | `lazyvimFlash.flashActive` |
| `enter` | `lazyvimFlash.acceptNearest` | `lazyvimFlash.flashActive` |

## Settings

- `lazyvimFlash.labelCharset` (string, default
  `asdfghjklqwertyuiopzxcvbnm`).
- `lazyvimFlash.smartCase` (boolean, default `true`).
- `lazyvimFlash.showStatusBar` (boolean, default `true`).

No other contributed settings.

## Session

`FlashSession` is pinned to the editor captured at entry and stores `query`,
`anchor` (null for an empty selection), `entryCursor`, `allHits`, `hits`.
`computeFlashHits` reads only the captured editor.

- Active editor change away → cancel; same editor → keep.
- Text document change → cancel.
- Configuration change while flashing → recompute; otherwise refresh status
  visibility.
- Cursor style is never modified.

## Jump semantics

- New selection is `Selection(anchor, hitStart)` when an anchor was captured,
  else `Selection(hitStart, hitStart)`.
- Decorations are cleared, phase returns to `off`, status returns to
  `$(zap) FLASH`, and the hit is revealed.
- `Esc` never writes the selection; the pre-flash native selection remains.

## Decorations (`src/decorations.ts`)

Three types: match background, single label badge (`before`) and one prompt
(`after`) at the active line. Counts are `{ match, label, prompt }`; there is
no char-hint type and no second badge path.

## Status (`src/status.ts`)

- Idle: `$(zap) FLASH`, command `lazyvimFlash.flash`, tooltip mentions `Alt+S`.
- Flash: `$(zap) s: ${query || '…'} · ${hits.length}`.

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
