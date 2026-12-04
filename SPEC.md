# LazyVim Flash for VS Code — SPEC

## Goal

A VS Code extension that ports the essential keyboard-navigation feel of the
owner's Chrome extension (`~/projects/browser-flash-vim`, read-only reference:
`src/flash.js`, `src/content.js`) without emulating all of Vim:

1. **`o` — swap selection ends** (Vim visual-mode `o`; the cursor jumps to the
   other end of the current selection).
2. **Flash mode** — `s` starts a hint-label jump over the text currently
   visible in the editor; typing narrows the match set, a single label
   character jumps there; `Esc` cancels; `Enter` jumps to the nearest match.
3. **Fuzzy flash** (`S`) — a subsequence ("fuzzy") query gets labels too,
   ranked by window tightness and distance.
4. **E2E tested** — real VS Code extension host integration suite + a real
   desktop UI screenshot pass.
5. Extra, in the same spirit: `f/F/t/T` char flash (with `;`/`,` repeat),
   `*` flash word under cursor, multi-cursor flash (`Shift`+label),
   `v`/`V` selection modes, `hgjk`… minimal motions, status bar indicator.

Non-goals (explicitly trimmed): insert mode, operators (`d/c/y/p`), counts,
registers/marks/macros, block visual, treesitter/`S`, text editing of any kind.
The extension must never modify the document during navigation.

## Reference behavior to preserve

From the Chrome extension (`flash.js`):

- label charset `asdfghjklqwertyuiopzxcvbnm`, nearest match gets the earliest
  character;
- exact search folds only Latin letters (smart case: uppercase Latin in the
  query ⇒ case-sensitive; Korean/other scripts are never folded);
- **continuation rule**: a character that can extend the current query
  (the character right after a match) must not be assigned as a label unless
  every label character is excluded (then fall back to the full charset);
- labels are limited to the visible viewport;
- `f`-style char search is case-sensitive and directional.

## Fixed contracts (do not change)

- `src/shared.ts` — all shared types. Frozen.
- `package.json` — command ids, keybindings, settings, activation. Frozen.
  (All work items: do NOT edit it.)
- `tests/fixtures/sample.ts` — fixture content used by numeric tests. Frozen.
- Debug command `lazyvimFlash._debugState` returns `DebugState`
  (see `src/shared.ts`); used by E2E to assert real runtime state.
- `src/extension.ts` must keep exporting `activate(context)` and
  `deactivate()`; it is bundled to `dist/extension.js` by `npm run build`.

## Work item ownership (parallel omp worktrees)

| Item | Owned files | Spec |
| --- | --- | --- |
| core | `src/core/search.ts`, `src/core/fuzzy.ts`, `src/core/labels.ts`, `tests/unit/**` | SPEC-core.md |
| extension | `src/extension.ts`, new files under `src/` except `src/core/**` and `src/shared.ts` | SPEC-extension.md |
| tests | `tests/integration/**`, `tests/ui/**`, extra files under `tests/fixtures/` | SPEC-tests.md |

Rules for every item:

- Implement only your owned files. If a frozen contract blocks you, stop and
  report the exact problem; do not improvise changes to shared files.
- Do not run any `git` command (no commit/add/checkout). Hermes commits.
- No new runtime dependencies. TypeScript strict; no Node APIs anywhere under
  `src/` (the extension ships a browser-compatible bundle).
- Code comments in English; user-visible strings may be Korean.
- Verify with your spec's acceptance commands before reporting.
- Report: what you changed, files, commands run with real results, and any
  deliberate deviation (with reason).

## Final acceptance (Hermes runs after merging)

1. `npm run typecheck` — 0 errors.
2. `npm run build` — `dist/extension.js` exists.
3. `npm run test:unit` — all unit tests pass.
4. `npm run test:integration` — all feature tests pass in a real VS Code
   desktop extension host (arm64, xvfb).
5. `npm run test:ui` — desktop UI screenshots produced; label badges visible
   in screenshots reviewed by Hermes.
6. `npx @vscode/vsce package --no-dependencies` produces a `.vsix`.
