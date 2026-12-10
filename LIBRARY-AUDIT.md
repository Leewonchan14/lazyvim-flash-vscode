# Library Audit — LazyVim Flash for VS Code

Survey only. No source, test, or `package.json` edits; no Git operations. New file: this audit.

Repository at `d313b3b` (`v0.4.1`). Production tree: 69,304 bytes of TypeScript across 11 modules. Built `dist/extension.js`: 49,687 bytes (unminified), with **zero runtime dependencies**. `package.json` declares `"browser": "./dist/extension.js"` and `esbuild.mjs` uses `platform: 'browser'`, so production code is web-extension shaped; any runtime dependency would have to be browser-safe.

Evidence method:

- `npm view <pkg> version license dist.unpackedSize dependencies time.modified --json`
- weekly downloads from `https://api.npmjs.org/downloads/point/last-week/<pkg>`
- measured bundle cost with the repo's `esbuild@0.25.0` (`--bundle --platform=node --minify`)
- for the one replacement candidate, decoded all 10 committed PNG artifacts with both the current decoder and the candidate and compared dimensions, channels, and luminance variance.

Legend: **REPLACE** = npm package is justified; **KEEP-BUILTIN** = Node/VS Code/Playwright platform API already does the job; **KEEP-CUSTOM** = domain contract or too small/too specific for a dependency.

## 1. Production — `src/**`

### Module summary

| Module | LOC | Role | Verdict |
|---|---:|---|---|
| `src/shared.ts` | 112 | Shared types and UTF-16 offset contract | KEEP-CUSTOM |
| `src/config.ts` | 58 | VS Code settings read/normalize | KEEP-BUILTIN |
| `src/core/hints.ts` | 50 | Line/word-start hit extraction | KEEP-CUSTOM |
| `src/core/labels.ts` | 125 | flash.nvim distance/label assignment | KEEP-CUSTOM |
| `src/core/search.ts` | 115 | Exact search, Latin smart case, continuation chars | KEEP-CUSTOM |
| `src/core/symbols.ts` | 95 | Document-symbol/scope flattening | KEEP-CUSTOM |
| `src/decorations.ts` | 139 | Decoration types and rendering | KEEP-BUILTIN |
| `src/flash.ts` | 176 | Visible-line collection and multi-surface search | KEEP-CUSTOM |
| `src/status.ts` | 86 | Status bar and prompt formatting | KEEP-BUILTIN |
| `src/surfaces.ts` | 128 | Tab/editor surface resolution | KEEP-CUSTOM |
| `src/extension.ts` | 1058 | Commands, controller, origin history, wiring | KEEP-CUSTOM |

### `src/shared.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `TextLine`, `SearchHit`, `LabeledHit`, `CursorPosition` | KEEP-CUSTOM | Domain data contract shared by the pure core and the VS Code layer; no library type fits. |
| `ExactOptions`, `LabelOptions` | KEEP-CUSTOM | Encode smart-case and label-stability semantics specific to this extension. |
| `Phase`, `FlashMode`, `SearchMode`, `LabelPlacement` | KEEP-CUSTOM | Public/debug vocabulary; `SearchMode` deliberately keeps the historical `exact` name. |
| `DebugState` | KEEP-CUSTOM | Test-facing contract asserted by 599 E2E cases; must stay stable. |

### `src/config.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `DEFAULT_LABEL_CHARSET` | KEEP-CUSTOM | Mirror of the `package.json` default; one literal. |
| `FlashConfig` | KEEP-CUSTOM | Typed view of seven extension settings; no runtime schema library needed. |
| `normalizeLabelCharset` | KEEP-CUSTOM | Ordered de-duplication plus whitespace removal in 13 lines; lodash/`uniq` would add nothing. |
| `normalizeLabelPlacement` | KEEP-BUILTIN | A three-way ternary over a VS Code string setting. |
| `readConfig` | KEEP-BUILTIN | Must use `vscode.workspace.getConfiguration`; replacing this replaces a VS Code API. |

### `src/core/hints.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `WORD_CHARACTER`, `WHITESPACE` | KEEP-BUILTIN | ECMAScript `\p{L}`, `\p{N}`, `\s` are built into the runtime; no Unicode regex package needed. |
| `lineStartHits` | KEEP-CUSTOM | First non-whitespace code point per line, including emoji surrogate handling; ~15 lines and a tested behavior. |
| `wordStartHits` | KEEP-CUSTOM | Underscore is a word character and Korean/emoji boundaries are explicitly tested; `Intl.Segmenter` uses UAX #29 boundaries and would change results. |

### `src/core/labels.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `labelChars` | KEEP-CUSTOM | Ordered de-duplication; a `Set` loop is smaller than any import. |
| `labelDistance` | KEEP-CUSTOM | flash.nvim linear distance `abs(line*columns + col - cursor)`; not display width, so `string-width` is wrong. |
| `labelKey` | KEEP-CUSTOM | Stable cross-surface key `surface:line:start`; no library concept. |
| `assignLabels` | KEEP-CUSTOM | Full domain algorithm: de-dupe, nearest-first sort, exclusion, cap, and `previousLabels` stability. No maintained package implements flash.nvim labels. |

### `src/core/search.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `LATIN` | KEEP-BUILTIN | Unicode script property escape built into ES2022. |
| `isCaseSensitiveQuery` | KEEP-CUSTOM | Smart case deliberately only counts uppercase Latin letters; generic case libraries do not encode that rule. |
| `foldLatin` | KEEP-CUSTOM | Lower-cases Latin only and refuses length-changing folds so UTF-16 offsets stay aligned; `toLowerCase()` on the whole line would break offsets. |
| `findExactMatches` | KEEP-CUSTOM | Per-line, non-overlapping, left-to-right UTF-16 offsets. `RegExp` would change case/offset semantics; `Intl.Collator` has no offsets. |
| `continuationChars` | KEEP-CUSTOM | flash.nvim continuation exclusion (both cases when insensitive, exact case when sensitive). |

### `src/core/symbols.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `flattenSymbols` | KEEP-CUSTOM | 12-line depth-first document-order walk; no library needed. |
| `symbolHits` | KEEP-CUSTOM | Maps `selectionRange` into the internal hit shape, including multi-line ends. |
| `scopeHits` | KEEP-CUSTOM | Zero-length/duplicate removal plus innermost-first ordering; project-specific comparator. |

### `src/decorations.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `DecorationCounts`, `ZERO_DECORATION_COUNTS` | KEEP-CUSTOM | Debug/test accounting contract. |
| `LABEL_STYLE`, `LABEL_AFTER_STYLE` | KEEP-CUSTOM | VS Code `DecorationRenderOptions`; a styling library would not help. |
| `DecorationManager` constructor | KEEP-BUILTIN | Creates `TextEditorDecorationType`s through the VS Code API. |
| `DecorationManager.apply` | KEEP-CUSTOM | One badge per labeled hit, before/after placement, prompt at end of line; this is the rendering contract. |
| `DecorationManager.clear`, `dispose` | KEEP-BUILTIN | Direct VS Code decoration/disposable calls. |

### `src/flash.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `FlashSurface`, `FlashSession` | KEEP-CUSTOM | Session state including previous labels, prefill, select mode, and auto-scroll marker. |
| `collectVisibleLines` | KEEP-CUSTOM | Deduplicates and sorts `visibleRanges`; document-specific logic. |
| `collectAllLines` | KEEP-BUILTIN | Loop over `document.lineCount`/`lineAt`; no abstraction needed. |
| `columnWidth` | KEEP-CUSTOM | Character-count width clamped to 80 for distance math; `string-width` measures display columns and would change label order. |
| `labelKey` | KEEP-CUSTOM | Duplicate of the key in `core/labels.ts`; consolidate locally, not via a dependency. |
| `computeTextSearch` | KEEP-CUSTOM | Multi-surface search, global label assignment, continuation exclusion, and per-surface mutation. |
| `computeHintLabels` | KEEP-CUSTOM | Applies the same distance/label rules to line/word hint hits. |

### `src/status.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `flashDisplayQuery`, `flashHitCount` | KEEP-CUSTOM | Exact status text inputs; `…` and the hit count are asserted by tests. |
| `statusIcon`, `queryLabel` | KEEP-CUSTOM | Codicon and mode-label mapping; no library knows this vocabulary. |
| `formatStatus` | KEEP-CUSTOM | Exact string contract (`s: … · 0`, `sym:`, `line:`); a formatter package would add indirection. |
| `formatFlashPrompt` | KEEP-CUSTOM | Exact inline prompt text with Unicode brackets. |
| `searchModeOf` | KEEP-CUSTOM | Compatibility mapping `text` → `exact`; domain rule. |
| `StatusBar` constructor, `update`, `dispose` | KEEP-BUILTIN | VS Code status-bar API; never replace. |

### `src/surfaces.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `SurfaceTabInput`, `SurfaceEditor` | KEEP-CUSTOM | Structural views that keep the module `vscode`-free and unit-testable. |
| `isUriLike` | KEEP-CUSTOM | Runtime shape guard for tab inputs; `vscode-uri` cannot validate arbitrary tab input and would add a dependency. |
| `sameUri` | KEEP-CUSTOM | Uses `toString()` identity, matching VS Code tab/editor behavior. |
| `findEditor` | KEEP-CUSTOM | Linear lookup over visible editors; no library improves it. |
| `resolveSurfaceEditor` | KEEP-CUSTOM | Documented five-step fallback contract for webviews, notebooks, diffs, multi-diffs, and custom editors. |
| `resolveFromTabInput` | KEEP-CUSTOM | Encodes `vscode.diff`/`vscode.changes` URI preference and refusal rules; highly specific. |

### `src/extension.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `isPrintableText` | KEEP-CUSTOM | Rejects control/format/line/paragraph characters; a one-regex policy. |
| `NO_EDITOR_MESSAGE`, `NO_SYMBOL_MESSAGE`, `NO_SCOPE_MESSAGE` | KEEP-CUSTOM | User-facing Korean messages; not an i18n framework task. |
| `MAX_ORIGIN_ENTRIES` | KEEP-CUSTOM | Product cap (30) asserted by tests. |
| `InternalHit`, `OriginEntry`, `RawSymbol` | KEEP-CUSTOM | Adapter/state shapes for symbols and origin history. |
| `copySelection` | KEEP-BUILTIN | Clones a VS Code `Selection` via its constructor. |
| `sameSelections` | KEEP-BUILTIN | `Selection.isEqual` loop; no deep-equal library. |
| `toNodeLike` | KEEP-CUSTOM | Normalizes `DocumentSymbol` vs workspace-symbol `location` shapes. |
| `toRangeLike` | KEEP-CUSTOM | Converts VS Code ranges to the pure core shape. |
| `flattenSelectionRanges` | KEEP-CUSTOM | Walks `SelectionRange.parent` chains from provider results. |
| `toInternalHit` | KEEP-CUSTOM | Adds scope end line/name metadata; domain adapter. |
| `Controller.handleType` | KEEP-CUSTOM | Intercepts VS Code's `type` command and falls back to `default:type`; core input path. |
| `Controller.startFlash`, `startSelectionFlash`, `startLineHints`, `startWordHints` | KEEP-CUSTOM | Thin command entry points that resolve the surface and begin a specific mode. |
| `Controller.startSymbolFlash` | KEEP-CUSTOM | Calls `vscode.executeDocumentSymbolProvider`, normalizes, and aborts with a message when empty. |
| `Controller.startScopeFlash` | KEEP-CUSTOM | Calls `vscode.executeSelectionRangeProvider`, flattens parents, and computes scope text. |
| `Controller.swapSelectionEnds` | KEEP-BUILTIN | Creates a reversed `vscode.Selection`; no library. |
| `Controller.escape` | KEEP-CUSTOM | Cancels without touching selections; state contract. |
| `Controller.backspace` | KEEP-CUSTOM | UTF-16 `slice` semantics and prefill reset; special empty-query behavior. |
| `Controller.acceptNearest` | KEEP-CUSTOM | Enter-to-nearest policy layered over the label model. |
| `Controller.backToOrigin` | KEEP-CUSTOM | LIFO history, exact `TextDocument` identity, split refocus, restore/reveal. |
| `Controller.selectAllHits` | KEEP-CUSTOM | Builds non-overlapping multi-selections from primary hits. |
| `Controller.debugState` | KEEP-CUSTOM | Test contract assembly across surfaces, decorations, config, and history. |
| `Controller.dispose` | KEEP-BUILTIN | VS Code disposal and context reset. |
| `Controller.beginSession` | KEEP-CUSTOM | Initializes the session state machine. |
| `Controller.startTextFlash` | KEEP-CUSTOM | Selection prefill, printable check, anchor/select-mode rules. |
| `Controller.startHints` | KEEP-CUSTOM | Mode entry shared by line/word hints. |
| `Controller.recompute` | KEEP-CUSTOM | Dispatches by mode, applies label reuse, renders, and auto-scrolls. |
| `Controller.recomputeText` | KEEP-CUSTOM | Multi-surface search plus previous-label persistence. |
| `Controller.recomputeSymbol` | KEEP-CUSTOM | Case-insensitive name filter and uppercase label charset. |
| `Controller.recomputeScope` | KEEP-CUSTOM | Innermost-first labels capped at 26. |
| `Controller.recomputeHint` | KEEP-CUSTOM | Visible-line hint extraction and labeling. |
| `Controller.buildTextSurfaces` | KEEP-CUSTOM | Multi-window policy excluding duplicate URIs and diff surfaces. |
| `Controller.isDiffSurface` | KEEP-CUSTOM | Detects diff/multi-diff tab inputs. |
| `Controller.maybeAutoScroll` | KEEP-CUSTOM | Whole-document nearest-hit scroll, once per query. |
| `Controller.waitForReveal` | KEEP-CUSTOM | Bounded polling until VS Code renders the revealed line; not a retry-library problem. |
| `Controller.render` | KEEP-CUSTOM | Applies decorations per surface and clears editors that left the session. |
| `Controller.handleFlashText` | KEEP-CUSTOM | Mode dispatch for typed input. |
| `Controller.handleTextInput` | KEEP-CUSTOM | Label jump, Shift+label cursor, printable-query append. |
| `Controller.handleSymbolInput` | KEEP-CUSTOM | Uppercase label jump or lowercase name filter. |
| `Controller.handleScopeInput`, `handleHintInput` | KEEP-CUSTOM | Single-character label handling; non-label input is ignored. |
| `Controller.findLabel`, `findShiftLabel` | KEEP-CUSTOM | Exact and Shift+label lookup across surfaces. |
| `Controller.nearestHit` | KEEP-CUSTOM | Nearest labeled hit by the flash.nvim distance metric. |
| `Controller.editorForHit` | KEEP-CUSTOM | Maps a hit's surface index back to its editor. |
| `Controller.selectionForHit` | KEEP-CUSTOM | Selection semantics for scope, select mode, anchors, and plain jumps. |
| `Controller.addCursorAt` | KEEP-CUSTOM | Adds a non-duplicate cursor/selection while flash stays open. |
| `Controller.jumpTo` | KEEP-CUSTOM | Origin push, teardown, editor focus, selection, reveal, and re-assertion. |
| `Controller.pushOrigin` | KEEP-CUSTOM | Deduplicated 30-entry history snapshots. |
| `Controller.reassertJumpSelection` | KEEP-CUSTOM | Time-bounded guard against the host overwriting the jump selection; not generic retry. |
| `Controller.cancelFlash`, `clearDecorations` | KEEP-CUSTOM | Session teardown plus decoration cleanup. |
| `Controller.syncUi` | KEEP-BUILTIN | Status item and `setContext` calls through VS Code APIs. |
| `Controller.activeTabInput`, `resolveFlashEditor` | KEEP-CUSTOM | Glue between VS Code state and the pure surface resolver. |
| `Controller.onActiveEditorChanged`, `onSelectionChanged`, `onDocumentChanged`, `onConfigurationChanged` | KEEP-BUILTIN | VS Code event wiring; handlers contain small domain decisions but no library gap. |
| `activate` | KEEP-CUSTOM | Registers 13 commands plus the `type` interceptor and controller lifetime. |
| `deactivate` | KEEP-CUSTOM | Controller/type-command cleanup. |

## 2. Test tooling — `tests/**` and `tests/ui/**`

### `tests/unit/**`

| Module / function | Verdict | Reason |
|---|---|---|
| `tests/unit/index.js` | KEEP-BUILTIN | Node 26 treats a directory path as a module; this 7-line aggregator works around that. |
| `tests/unit/package.json` | KEEP-BUILTIN | ESM scope marker; no dependency. |
| `tests/unit/exact.test.ts` | KEEP-BUILTIN | Uses built-in `node:test` and `node:assert/strict`; Vitest/Jest would add a toolchain for no gain. |
| `tests/unit/hints.test.ts` | KEEP-BUILTIN | Same built-in test runner; assertions are domain expectations. |
| `tests/unit/labels.test.ts` | KEEP-BUILTIN | Same built-in runner; covers stability, exclusions, caps, and surfaces. |
| `tests/unit/surfaces.test.ts` | KEEP-BUILTIN | Same built-in runner; structural editor stubs keep it `vscode`-free. |
| `tests/unit/symbols.test.ts` | KEEP-BUILTIN | Same built-in runner; covers flatten/order/Unicode. |
| Unit-test local helpers (`textLines`, `starts`, `line`, `hit`, `sorted`, `range`, `symbol`, `editor`) | KEEP-BUILTIN | Trivial fixture constructors/accessors local to each test file; no shared utility or package warranted. |
| `tests/fixtures/sample.ts` | KEEP-CUSTOM | Fixed 10-line fixture referenced by integration and UI tests; `flashJump` is fixture content, not code under test. |

### `tests/integration/run.mjs`

| Stage | Verdict | Reason |
|---|---|---|
| xvfb re-exec guard | KEEP-CUSTOM | Linux CI bootstrap; no npm wrapper improves process re-exec. |
| esbuild suite bundle | KEEP-BUILTIN | Already uses the maintained `esbuild` dependency. |
| VS Code download and extension-host run | KEEP-BUILTIN | Already uses official `@vscode/test-electron`; `@vscode/test-cli` does not remove the xvfb/custom-report needs. |
| `report.json` fallback synthesis | KEEP-CUSTOM | Guarantees a machine-readable failure report even when the host dies. |
| failure summary and exit code | KEEP-CUSTOM | Project-specific CI contract. |

### `tests/integration/suite/index.ts`

| Function | Verdict | Reason |
|---|---|---|
| `reportPath` | KEEP-CUSTOM | Chooses env override vs repo artifact path. |
| `describeError` | KEEP-CUSTOM | Stack-or-string formatting for the report. |
| `writeReport` | KEEP-CUSTOM | Fixed report schema consumed by CI; a reporter package would still need this mapping. |
| `run` | KEEP-CUSTOM | Extension-host entry point; handles `SMOKE_ONLY` and `TestFailuresError`. |

### `tests/integration/suite/harness.ts`

| Function / class | Verdict | Reason |
|---|---|---|
| `TestFailuresError` | KEEP-CUSTOM | Carries partial results to the custom report writer. |
| `fullName` | KEEP-CUSTOM | `suite > test` naming used in logs and report. |
| `addTest` | KEEP-CUSTOM | Collects suite stack, tags, skip flag. |
| `it` | KEEP-CUSTOM | Minimal collector with tag support; Mocha would not remove the custom report. |
| `itSmoke` | KEEP-CUSTOM | `smoke` tag convention. |
| `describe` | KEEP-CUSTOM | Synchronous suite stack; enough for this suite. |
| `testCount` | KEEP-CUSTOM | Counts selected tests before running. |
| `select` | KEEP-CUSTOM | Tag filter used by `SMOKE_ONLY`. |
| `formatError` | KEEP-CUSTOM | Stack formatting for result entries. |
| `run` | KEEP-CUSTOM | Sequential execution, per-test timing, skip handling, and `TestFailuresError`; replacing with Mocha adds 1.44 MB and 16 direct dependencies while keeping a custom reporter. |

### `tests/integration/suite/helpers.ts`

| Function / constant | Verdict | Reason |
|---|---|---|
| `EXTENSION_ID` | KEEP-CUSTOM | Must match `package.json` publisher/name. |
| `repoRoot`, `fixturePath` | KEEP-BUILTIN | `node:path`; no library. |
| `tick` | KEEP-BUILTIN | `node:timers/promises` delay. |
| `waitForActiveEditor` | KEEP-CUSTOM | Polls VS Code's active editor; test-specific timeout. |
| `settleSelection` | KEEP-CUSTOM | Detects the extension host's lagging cached selection view; a generic wait library cannot encode this. |
| `exec` | KEEP-BUILTIN | `vscode.commands.executeCommand` typed wrapper. |
| `waitForVisibleLine` | KEEP-CUSTOM | Polls `visibleRanges`; renderer-specific. |
| `waitForSelection` | KEEP-CUSTOM | Compares four selection coordinates with timeout. |
| `ensureActivated` | KEEP-BUILTIN | VS Code extension API (`getExtension`/`activate`). |
| `openFixture` | KEEP-CUSTOM | Opens fixture, waits for last line, resets cursor. |
| `openScratch` | KEEP-CUSTOM | Untitled document setup with visibility wait. |
| `typeText` | KEEP-CUSTOM | Drives the extension's `type` override and settles. |
| `press` | KEEP-CUSTOM | Single-character alias over `typeText`. |
| `escape`, `enter`, `backspace` | KEEP-CUSTOM | Command-specific settle sequences. |
| `debugState` | KEEP-BUILTIN | Calls `lazyvimFlash._debugState`. |
| `closeActiveEditor` | KEEP-BUILTIN | Built-in workbench command. |
| `ensureOff` | KEEP-CUSTOM | Bounded escape loop plus pristine check. |
| `freshFixture` | KEEP-CUSTOM | Reopens/reverts fixture and guarantees flash is off. |
| `lineText` | KEEP-BUILTIN | `document.lineAt`. |
| `setCursor` | KEEP-BUILTIN | `Position`/`Selection` constructors. |
| `assertPristine` | KEEP-CUSTOM | Document unchanged and not dirty. |
| `assertPosition` | KEEP-CUSTOM | Position assertion with message prefix. |

### `tests/integration/suite/smoke.test.ts`

| Case | Verdict | Reason |
|---|---|---|
| extension installed and activates | KEEP-CUSTOM | Smoke contract for the packaged extension. |
| fixture opens with 10 lines | KEEP-CUSTOM | Fixture/line-count invariant. |
| built-in typing works in a scratch document | KEEP-CUSTOM | Proves the `type` override passes through when flash is off. |

### `tests/integration/suite/feature.test.ts`

| Function / case | Verdict | Reason |
|---|---|---|
| `assertNoDecorations` | KEEP-CUSTOM | Asserts the all-zero decoration contract. |
| `focusDiffSide` | KEEP-CUSTOM | Tries VS Code compare-editor focus commands then polls the active editor. |
| activation + idle status bar shows FLASH | KEEP-CUSTOM | Behavior contract; not library-replaceable. |
| flash command starts empty with no hits | KEEP-CUSTOM | Entry-state contract. |
| exact query flash labels six hits nearest first | KEEP-CUSTOM | Distance/label ordering contract. |
| label jump moves the cursor and clears decorations | KEEP-CUSTOM | Jump/teardown contract. |
| continuation labels exclude a/A | KEEP-CUSTOM | flash.nvim continuation rule. |
| Enter jumps to nearest hit | KEEP-CUSTOM | Nearest-hit policy. |
| Backspace edits query and no-ops when empty | KEEP-CUSTOM | Input-state contract. |
| smart case: Flash misses, flash hits six | KEEP-CUSTOM | Latin-only smart case. |
| Korean query matches three occurrences and jumps | KEEP-CUSTOM | UTF-16/Unicode contract. |
| typing while flash is off passes through | KEEP-CUSTOM | `type` fallback guarantee. |
| Escape cancels without touching document/selection | KEEP-CUSTOM | Non-edit safety. |
| selection-extending jump preserves native anchor | KEEP-CUSTOM | Anchor/prefill semantics. |
| swap selection ends command | KEEP-CUSTOM | Native selection command. |
| diff editor jumps only on focused side | KEEP-CUSTOM | Surface resolution contract. |
| multi-diff resolves visible modified side | KEEP-CUSTOM | `vscode.changes` contract. |
| webview surface does not start flash | KEEP-CUSTOM | Refusal contract. |
| Shift+label adds a cursor and keeps flash open | KEEP-CUSTOM | Multi-cursor contract. |
| full flash and jump never edits the document | KEEP-CUSTOM | Safety invariant. |
| status text changes while flashing and after jump | KEEP-CUSTOM | Exact status string contract. |
| decorations render one badge per labeled hit | KEEP-CUSTOM | Decoration count contract. |
| empty query after Backspace shows zero hits/labels | KEEP-CUSTOM | Empty-query contract. |

### `tests/integration/suite/matrixHelpers.ts`

| Symbol | Verdict | Reason |
|---|---|---|
| `MatrixMode`, `MatrixHit`, `MatrixSurface`, `MatrixDebugState`, `Point`, `HitPosition` | KEEP-CUSTOM | Local widened debug-state types so the matrix compiles independently of `src/`. |
| `ZERO_DECORATIONS`, `DEFAULT_CHARSET` | KEEP-CUSTOM | Contract constants asserted across the matrix. |
| `QueryShape`, `SHAPES`, `UNICODE_SHAPES` | KEEP-CUSTOM | Query corpus for lower/upper/mixed/digits/punct/Korean/emoji. |
| `OCCURRENCE_COUNTS`, `CURSOR_PLACEMENTS` | KEEP-CUSTOM | Data-driven matrix dimensions. |
| `labelCap` | KEEP-CUSTOM | Recomputes the configured cap from settings; mirrors production normalize rules. |
| `state` | KEEP-CUSTOM | One typed boundary around `_debugState`. |
| `waitForState` | KEEP-CUSTOM | Polls a predicate over debug state. |
| `waitForEditorPosition` | KEEP-CUSTOM | Wraps `waitForSelection` for a point. |
| `waitForActiveDocument` | KEEP-CUSTOM | Polls the active editor URI. |
| `docLines` | KEEP-CUSTOM | Exact split semantics for trailing newline. |
| `occurrenceDoc` | KEEP-CUSTOM | Builds documents with an exact occurrence count, six per line. |
| `findOccurrences` | KEEP-CUSTOM | Independent expected-hit oracle; must not share production `findExactMatches`. |
| `lineStartPositions` | KEEP-CUSTOM | Independent line-hint oracle. |
| `wordStartPositions` | KEEP-CUSTOM | Independent word-hint oracle with the same Unicode rule. |
| `numberedLines`, `twoWordLines` | KEEP-CUSTOM | Corpus builders for hint tests. |
| `longDocument` | KEEP-CUSTOM | Auto-scroll corpus with a far-away hit line. |
| `placementPosition` | KEEP-CUSTOM | Start/middle/end cursor placement. |
| `openCaseDoc` | KEEP-CUSTOM | Opens scratch content and waits for rendering. |
| `cleanupEditors` | KEEP-CUSTOM | Escape/revert/close best-effort cleanup for every case. |
| `withScratch`, `withFixture`, `withTwoColumnDocs` | KEEP-CUSTOM | Fixture-scoped try/finally helpers. |
| `openTwoColumnDocs` | KEEP-CUSTOM | Creates and focuses two split editors. |
| `setFlashSetting` | KEEP-BUILTIN | VS Code configuration update. |
| `startFlash` | KEEP-CUSTOM | Executes a mode command then ticks. |
| `typeQuery` | KEEP-CUSTOM | Types a whole query in one `type` event. |
| `pressLabel` | KEEP-CUSTOM | Types a label and settles selection. |
| `placeCursor`, `selectRange` | KEEP-BUILTIN | VS Code selection constructors plus settle. |
| `hitKey`, `sortedHitKeys` | KEEP-CUSTOM | `line:start` identity for hit-set assertions. |
| `assertHitSet`, `assertHitSubset` | KEEP-CUSTOM | Sorted hit-set/subset assertions. |
| `assertLabelsUnique` | KEEP-CUSTOM | One-character, unique-label invariant. |
| `assertOff`, `assertFlash` | KEEP-CUSTOM | Phase/search-mode contracts. |
| `selectionKey`, `assertSelectionSet`, `assertSelectionEnds` | KEEP-CUSTOM | Multi-selection and anchor/active assertions. |
| `point` | KEEP-CUSTOM | Point literal. |
| `assertTextUnchanged` | KEEP-CUSTOM | Non-edit invariant with untitled-document exception. |
| `refocusEditor` | KEEP-CUSTOM | Re-activates an editor after origin return moved focus. |

### `tests/integration/suite/matrix.test.ts`

All flow functions are **KEEP-CUSTOM**: they are independent E2E oracles for extension behavior, built on VS Code commands and the public debug state. None has a library substitute.

| Function | Verdict | Reason |
|---|---|---|
| `drainHistory` | KEEP-CUSTOM | Empties the host-wide origin stack before cases. |
| `textQueryFlow` | KEEP-CUSTOM | 7 shapes × counts × cursor placements; asserts hits, labels, jump. |
| `textSelectionFlow` | KEEP-CUSTOM | Forward/backward selection jump. |
| `prefillFlow` | KEEP-CUSTOM | Selection prefill from each query shape. |
| `multiLinePrefillFlow` | KEEP-CUSTOM | Multi-line selection must not prefill. |
| `nonPrintablePrefillFlow` | KEEP-CUSTOM | Tab/NUL/control selection must not prefill. |
| `emptyPrefillFlow` | KEEP-CUSTOM | Empty selection behavior per cursor placement. |
| `selectionModeFlow` | KEEP-CUSTOM | Alt+S anchor-to-target selection semantics. |
| `originTextFlow` | KEEP-CUSTOM | Origin return after a text jump. |
| `originModeFlow` | KEEP-CUSTOM | Origin return after symbol/scope/line/word jumps. |
| `originTwoLevelFlow` | KEEP-CUSTOM | Two-level LIFO history. |
| `originMultiCursorFlow` | KEEP-CUSTOM | Restores multiple cursors. |
| `emptyHistoryFlow` | KEEP-CUSTOM | Empty-history no-op. |
| `cancelKeepsHistoryFlow` | KEEP-CUSTOM | Escape does not discard origin history. |
| `lineHintFlow` | KEEP-CUSTOM | Line-hint jump/Enter/Escape/ignore/backspace. |
| `wordHintFlow` | KEEP-CUSTOM | Word-hint jump/Enter/Escape/ignore/backspace. |
| `symbolFlow` | KEEP-CUSTOM | Symbol filter, uppercase labels, jump/Enter/Shift. |
| `symbolNamedFlow` | KEEP-CUSTOM | Named-symbol jump. |
| `symbolNoProviderFlow` | KEEP-CUSTOM | No provider/message behavior. |
| `scopeFlow` | KEEP-CUSTOM | Scope labels and jumps. |
| `scopeExactFlow` | KEEP-CUSTOM | Scope jump/Enter/innermost order. |
| `scopeEmptyFlow` | KEEP-CUSTOM | Empty selection-range behavior. |
| `autoScrollFlow` | KEEP-CUSTOM | One auto-scroll per query, enabled/disabled. |
| `defaultsFlow` | KEEP-CUSTOM | Default configuration behavior. |
| `multiWindowFlow` | KEEP-CUSTOM | Global labels across split editors. |
| `multiWindowOffFlow` | KEEP-CUSTOM | `multiWindow: false` disables cross-editor search. |
| `singleSurfaceFlow` | KEEP-CUSTOM | Single-surface text/symbol behavior. |
| `placementFlow` | KEEP-CUSTOM | Before/after label placement. |
| `reuseFlow` | KEEP-CUSTOM | `labelReuse` stability as the query grows. |
| `selectAllFlow` | KEEP-CUSTOM | Ctrl+Enter selects all text hits. |
| `selectAllNoopFlow` | KEEP-CUSTOM | Empty query/no hits/symbol mode no-op. |
| `backspaceFlow` | KEEP-CUSTOM | One/two UTF-16 unit deletions per shape. |
| `backspaceEmptyFlow` | KEEP-CUSTOM | Empty query keeps flash open. |
| `backspaceMissFlow` | KEEP-CUSTOM | Zero-hit query behavior. |
| `escapeTextFlow` | KEEP-CUSTOM | Escape restores text/selection. |
| `escapeModeFlow` | KEEP-CUSTOM | Escape in symbol/scope/line/word. |
| `shiftLabelFlow` | KEEP-CUSTOM | Shift+label adds cursors and keeps flash. |
| `selectionShiftLabelFlow` | KEEP-CUSTOM | Shift+label in selection mode adds empty cursors. |
| `enterTextFlow` | KEEP-CUSTOM | Enter nearest hit by placement. |
| `enterNoopFlow` | KEEP-CUSTOM | Enter with empty query/no hits. |
| `enterModeFlow` | KEEP-CUSTOM | Enter nearest in symbol/line/word. |
| `decorationsClearedFlow` | KEEP-CUSTOM | Decoration counts return to zero. |
| `editorChangeFlow` | KEEP-CUSTOM | Active-editor change cancels flash. |
| `documentChangeFlow` | KEEP-CUSTOM | Document change cancels flash. |
| `multiWindowCleanupFlow` | KEEP-CUSTOM | Decorations cleared after jump/escape across splits. |
| `emojiBackspaceFlow` | KEEP-CUSTOM | Surrogate-pair UTF-16 deletion. |
| `unicodeLineHintFlow` | KEEP-CUSTOM | Korean line hint jump/Enter. |
| `unicodeWordHintFlow` | KEEP-CUSTOM | Korean word hint jump/Enter. |
| Matrix registration blocks A–G | KEEP-CUSTOM | Data-driven loops register all 599 cases; the arithmetic is documented in the file. No framework is needed beyond the local harness. |

### `tests/ui/lib.mjs`

| Function | Verdict | Reason |
|---|---|---|
| `sleep` | KEEP-BUILTIN | Four-line `setTimeout` promise; `node:timers/promises` also exists. |
| `runCommand` | KEEP-BUILTIN | Small `child_process.spawn` wrapper; `execa` is 425 KB plus 12 direct dependencies for no needed behavior. |
| `waitForWindow` | KEEP-CUSTOM | Polls `xdotool` for a mapped VS Code window; tool-specific. |
| `captureX11` | KEEP-CUSTOM | Wraps `scrot` for the no-CDP fallback. |
| `stopProcessGroup` | KEEP-BUILTIN | Uses POSIX process-group signals and escalation; more correct than `tree-kill` here. |
| `paeth` | **REPLACE** | PNG Paeth reconstruction belongs in a PNG decoder; `fast-png` removes it. |
| `decodePng` | **REPLACE** | Hand-rolled 102-line PNG parser handles only 8-bit non-interlaced grayscale/RGB/RGBA; `fast-png` is broader and independently tested. |
| `pngStats` | KEEP-CUSTOM | Luminance sampling stride, mean/variance, and the `> 0.01` blank threshold are test policy, not PNG decoding. |
| `isNonBlankScreenshot` | KEEP-CUSTOM | File-existence and threshold wrapper; keep the policy local. |

### `tests/ui/run.mjs`

| Function | Verdict | Reason |
|---|---|---|
| `freePort` | KEEP-BUILTIN | 12 lines with `node:net`; `get-port` is not worth a dependency. |
| `launchVSCode` | KEEP-BUILTIN | `child_process.spawn` with fixed CLI flags. |
| `waitForDebugger` | KEEP-BUILTIN | Polls `/json/version` with built-in `fetch`; `wait-on` brings axios/lodash/rxjs/joi. |
| `findWorkbenchPage` | KEEP-BUILTIN | Playwright page/locator polling. |
| `statusBarText` | KEEP-BUILTIN | Playwright locator. |
| `waitForStatusBar` | KEEP-BUILTIN | Polls status-bar text with a timeout. |
| `capture` | KEEP-CUSTOM | Screenshot retry, non-blank check, stats logging. |
| `runCdpScenario` | KEEP-CUSTOM | Exact Alt+F/Alt+S/Alt+T/Alt+L/Alt+W/origin UI journey and screenshot sequence. |
| `runFallbackScenario` | KEEP-CUSTOM | xdotool/scrot fallback journey. |
| `validateShots` | KEEP-CUSTOM | Required artifacts and non-blank check. |
| Top-level orchestration | KEEP-CUSTOM | CDP connect, fallback relaunch, cleanup, and artifact validation. |

Generated files (`tests/ui/artifacts/*.png`, `vscode.log`, `tests/integration/artifacts/report.json`) are evidence/output, not modules; no verdict applies.

## 3. Justified replacements (shortlist)

### `fast-png@8.0.0` — test tooling only

| Field | Evidence |
|---|---|
| Package / version | `fast-png@8.0.0` |
| License | MIT |
| `dist.unpackedSize` | 162,913 bytes |
| Dependency tree | `fflate@0.8.3` (796,742 B, MIT) + `iobuffer@6.0.1` (70,697 B, MIT); 1,030,352 B unpacked total |
| Bundle cost | 34,657 B minified / 85,589 B unminified when bundled with esbuild 0.25.0 (`platform=node`); **0 bytes shipped** because the UI runner is not bundled and `tests/**` is excluded from the VSIX |
| Maintenance | Last modified 2025-12-18; 20,581,644 weekly downloads; ESM, pure JS, no native bindings |
| API fit | `decode(buffer)` returns `{ width, height, channels, data }`; preserves grayscale/RGB/RGBA channel count instead of forcing RGBA |
| Replaces | `tests/ui/lib.mjs` lines 103–205: `paeth` and `decodePng`; also remove the `node:zlib` import if it becomes unused. `pngStats` and `isNonBlankScreenshot` stay. |
| Verification evidence | Decoded all 10 committed `tests/ui/artifacts/*.png` with `fast-png` and the current decoder: identical dimensions and identical luminance variance to 4 decimal places (e.g. `01-launch.png` 1200×800, 318.6745 both; `09-word-hints.png` 435.3267 both). |

Recommendation: **REPLACE** the bespoke PNG parser. This is the only justified replacement in the repository. It removes binary-format code that is easy to get subtly wrong, while adding only a devDependency and zero shipped bytes.

## 4. Explicit non-candidates

| Package / API | Version | Unpacked size | License | Why not |
|---|---:|---:|---|---|
| `pngjs` | 7.0.0 | 650,101 B | MIT | Alternative PNG decoder; last release 2023-02, no bundled types, and `PNG.sync.read` always returns RGBA (verified 3,840,000 bytes for a 1200×800 RGB screenshot), forcing `pngStats` channel changes. `fast-png` is actively maintained and preserves channels. |
| `mocha` | 12.0.3 | 1,443,342 B | MIT | Adds 16 direct dependencies and a 1.4 MB install to replace a 189-line harness that already supports tags, skips, smoke filtering, and the custom report schema. Mocha would not remove the report writer. |
| `@vscode/test-cli` | 0.0.15 | 60,817 B | MIT | Pulls Mocha, c8, yargs, glob, enhanced-resolve, etc.; requires a Mocha-style config and does not solve this repo's xvfb bootstrap or custom `report.json` contract. The runner already builds on official `@vscode/test-electron`. |
| `get-port` | 7.2.0 | 14,428 B | MIT | Replaces a 12-line `node:net` server used to obtain one ephemeral port. |
| `tree-kill` | 1.2.2 | 7,816 B | MIT | The UI harness is Linux/X11-only; `process.kill(-pid, ...)` with SIGTERM→SIGKILL is more direct and was designed for detached process groups. |
| `execa` | 10.2.1 | 424,921 B | MIT | 12 direct dependencies to wrap `spawn`; the harness needs plain pipes and an exit code. |
| `wait-on` | 9.5.1 | 51,561 B | MIT | Brings `joi`, `rxjs`, `axios`, and `lodash` to poll one local `/json/version` endpoint; built-in `fetch` plus a loop is already used. |
| `cross-spawn` | 8.0.0 | 28,389 B | MIT | UI/integration tooling targets Linux CI with `xvfb-run`, `xdotool`, and `scrot`; Windows spawning is out of scope. |
| `lodash` | 4.18.1 | 1,413,741 B | MIT | Every use is a 3–15 line `Set`/`Map`/array operation; a 1.4 MB CJS utility package is pure overhead. |
| `es-toolkit` | 1.53.2 | 4,357,080 B | MIT | Same objection as lodash; tree-shaking does not justify a dependency for `uniq`, `sortBy`, or `clone`. |
| `string-width` | 9.0.0 | 17,209 B | MIT | Wrong semantics: `columnWidth` is a character-count input to the flash.nvim linear-distance formula, not terminal display width. Using display width would reorder labels for CJK/emoji. |
| `zod` | 4.6.7 | 6,148,944 B | MIT | Seven settings read through `vscode.workspace.getConfiguration`; normalization is two small functions. A schema runtime would be larger than the production bundle. |
| `vscode-uri` | 3.2.0 | 204,769 B | MIT | `src/surfaces.ts` is intentionally `vscode`-free and accepts structural tab inputs; production already has `vscode.Uri`. |
| `image-size` | 2.3.0 | 115,183 B | MIT | Returns dimensions only; blank detection needs pixel luminance variance, so it cannot replace `pngStats`. |
| `Intl.Segmenter` (platform, not npm) | ES2022 | 0 B | — | Word segmentation follows UAX #29 and splits at underscores/punctuation differently; tests require `_` as a word character and specific Korean/emoji boundaries. |
| VS Code APIs (`TextEditorDecorationType`, `StatusBarItem`, `commands`, `Selection`, `Position`, `Range`, `workspace.getConfiguration`) | 1.85+ | 0 B | — | These are the platform; replacing them is not a library decision and would break the extension. |

## 5. Risks

1. **Web-extension invariant.** Production has `"browser"` and zero runtime dependencies. `fast-png` is test-only and must stay in `devDependencies`; it must never be imported from `src/**`. Its ESM-only package is fine for `tests/ui/*.mjs`, not for the CJS integration bundle.
2. **PNG output shape.** `fast-png` preserves `channels` (all committed screenshots are 3-channel RGB). `pngStats` currently treats every non-1 channel count as RGB; a future grayscale+alpha (2-channel) screenshot would be misread. Either keep screenshots RGB or add a channel guard.
3. **Blank-check parity.** Variance matched exactly on all 10 committed artifacts, but fresh Playwright/scrot output should be rechecked once; the `> 0.01` threshold and 2-pixel sampling stride are unchanged.
4. **Maintenance of `fast-png`.** Active now, but it is a smaller project than pngjs. Pin `8.0.0`; if it stalls, `pngjs@7.0.0` is the fallback at the cost of RGBA normalization and a stale release.
5. **Harness/runner migration risk.** Replacing the local harness with Mocha or `@vscode/test-cli` would change tag filtering, skip reporting, and the `report.json` schema consumed by CI; benefit is negative. Do not do it as part of this cleanup.
6. **Production additions.** Any runtime package would need browser compatibility, tree-shaking, and a compelling size/benefit case. No current source function meets that bar; the largest domain algorithms (labels, search, hints, surface resolution) have no off-the-shelf equivalent.

## 6. Recommended implementation order

1. **Do nothing in production.** No runtime dependency is justified; keep `src/**` unchanged.
2. Add `fast-png@8.0.0` as a `devDependency` only (separate change; this audit does not edit `package.json`).
3. In `tests/ui/lib.mjs`, import `decode` from `fast-png`, delete `paeth` and `decodePng`, remove the now-unused `node:zlib` import, and keep `pngStats`' return shape unchanged (`{ width, height, channels, mean, variance }`).
4. Re-run the parity check against all 10 committed PNGs, then `UI_SMOKE=1 npm run test:ui` to exercise one fresh screenshot. If the environment has X11/xvfb, run the full `npm run test:ui`.
5. Run `npm run test:unit` (unaffected, seconds) and `npm run typecheck`; the UI files are `.mjs`, so typecheck only confirms no unrelated breakage.
6. Confirm `vsce ls`/VSIX contents do not include `node_modules` or `tests/**`; `fast-png` must remain dev-only.
7. Leave the integration harness, unit runner, and all `src/**` modules untouched. Revisit only if a future requirement adds a genuinely browser-safe, nontrivial algorithm with no platform API.
