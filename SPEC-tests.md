# SPEC — tests (integration + UI evidence)

Owned files (only these may change):

- `tests/integration/**`
- `tests/ui/**`
- new files under `tests/fixtures/` (fixture `sample.ts` itself is frozen)

Read `SPEC.md`, `src/shared.ts`, and `SPEC-extension.md` (behavior contract)
first. You may NOT edit `src/**`, `package.json`, `tsconfig.json`,
`esbuild.mjs`. Scripts already exist in `package.json`:

```
npm run test:integration   # node tests/integration/run.mjs
npm run test:ui            # node tests/ui/run.mjs
```

The extension implementation is landing in parallel; this worktree only has a
stub `src/extension.ts` + throwing core stubs. Therefore:

- **Your acceptance is the smoke path**: `SMOKE_ONLY=1 npm run test:integration`
  must pass here, and `UI_SMOKE=1 npm run test:ui` must pass here.
- The full feature suite (below) must be written now, run without
  `SMOKE_ONLY`, and is expected to FAIL in this worktree (stub extension).
  That is fine; Hermes runs it after merging. Report the failure list.

Use the dev deps already present: `@vscode/test-electron`, `playwright`,
`esbuild`. No mocha (write the tiny harness below). Node 26 runs `.ts` files
directly (type stripping) — avoid TS enums/namespaces/parameter properties in
test sources.

## 1. Integration suite (real VS Code extension host)

`tests/integration/run.mjs`:

1. If `process.env.DISPLAY` is unset, re-exec itself under
   `xvfb-run -a -s "-screen 0 1600x900x24"` (spawn, forward exit code).
2. `esbuild`-bundle `tests/integration/suite/index.ts` → `dist-test/integration.cjs`
   (platform node, format cjs, external `vscode`, bundle everything else).
3. Use `@vscode/test-electron`'s `runTests({extensionDevelopmentPath:
   <repo root>, extensionTestsPath: <dist-test/integration.cjs>,
   launchArgs: [<repo root>], version: 'stable'})`.
4. Write `tests/integration/artifacts/report.json` (per-test name/status/
   message) and print a summary. Exit 0 only when every executed test passed.
5. `SMOKE_ONLY=1` runs only tests carrying the `smoke` tag.

`tests/integration/suite/harness.ts`: minimal `describe`/`it`/`it.skip`
collector with `async` support and a `run(filter)` that catches failures,
prints `✔/✘ name`, and throws an error with the failure list at the end.
Assertions with `node:assert/strict`.

`tests/integration/suite/index.ts`: exports `run()` (VS Code calls it), imports
the test modules, runs them. Read `SMOKE_ONLY` from `process.env`.

`tests/integration/suite/helpers.ts`:

- `EXTENSION_ID = 'leewonchan14.lazyvim-flash-vscode'`;
- `openFixture()` → opens `<extensionPath>/tests/fixtures/sample.ts` with
  `showTextEditor`, sets selection to (0,0), waits a tick;
- `typeText(editor, text)` → `executeCommand('type', {text})` then `await tick()`;
- `debugState()` → `executeCommand('lazyvimFlash._debugState')`;
- `enterNav()/ensureOff(editor)` → toggle nav via
  `lazyvimFlash.toggleNavMode` while reading debug state (max 3 iterations);
- `press(editor, char)` = `typeText`; `escape()/enter()/backspace()` →
  the matching `lazyvimFlash.*` commands;
- `tick(ms = 30)`.

Tests:

### smoke.test.ts (tag `smoke`, all must pass with the stub too)

1. extension is installed: `vscode.extensions.getExtension(EXTENSION_ID)`
   exists; `await extension.activate()` resolves.
2. fixture opens with 10 lines and line 0 starts with `// flash fixture`.
3. default typing still works: open an untitled scratch document, execute
   `type` with `"x"` → document text gains `x` (proves pass-through /
   built-in behavior), dispose without saving.

### feature.test.ts (not smoke)

Every test starts with a fresh fixture editor + `ensureOff()`; navigation
tests assert `document.getText()` is unchanged and `document.isDirty === false`
at the end (undo the auto-exit test at the end of that test).

1. **activate + status**: toggle nav on → debug `phase === 'nav'`,
   `navMode === true`, `statusText` contains `NAV`.
2. **flash open**: nav on, type `s` → phase `flash`, query `''`, hits `[]`.
3. **exact hits**: type `flash` → hits.length `6`, all `text === 'flash'`;
   `hits[0]` at `(line 0, start 3)`; labels are `a,s,d,f,g,h`; decorations
   `match/label/charHint === 6`, `prompt === 1`; statusText contains
   `s: flash` and `· 6`.
4. **label jump**: after the above, press label of `hits[0]` (`a`) → editor
   selection empty at `(0,3)`, phase `nav`, document unchanged, decorations
   all 0, `statusText` contains `NAV`.
5. **Enter nearest**: flash `flash`, press Enter → cursor `(0,3)`, phase
   `nav`.
6. **Backspace**: flash `fla` → hits `7`; backspace → query `fl`; backspace
   again → `f`; query no longer contains `a`; Esc cancels (phase nav).
7. **smartcase**: flash `Flash` → hits `0`; flash `flash` → `6`.
8. **Korean**: flash `한글` → hits `3`, every hit text `한글`, statusText
   contains `한글`; jump to first label lands on line 6 at the computed
   offset.
9. **fuzzy**: flash fuzzy (`lazyvimFlash.flashFuzzy` command) then type
   `flsh` **one character at a time** (`f`,`l`,`s`,`h`) → query `flsh`, hits
   `8` (six `flash` windows score 5 first, then two cross-word windows score
   14: `fixture: flash` and `function flash`), `hits[0]` `(0,3)-(0,8)`
   `flash`; then a fresh fuzzy flash with `fxr` → a window whose text starts
   `fixtur`. Also fuzzy `FS` → 0 hits (smartcase).
10. **char flash f**: nav on, type `f` then `x` → charTarget `x`, hits `4`
    (one in `fixture`, three on the `// extra: box index` line: extra/box/
    index), `text === 'x'`; press first label → cursor line/char equal to the
    first `x` in `fixture`; phase `nav`.
11. **char flash t**: `t` then `x`, jump first label → character is one
    before that `x`.
12. **f char search is case-sensitive**: `f` then `F` → hits only uppercase
    `F`s (0 in the fixture) ⇒ phase stays flash with charTarget `F`, hits `[]`;
    Esc.
13. **`;` repeat**: do test 10, then press `;` → flash opens again with
    charTarget `x`; because `;` searches forward from the new cursor, hits are
    `3` (the first `x` is at the cursor and excluded); Esc.
14. **`*` word flash**: nav on, put cursor inside the standalone quoted
    `flash` on line 1, press `*` → phase flash, query `flash`, hits `6`; Esc.
15. **`o` swap (visual)**: nav on, `v` (phase visual), then `o` → primary
    selection anchor/active swapped (assert both positions); `Esc` → nav.
16. **V linewise**: cursor line 1 col 3; `V` → selection covers full line 1
    (`start.character === 0`, `end.character === lineLength`); `j` → end
    covers line 2 fully; `o` → anchor line 2, active line 1 (still full
    lines); `Esc` → nav then Esc → off.
17. **visual flash extends selection**: set selection anchor `(2,0)` active
    `(2,5)` (keep phase off), open flash via command, query `flash`, press the
    label of `state.hits[0]` (the nearest hit, computed at runtime from the
    live cursor `(2,5)` — do not assume `(0,3)`) → selection.anchor stays
    `(2,0)`, selection.active is `(hits[0].line, hits[0].start)`, phase
    `visual`.
18. **multi-cursor flash**: flash `flash`, type uppercase of `hits[1].label`
    → `selections.length === 2`, phase still `flash`, hits unchanged;
    Esc → phase nav, selections remain 2.
19. **motions w/b/e**: cursor `(0,0)` → `w` lands at start of `flash` (0,3);
    `e` (from 0,0 fresh) lands on the last character of `flash` (computed
    `indexOf('flash') + 4`); `b` from `(0,3)` lands `(0,0)`.
20. **gg/G/0/$/^**: `G` → last line; `gg` → `(0,0)`; on line 4
    (`  return target;`) `$` → line length, `0` → 0, `^` → 2.
21. **Esc layering**: nav → `v` (visual) → Esc → nav → Esc → off; context
    debug `navMode` false at the end.
22. **auto-exit typing**: nav on, type `z` → phase `off`, document now
    contains the inserted `z`; execute `undo`, assert original text, then
    `ensureOff`.
23. **one-shot flash**: from off, `lazyvimFlash.flash` command, `flash`,
    label jump → phase `off`, `navMode === false`.
24. **cursor style**: capture original `editor.options.cursorStyle`; nav on →
    becomes `TextEditorCursorStyle.Block`; toggle off → restored.
25. **selection swap command**: with a native selection `(1,2)-(3,4)`, run
    `lazyvimFlash.swapSelectionEnds` → anchor `(3,4)`, active `(1,2)`.
26. **no document edits**: run a short scripted navigation sequence
    (`s`,`flash`,`a`,`v`,`l`,`o`,`Esc`,`G`,`gg`) and assert `getText()` equals
    the initial text and `isDirty === false`.

Use runtime-computed offsets (`lineText.indexOf(...)`) for character
assertions — never hard-code a character offset you did not compute from the
fixture text in the test itself (line numbers and counts above are fixed).

## 2. UI evidence suite (`tests/ui/run.mjs`)

Goal: prove the extension renders in a real desktop VS Code and capture
screenshots for human review. Use `@vscode/test-electron`'s
`downloadAndUnzipVSCode()` to get the executable, then try in order:

1. **Preferred**: launch VS Code under xvfb with
   `--extensionDevelopmentPath=<repo> --user-data-dir=<tmp> --disable-gpu
   --no-sandbox --skip-welcome --remote-debugging-port=<port>`
   plus the fixture file path; connect with
   `chromium.connectOverCDP('http://127.0.0.1:<port>')`, find the page whose
   DOM has `.monaco-workbench`, click the editor, then drive keyboard events.
2. **Fallback**: same launch without CDP; drive via `xdotool` (keys + typing)
   and capture with `scrot`/`import` against the X display. Screenshots are
   the evidence; no DOM assertions.

Both paths must use a temp user-data-dir (never the user's profile), always
kill the VS Code process group and remove the temp dir in `finally`.

Scripted scenario (full mode): wait for window → screenshot `01-launch.png`
→ `Ctrl+Alt+N` → screenshot `02-nav.png` → press `s`, type `fla` slowly,
screenshot `03-flash-labels.png` (labels must be visible) → press `a`
→ screenshot `04-after-jump.png` → open flash again, simulate Korean IME via
CDP `Input.imeSetComposition` + `Input.insertText` for `한글` if available,
screenshot `05-korean.png` (skip silently if IME injection is unavailable) →
close.

Assertions (full mode): at least 4 screenshots exist and are non-blank
(pixel variance > 0), VS Code did not crash, and — when CDP is active — the
status bar contains `NAV` after the toggle and `fla` while flashing. Log
DOM label count (`span[class*="ced-"]`) but do not fail on it alone (VS Code
version differences).

`UI_SMOKE=1`: launch → wait for `.monaco-workbench` (or window title) →
screenshot `01-launch.png` → exit 0. This is the acceptance path in this
worktree.

Artifacts go to `tests/ui/artifacts/` (gitignored). Print the absolute
screenshot paths so Hermes can open them.

## 3. Acceptance for this work item

```
SMOKE_ONLY=1 npm run test:integration     # exit 0, report.json written
UI_SMOKE=1 npm run test:ui                # exit 0, 01-launch.png written
npm run test:integration                  # runs full suite; feature tests FAIL against the stub — report the list, do not "fix" src
```

Report: commands run, smoke results, full-suite failure count (expected), UI
screenshot paths, and any environment quirks (VS Code download, xvfb, CDP).
