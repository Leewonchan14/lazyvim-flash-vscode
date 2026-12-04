# ROUND 1 — fix fuzzy input ambiguity + align tests (fixer work item)

Repo: this directory (main worktree). Read `SPEC.md`, `SPEC-extension.md`
(fuzzy disambiguation section), `SPEC-tests.md` first. You are the only writer;
do not run git. Only edit:

- `src/extension.ts` (and, if needed, files under `src/` that implement flash
  input — but not `src/core/**` or `src/shared.ts`)
- `tests/integration/suite/**`

All commands run from the repo root. `npm install` is already done; the VS Code
test download is already cached (`.vscode-test`).

Current state: `npm run test:integration` gives 14 passed / 15 failed. Root
causes diagnosed by Hermes:

1. **Product bug — fuzzy query typing is ambiguous.** In
   `handleFlashText`, a typed single character that matches an assigned label
   always jumps. In fuzzy mode the label character can legally be the next
   character of the query (e.g. `f` then `l` to type `fl`), so users cannot
   type fuzzy queries character-by-character.
   Fix per SPEC-extension.md "Fuzzy label/query disambiguation":
   for **fuzzy** mode only, when a single printable char is typed AND it
   matches an assigned label, first compute the hits for `query + char` on the
   same visible lines with the same smart case (`collectVisibleLines` +
   `findFuzzyMatches`); if the candidate has ≥ 1 hit, append the character to
   the query and recompute (no jump). Only when the candidate has 0 hits treat
   the character as a label press (jump, or add-cursor for an uppercase
   letter). Exact and char modes keep their current behavior.
2. **Test bug — `star` test never enters nav mode.** It presses `*` while the
   layer is off, so the built-in `type` inserts `*`, dirties the document, and
   every later test fails in `freshFixture()`. Add `await enterNav(editor)`
   before pressing `*` (the test already puts the cursor inside the standalone
   quoted `flash` on line 1, which is correct).
3. **Test expectations wrong:**
   - char flash `x` hits are **4** (fixture line 0 `fixture` + line index 7
     `extra`, `box`, `index`), not 3. `char flash f` and `t` already expect 4.
   - `;` repeat searches **forward from the jumped cursor**, so the first `x`
     (at the cursor) is excluded and the repeated flash has **3** hits, not 4.
   - fuzzy `flsh` has **8** hits: six `flash` windows (score 5) then two
     cross-word windows (score 14: `fixture: flash`, `function flash`), so
     `hits[0]` is still `(0,3)-(0,8)`. Change the expectation to 8 and keep the
     `(0,3)/(0,8)/flash` assertions.
4. **Test isolation:** `freshFixture()` must leave a pristine document even when
   an earlier test failed after an unintended edit. After `openFixture()`, if
   `editor.document.isDirty`, execute `workbench.action.files.revert` and wait
   a tick before `ensureOff()`; assert the document is clean afterwards.
5. **Strengthen the exact test to type character-by-character** (this is the
   core flash UX): in the `exact query labels every hit, nearest first` test,
   type `flash` as five separate `press(...)` calls instead of one
   `typeText(editor, 'flash')`. It must still end with query `flash` and 6
   hits (continuation-rule labels must never steal `l`, `a`, `s`, `h`).
   In the fuzzy test, likewise type `flsh` as four separate presses (this
   exercises fix 1).

Acceptance (must all pass, report real output):

```
npm run typecheck
npm run build
node --test tests/unit/
npm run test:integration     # full suite, all tests pass, report.json written
```

Do not edit `package.json`, `src/shared.ts`, `src/core/**`, fixture
`tests/fixtures/sample.ts`, or specs. Do not rebase/reset/amend anything. If a
test reveals a further mismatch, fix the smallest side that the spec supports
and say so in your report. Report: files changed, commands + results, remaining
failures if any.
