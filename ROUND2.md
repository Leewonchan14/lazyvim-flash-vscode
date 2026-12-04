# ROUND 2 — ordered nav input under rapid key bursts

Repo: this directory (main worktree, clean apart from spec edits). Read
`SPEC.md`, `SPEC-extension.md` ("Nav key map"/motions), and the current
`src/extension.ts` first. You are the only writer; do not run git. Only edit:

- `src/extension.ts`, and (if needed) `src/flash.ts` / `src/motions.ts`
- `tests/integration/suite/**`

Do NOT touch `package.json`, `src/shared.ts`, `src/core/**`, `src/nav.ts`, the
fixture, or specs.

## Problem (measured, not speculative)

`npm run test:integration` is flaky (~50%): `feature > o swaps visual selection
ends` and `feature > V selects whole lines and extends with j` fail when two
navigation keys are pressed 30 ms apart. A probe inside the real extension host
showed that after each `type` command the extension host's cached
`editor.selection` lags behind writes made by the previous command:

```
10 × 'l' at 30 ms  → read sequence 1,2,3,2,3,4,5,4,5,5  (final column 5, expected 10)
10 × 'l' at 80 ms  → 1,2,3,4,5,6,7,8,9,10 (correct)
Direct editor.selection writes read back immediately.
```

So motions computed with `editor.selection.active` lose keystrokes in bursts
(key repeat!). This is a real product bug, not only a test artifact.

## Required extension change — authoritative nav cursor/anchor

Keep the extension's own last-known nav positions and use them for motion math
instead of re-reading the editor right after a write:

- Add `navCursor: vscode.Position | null` and `navAnchor: vscode.Position | null`
  (plus a `lastNavWriteAt` timestamp, `Date.now()`).
- `applyMotion`, `toggleVisual`, `toggleVisualLine`, `swapSelectionEnds`,
  `startFlash`/`startCharFlash` entry cursor, and flash jumps must compute from
  `navCursor ?? editor.selection.active` and
  `navAnchor ?? editor.selection.anchor`.
- After every selection write made by the extension in the nav layer, update
  `navCursor`/`navAnchor` synchronously and set `lastNavWriteAt = Date.now()`.
- `onDidChangeTextEditorSelection`: for nav-layer phases, if the event matches
  the tracked positions, keep them; otherwise adopt the event's selection
  (cursor = active; anchor = empty ? null : anchor) only when
  `Date.now() - lastNavWriteAt > 120` OR no tracked nav position exists. This
  lets mouse clicks / arrow keys re-sync, while stale events from a burst do
  not clobber the tracked cursor. External events that match the tracked values
  never clear them.
- Clear the tracked positions in `endAll` (leaving the nav layer), on
  `onDidChangeActiveTextEditor`, on document change (existing flash cancel), and
  when a flash jump/cancel ends the nav layer.
- While `phase === 'flash'`, `computeFlashHits` must use the tracked cursor for
  distance ordering (pass it in as an argument rather than reading
  `editor.selection.active` inside `flash.ts`, or expose a getter).
- Do not make the extension edit the document. Do not swallow `default:type`
  pass-through.

## Required test change — wait for the host to settle

The test host's `editor.selection` view can also lag, so assertions must poll
rather than read once:

- Add `settleSelection(editor, timeoutMs = 800)` in
  `tests/integration/suite/helpers.ts`: poll every 15 ms until the same
  `(selections.length, anchor/active per selection)` signature is observed on
  two consecutive polls; resolve when stable (or after timeout).
- Call it after every simulated key/command that may move the selection:
  `press`, `typeText`, `escape`, `enter`, `backspace`, `toggleNav` (fetch
  `vscode.window.activeTextEditor` inside; tolerate no editor). Keep the existing
  `tick()` for other waits.
- Add a regression test in `feature.test.ts`:
  **"rapid repeated motions keep every keystroke"** — nav mode, cursor (0,0),
  then call `vscode.commands.executeCommand('type', {text:'l'})` 10 times with
  only `await tick(10)` between them (no settle), then settle and assert
  `editor.selection.active.character === 10`; repeat with `h` 10 times back to
  0. This must pass repeatedly.

Do not change the existing 29 tests' expectations; they must all still pass.

## Acceptance (report real output; run the integration suite 5 times)

```
npm run typecheck
npm run build
node --test tests/unit/
for i in 1 2 3 4 5; do npm run test:integration; done   # all 30 tests pass every run
```

If a run fails on a flaky assertion, do not loosen the assertion — fix the
ordering/settling. Report files changed, the five run summaries, and any
remaining flake with evidence.
