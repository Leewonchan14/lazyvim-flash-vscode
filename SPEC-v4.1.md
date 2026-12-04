# LazyVim Flash VS Code — v0.4.1 SPEC (top6 + 5 extras + 500 E2E)

Status: implementation spec. Version target **0.4.1**. Do not change behavior outside this spec.
All offsets are UTF-16 code units. UI is Korean where the existing UI is Korean.

## 1. Keys and commands

| Key | Command | When | Behavior |
|---|---|---|---|
| `Alt+F` | `lazyvimFlash.flash` | editor focus | Text flash. If the selection is non-empty, **prefill the query with the selected text** (only when single-line and printable; otherwise empty). Existing selection anchor is preserved. |
| `Alt+S` | `lazyvimFlash.flashSelect` | editor focus | Selection mode: anchor = current active position when selection is empty, else existing anchor. Every jump selects anchor→target. |
| `Alt+T` | `lazyvimFlash.symbolFlash` | editor focus | Label document symbols (functions/classes/variables/methods, nested) across the whole document. Typing filters by symbol name; a label jumps. |
| `Alt+Shift+T` | `lazyvimFlash.scopeFlash` | editor focus | Label the enclosing selection ranges of the cursor (innermost first). A label selects that whole range. |
| `Alt+L` | `lazyvimFlash.lineHints` | editor focus | Label the first non-whitespace character of each visible line; label jumps there. |
| `Alt+W` | `lazyvimFlash.wordHints` | editor focus | Label every word start on visible lines; label jumps there. |
| `Alt+Backspace` | `lazyvimFlash.backToOrigin` | `lazyvimFlash.canReturn` | Restore the cursor/selection captured before the last jump. Repeat pops older entries (max 30). |
| `Ctrl+Enter` | `lazyvimFlash.selectAllHits` | `lazyvimFlash.flashActive` | Select every current text hit (matched range) as multiple selections, then exit flash. |
| existing | escape/backspace/enter | flash active | unchanged, but works for every mode (`symbol`/`scope`/`line`/`word` too). |

**Why `Alt+S`, not `Alt+Shift+F`:** `Shift+Alt+F` is VS Code's Format Document. Do not take it.

## 2. Settings (package.json)

- `lazyvimFlash.labelCharset` — unchanged.
- `lazyvimFlash.smartCase` — unchanged.
- `lazyvimFlash.showStatusBar` — unchanged.
- `lazyvimFlash.autoScroll` — boolean, default `true`. When a text query has no visible hit, search the whole primary document, reveal the nearest hit in the center, then label the now-visible hits. One auto-scroll per query value (do not repeatedly scroll on every keystroke).
- `lazyvimFlash.multiWindow` — boolean, default `true`. For a normal text editor tab, label hits from all visible text editors (distinct URIs) across splits. Diff (`vscode.diff`) and multi-diff (`vscode.changes`) surfaces stay single-editor. Jumping focuses the target editor. Labels are global (max 26 total).
- `lazyvimFlash.labelReuse` — boolean, default `true`. While a text query grows, keep a position's previous label if it is still a valid, unused label.
- `lazyvimFlash.labelPlacement` — enum `before` (default) | `after`. Badge before the match start, or after the match end.

## 3. Session model (required refactor)

`FlashSession` must support multiple surfaces and modes:

```ts
type FlashMode = 'text' | 'symbol' | 'scope' | 'line' | 'word';
interface FlashSurface { editor: vscode.TextEditor; hits: SearchHit[]; labeled: LabeledHit[]; }
interface FlashSession {
  mode: FlashMode;
  surfaces: FlashSurface[];      // primary first; text mode may have >1
  primary: vscode.TextEditor;
  query: string;
  anchor: vscode.Position | null;
  entryCursor: vscode.Position;
  previousLabels: Map<string, string>; // `${surface}:${line}:${start}` -> label
  autoScrolledQuery: string | null;
}
```

`SearchHit`/`LabeledHit` gain `surface?: number` (0 = primary). Debug state must expose aggregate `hits` (all surfaces, primary first, distance order per surface/global label order), each with `surface`. Existing tests that ignore `surface` must keep passing.

`_debugState` adds:
- `mode: FlashMode | null`
- `surfaces: Array<{ uri: string; hits: number; labels: number }>`
- `canReturn: boolean`
- `historyDepth: number`
- `labelPlacement: 'before'|'after'`
- `autoScroll: boolean`
- `multiWindow: boolean`
Keep `phase`, `searchMode` (`'exact'` for text, else mode name), `query`, `hits`, `decorations`, `statusText` with existing shapes.

## 4. Behavior details

### Text flash (Alt+F)
- Empty selection: query empty, no hits, prompt only.
- Non-empty single-line printable selection: query = selected text, recompute immediately. Anchor = selection.anchor.
- Multi-line selection: query empty (do not concatenate lines); anchor preserved.
- Typing: label → jump; Shift+label → add cursor (unchanged); printable → append query; backspace; enter nearest.
- Label stability: when recomputing for a longer query, reuse previous label for a position that still exists and whose label is still allowed/unique.
- Auto-scroll: query length > 0, zero visible hits in all surfaces, `autoScroll` true, and `autoScrolledQuery !== query` → search whole primary document; nearest hit by the existing distance formula; `revealRange(..., InCenter)`; mark query; wait for visible ranges to update; recompute. If still zero, render zero. Never move the document or selection.
- Multi-window: when `multiWindow` true and active tab input is **not** diff/multi-diff, surfaces = primary + other visible text editors with distinct URI. Search each surface's visible lines. Label assignment is global: sort all hits by distance from `entryCursor` using each hit's own line/column (same columns formula), take ≤ charset length, assign in charset order (with reuse). Jump focuses the hit's editor (showTextDocument with its viewColumn) then sets selection. Diff/multi-diff: exactly one surface (captured editor). No duplicate URI surfaces.
- Decorations: one match range + one label badge per hit per surface; prompt only primary. `decorations` counts are totals across surfaces. Clear every touched editor on exit/cancel/editor-change/document-change.

### Selection mode (Alt+S)
- Start like text flash; anchor = selection.isEmpty ? selection.active : selection.anchor.
- On label/Enter jump: selection anchor→target. Shift+label adds an **empty cursor** at the target (overlapping anchor→target ranges would collapse in VS Code).
- Escape restores nothing (leaves current selection), as today.

### Origin history (Alt+Backspace)
- Before every jump (all modes), push `{uri, viewColumn, selections: editor.selections.map(copy)}` for the primary editor. Do not push duplicates for the same jump.
- `Alt+Backspace` pops the newest live entry, finds a visible editor for its URI or opens it, sets its selections exactly, reveals the primary selection, and updates `canReturn`.
- Max 30; entries whose document is closed are skipped. Context key `lazyvimFlash.canReturn` updates after every push/pop/jump/cancel.
- Returning must not enter flash and must not edit text.

### Symbol flash (Alt+T)
- `vscode.executeDocumentSymbolProvider(document.uri)`; flatten `DocumentSymbol` recursively (children included). Each symbol becomes a hit on its `selectionRange` (name); jump target = selectionRange.start (selectionRange range used for match badge).
- All symbols in the document are candidates (not only visible). Assign labels by distance to cursor; max 26; labels render when visible. **Symbol labels are uppercase** so lowercase typing filters by case-insensitive substring on `symbol.name`; an uppercase label jumps. (Implementation decision: avoids every symbol name's first letter being swallowed by a lowercase label.)
- Shift+letter is the uppercase label itself and jumps; symbol mode has no multi-cursor (text mode keeps Shift+label multi-cursor).
- No symbols/provider: status message `flash: 심볼을 찾을 수 없습니다` (2s), stay off, no decorations.
- Label jump: focus symbol, cursor to name start, clear flash. Enter nearest.
- `searchMode: 'symbol'`, status `$(symbol-class) sym: <query> · <n>` (or `…` empty) — exact string is implementation-flexible, but debug tests assert `.includes`.

### Scope flash (Alt+Shift+T)
- `vscode.executeSelectionRangeProvider(document.uri, [cursor])`; flatten returned ranges (outer→inner), drop zero-length and duplicates. Each becomes a hit; label innermost first? **Label closest/innermost first** (smallest range first), then outward.
- Label jump selects the whole range (anchor=range.start, active=range.end), clears flash. Shift+label is not required for this mode (ignore).
- No ranges: status `flash: 스코프를 찾을 수 없습니다`, stay off.

### Line hints (Alt+L)
- Hits = first non-whitespace character of every visible line (skip empty/all-whitespace lines). Label max 26 nearest. Typing a label jumps to that position; other printable chars are ignored (do not edit). Enter nearest; Esc cancels; Backspace no-op.
- `searchMode: 'line'`.

### Word hints (Alt+W)
- Hits = every word start on visible lines; a word start is a Unicode letter/number/underscore whose previous character is not a word character. Label max 26 nearest. Typing a label jumps; other printable chars ignored; Enter nearest; Esc cancels; Backspace no-op.
- `searchMode: 'word'`.

### Select all hits (Ctrl+Enter)
- Only in text flash with query length > 0 and at least one hit in the primary surface.
- Set `primary.selections` to every unique hit range (`start..end`) in the primary surface (include all hits, not only labeled), clear flash/decorations, leave the selections. No text edit.

## 5. File ownership (parallel tasks — do not edit outside your list)

- **core** (worktree `v41-core`): `src/extension.ts`, `src/flash.ts`, `src/config.ts`, `src/shared.ts`, `src/decorations.ts`, `src/status.ts`, `package.json`, `README.md`, `CHANGELOG.md`, plus **new** `src/core/autoScroll.ts` if needed. Core may leave hooks/stubs for `core/labels.ts` and `src/core/symbols.ts`, but must not edit those two files.
- **labels** (worktree `v41-labels`): `src/core/labels.ts` (stability + placement metadata), **new** `src/core/hints.ts` (line/word start hits), and **new** `tests/unit/hints.test.ts` + updates to `tests/unit/labels.test.ts`. No extension/package edits.
- **symbols** (worktree `v41-symbols`): **new** `src/core/symbols.ts` (flatten DocumentSymbol/SelectionRange into `SearchHit`-like records, pure structural types), **new** `tests/unit/symbols.test.ts`. No extension/package edits.
- **e2e** (worktree `v41-e2e`): **new** `tests/integration/suite/matrix.test.ts`, edit `tests/integration/suite/index.ts` to import it, **new** helpers only if needed in `tests/integration/suite/matrixHelpers.ts`. No `src/`, no package.json.
- **integration** (main worktree, after merges): wire modules, commands, keybindings, settings; run all gates.

## 6. Acceptance gates

- `npm run typecheck` clean.
- `npm run build` succeeds.
- `node --test tests/unit/` all pass (existing 32 + new).
- `npm run test:integration`: **≥500 E2E cases**, 0 failed, 0 skipped; report at `tests/integration/artifacts/report.json` shows total ≥500. Run the full suite **3 times consecutively** and report each summary.
- `npm run test:ui` passes and screenshots show text flash, symbol labels (`Alt+T`), line hints (`Alt+L`), word hints (`Alt+W`), selection mode (`Alt+S`), and origin return.
- Package `dist/lazyvim-flash-vscode-0.4.1.vsix`; install into a temporary extensions dir.
- Do not run `git`, do not rebase/reset/amend. Do not modify tests to weaken assertions or special-case test literals in `src/`.

## 7. E2E matrix requirements

`matrix.test.ts` must register **≥500 individual `it()` cases** (tags `['matrix']`), each with a real assertion against the extension-host UI:
- ≥120 text query/jump cases across docs, query shapes (lower/upper/mixed/digits/punctuation/Korean/emoji), occurrence counts 0/1/2/3/6/10/26/30, cursor at start/middle/end/other line, forward/backward selections.
- ≥60 selection-prefill / selection-mode / origin-return cases.
- ≥60 line-hint / word-hint cases (empty lines, tabs, Unicode, multiple words).
- ≥60 symbol / scope cases on the TypeScript fixture (nested symbols, no-symbol scratch).
- ≥60 auto-scroll / multi-window / label placement / label reuse cases (long documents, two visible editors).
- ≥80 select-all / backspace / escape / Shift+label / Enter / decoration-cleanup cases.
- ≥60 Korean/Unicode cases.
Each case must create its own document content (or use the fixture), execute real commands/typing through `vscode.commands`/`type`, assert debug state and final selections, and clean up (escape + close). Names must be unique and include an index. A generated table is expected; do not copy the same assertion 500 times without varying inputs.
