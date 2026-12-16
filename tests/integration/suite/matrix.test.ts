/**
 * SPEC-v4.1 §7 E2E matrix.
 *
 * Every case below is data-driven and individually registered (tags
 * `['matrix']`, unique name with an index). Each case:
 *   1. opens its own scratch document or the TypeScript fixture,
 *   2. drives the extension through real commands / `type` events,
 *   3. asserts `lazyvimFlash._debugState` fields and the final selections,
 *   4. cleans up (escape + close) and checks the document stayed pristine
 *      wherever the case did not intentionally edit it.
 *
 * The matrix is registered from compact loops; the comment above each block
 * states the arithmetic so the registered total is auditable:
 *
 *   text       7 shapes × 8 counts × 3 cursors = 168
 *               + 7 shapes × 2 selection directions = 14        -> 182
 *   selection  entry 14 + 4 + 3 + 3 + mode 21 + 14
 *              + origin 7 + 4 + 3 + 2 + 2 + 2                 ->  79
 *   hints      line 32 + word 32                              ->  64
 *   symbols    symbol 40 + scope 20                            ->  60
 *   surfaces   18 + 2 + 9 + 4 + 2 + 14 + 14                    ->  63
 *   actions    select-all 14+3, backspace 18, escape 15,
 *              shift 6+4, enter 12, cleanup 11                 ->  83
 *   unicode    60 + 2 + 2 + 2 + 2                              ->  68
 *                                                          total 599 cases
 */
import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { describe, it, type TestFn } from './harness';
import {
  assertPosition,
  backspace,
  enter,
  escape,
  exec,
  settleSelection,
  tick,
  waitForSelection,
  waitForVisibleLine,
} from './helpers';
import {
  CURSOR_PLACEMENTS,
  DEFAULT_CHARSET,
  OCCURRENCE_COUNTS,
  SHAPES,
  UNICODE_SHAPES,
  assertFlash,
  assertHitSet,
  assertHitSubset,
  assertLabelsUnique,
  assertTextUnchanged,
  assertOff,
  assertSelectionEnds,
  assertSelectionSet,
  findOccurrences,
  hitKey,
  labelCap,
  lineStartPositions,
  longDocument,
  numberedLines,
  occurrenceDoc,
  openCaseDoc,
  placeCursor,
  placementPosition,
  point,
  pressLabel,
  refocusEditor,
  selectRange,
  setFlashSetting,
  startFlash,
  state,
  twoWordLines,
  typeQuery,
  waitForActiveDocument,
  waitForEditorPosition,
  waitForState,
  withFixture,
  withScratch,
  withTwoColumnDocs,
  wordStartPositions,
  type CursorPlacement,
  type QueryShape,
} from './matrixHelpers';

type Direction = 'forward' | 'backward';
type Mode = 'text' | 'symbol' | 'scope' | 'line' | 'word';

const DIRECTIONS: readonly Direction[] = ['forward', 'backward'];

const MODE_COMMANDS: Record<Mode, string> = {
  text: 'lazyvimFlash.flash',
  symbol: 'lazyvimFlash.symbolFlash',
  scope: 'lazyvimFlash.scopeFlash',
  line: 'lazyvimFlash.lineHints',
  word: 'lazyvimFlash.wordHints',
};

/** The extension keeps one controller (and its origin history) host-wide. */
async function drainHistory(): Promise<void> {
  for (let guard = 0; guard < 40; guard += 1) {
    const current = await state();
    if (!current.canReturn) break;
    await exec('lazyvimFlash.backToOrigin');
    await tick(30);
  }
  await tick(40);
}

// ---------------------------------------------------------------- text flow

async function textQueryFlow(
  shape: QueryShape,
  count: number,
  placement: CursorPlacement
): Promise<void> {
  const content = occurrenceDoc(shape.token, count);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    const entry = placementPosition(editor, placement);
    await placeCursor(editor, entry.line, entry.character);
    await startFlash();

    let current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, '');
    assert.deepEqual(current.hits, []);
    assert.equal(current.surfaces.length, 1);

    await typeQuery(editor, shape.query);
    current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, shape.query);

    const expected = findOccurrences(content, shape.token);
    const cap = labelCap();
    assert.equal(current.hits.length, Math.min(expected.length, cap));
    if (expected.length <= cap) {
      assertHitSet(current, expected);
    } else {
      assert.equal(current.hits.length, cap);
      assertHitSubset(current, expected);
    }
    for (const hit of current.hits) {
      assert.equal(hit.text, shape.token);
      assert.equal(hit.end - hit.start, shape.token.length, 'UTF-16 hit width');
    }
    assertLabelsUnique(current.hits);
    assert.equal(current.decorations.prompt, 1);
    assert.equal(current.decorations.label, current.hits.length);
    if (expected.length <= cap) assert.equal(current.decorations.match, expected.length);
    else assert.ok(current.decorations.match >= cap);

    if (expected.length === 0) {
      assert.ok(current.statusText.includes(shape.query));
      assert.ok(current.statusText.includes('· 0'), 'status shows the hit count');
      assert.equal(editor.selection.active.line, entry.line);
      assert.equal(editor.selection.active.character, entry.character);
      await escape();
      assertOff(await state());
      assertTextUnchanged(editor, original);
      return;
    }

    assert.equal(current.phase, 'flash');
    assert.ok(current.statusText.includes(shape.query));
    assert.ok(
      current.statusText.includes(`· ${current.hits.length}`),
      'status shows the hit count'
    );
    const target = current.hits[0];
    await pressLabel(editor, target.label);

    const after = await state();
    assertOff(after);
    assert.equal(after.canReturn, true);
    assert.ok(
      await waitForEditorPosition(editor, point(target.line, target.start)),
      'label jump did not settle'
    );
    assertPosition(editor.selection.active, target.line, target.start);
    assert.equal(editor.selection.isEmpty, true);
    assertTextUnchanged(editor, original);
  });
}

async function textSelectionFlow(shape: QueryShape, direction: Direction): Promise<void> {
  const content = occurrenceDoc(shape.token, 3);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    const first = findOccurrences(content, shape.token)[0];
    const anchor = direction === 'forward' ? point(first.line, first.start) : point(first.line, first.end);
    const active = direction === 'forward' ? point(first.line, first.end) : point(first.line, first.start);
    await selectRange(editor, anchor.line, anchor.character, active.line, active.character);

    await startFlash();
    let current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, '');
    assert.deepEqual(current.hits, []);

    await typeQuery(editor, shape.query);
    current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, shape.query);
    assert.equal(current.hits.length, 3);
    assert.equal(current.decorations.prompt, 1);

    const target = current.hits[current.hits.length - 1];
    await pressLabel(editor, target.label);
    current = await state();
    assertOff(current);
    assert.ok(
      await waitForSelection(
        editor,
        { line: anchor.line, character: anchor.character },
        { line: target.line, character: target.start }
      ),
      'selection jump did not settle'
    );
    assert.equal(editor.selection.anchor.line, anchor.line);
    assert.equal(editor.selection.anchor.character, anchor.character);
    assert.equal(editor.selection.active.line, target.line);
    assert.equal(editor.selection.active.character, target.start);
    assertTextUnchanged(editor, original);
  });
}

// ------------------------------------------------------- selection / origin

async function selectionEntryFlow(shape: QueryShape, direction: Direction): Promise<void> {
  const content = occurrenceDoc(shape.token, 3);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    const first = findOccurrences(content, shape.token)[0];
    const anchor = direction === 'forward' ? point(first.line, first.start) : point(first.line, first.end);
    const active = direction === 'forward' ? point(first.line, first.end) : point(first.line, first.start);
    await selectRange(editor, anchor.line, anchor.character, active.line, active.character);

    await startFlash();
    const current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, '', 'a single-line selection must start empty');
    assert.deepEqual(current.hits, []);
    assert.deepEqual(current.decorations, { match: 0, label: 0, prompt: 1 });

    await escape();
    assertOff(await state());
    assertSelectionEnds(editor, anchor, active);
    assertTextUnchanged(editor, original);
  });
}

async function multiLineSelectionFlow(content: string): Promise<void> {
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await selectRange(editor, 0, 0, 1, 0);
    await startFlash();
    let current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, '', 'multi-line selection must start empty');
    assert.deepEqual(current.hits, []);
    assert.deepEqual(current.decorations, { match: 0, label: 0, prompt: 1 });

    await escape();
    current = await state();
    assertOff(current);
    assertSelectionEnds(editor, point(0, 0), point(1, 0));
    assertTextUnchanged(editor, original);
  });
}

async function nonPrintableSelectionFlow(content: string, start: number, end: number): Promise<void> {
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await selectRange(editor, 0, start, 0, end);
    await startFlash();
    let current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, '', 'non-printable selection must start empty');
    assert.deepEqual(current.hits, []);

    await escape();
    current = await state();
    assertOff(current);
    assertSelectionEnds(editor, point(0, start), point(0, end));
    assertTextUnchanged(editor, original);
  });
}

async function emptySelectionFlow(placement: CursorPlacement): Promise<void> {
  await withScratch(occurrenceDoc('flash', 3), async (editor) => {
    const original = editor.document.getText();
    const entry = placementPosition(editor, placement);
    await placeCursor(editor, entry.line, entry.character);
    await startFlash();

    let current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, '');
    assert.deepEqual(current.hits, []);
    assert.deepEqual(current.decorations, { match: 0, label: 0, prompt: 1 });

    await escape();
    current = await state();
    assertOff(current);
    assert.ok(await waitForEditorPosition(editor, point(entry.line, entry.character)));
    assertTextUnchanged(editor, original);
  });
}

async function selectionModeFlow(
  shape: QueryShape,
  placement: CursorPlacement,
  withSelection: boolean,
  direction: Direction
): Promise<void> {
  const content = occurrenceDoc(shape.token, 3);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    let anchor: { line: number; character: number };
    if (withSelection) {
      const first = findOccurrences(content, shape.token)[0];
      const anchorPoint = direction === 'forward' ? point(first.line, first.start) : point(first.line, first.end);
      const activePoint = direction === 'forward' ? point(first.line, first.end) : point(first.line, first.start);
      await selectRange(editor, anchorPoint.line, anchorPoint.character, activePoint.line, activePoint.character);
      anchor = anchorPoint;
    } else {
      const entry = placementPosition(editor, placement);
      await placeCursor(editor, entry.line, entry.character);
      anchor = point(entry.line, entry.character);
    }

    await startFlash('lazyvimFlash.flashSelect');
    let current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, '');
    assert.deepEqual(current.hits, []);
    await typeQuery(editor, shape.query);
    current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, shape.query);
    assert.ok(current.hits.length > 0);

    const target = current.hits[0];
    await pressLabel(editor, target.label);
    current = await state();
    assertOff(current);
    await settleSelection(editor);
    assert.equal(editor.selection.anchor.line, anchor.line, 'selection anchor');
    assert.equal(editor.selection.anchor.character, anchor.character, 'selection anchor');
    assert.equal(editor.selection.active.line, target.line);
    assert.equal(editor.selection.active.character, target.start);
    assertTextUnchanged(editor, original);
  });
}

async function originTextFlow(shape: QueryShape): Promise<void> {
  const content = occurrenceDoc(shape.token, 3);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await drainHistory();
    await refocusEditor(editor);
    const base = (await state()).historyDepth;
    await placeCursor(editor, 0, 0);
    await startFlash();
    await typeQuery(editor, shape.query);
    const during = await state();
    assert.ok(during.hits.length > 0);
    const target = during.hits[0];
    await pressLabel(editor, target.label);

    let after = await state();
    assert.equal(after.phase, 'off');
    assert.equal(after.canReturn, true);
    assert.equal(after.historyDepth, base + 1);

    await exec('lazyvimFlash.backToOrigin');
    await tick(80);
    await settleSelection(editor);
    after = await state();
    assert.equal(after.phase, 'off');
    assert.equal(after.historyDepth, base);
    if (base === 0) assert.equal(after.canReturn, false);
    assert.ok(await waitForEditorPosition(editor, point(0, 0)), 'origin cursor not restored');
    assertPosition(editor.selection.active, 0, 0);
    assert.equal(editor.selection.isEmpty, true);
    assertTextUnchanged(editor, original);
  });
}

async function originModeFlow(mode: 'symbol' | 'scope' | 'line' | 'word'): Promise<void> {
  const cursor = mode === 'scope' ? point(4, 9) : point(3, 5);
  await withFixture(async (editor) => {
    const original = editor.document.getText();
    await drainHistory();
    await refocusEditor(editor);
    const base = (await state()).historyDepth;
    await placeCursor(editor, cursor.line, cursor.character);
    await startFlash(MODE_COMMANDS[mode]);
    const during = await state();
    assert.equal(during.phase, 'flash');
    assert.ok(during.hits.length > 0, `${mode} has hits`);
    const target = during.hits[0];
    await pressLabel(editor, target.label);

    let after = await state();
    assert.equal(after.phase, 'off');
    assert.equal(after.canReturn, true);
    assert.equal(after.historyDepth, base + 1);

    await exec('lazyvimFlash.backToOrigin');
    await tick(80);
    await settleSelection(editor);
    after = await state();
    assert.equal(after.phase, 'off');
    assert.equal(after.historyDepth, base);
    if (base === 0) assert.equal(after.canReturn, false);
    assert.ok(await waitForEditorPosition(editor, cursor), `${mode} origin not restored`);
    assertTextUnchanged(editor, original);
  });
}

async function originTwoLevelFlow(shape: QueryShape): Promise<void> {
  const content = occurrenceDoc(shape.token, 3);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await drainHistory();
    await refocusEditor(editor);
    const base = (await state()).historyDepth;
    await placeCursor(editor, 0, 0);

    await startFlash();
    await typeQuery(editor, shape.query);
    const firstJump = (await state()).hits[0];
    await pressLabel(editor, firstJump.label);

    await placeCursor(editor, firstJump.line, firstJump.start);
    await startFlash();
    await typeQuery(editor, shape.query);
    const secondJump = (await state()).hits[0];
    await pressLabel(editor, secondJump.label);

    let after = await state();
    assert.equal(after.historyDepth, base + 2);
    assert.equal(after.canReturn, true);

    await exec('lazyvimFlash.backToOrigin');
    await tick(80);
    await settleSelection(editor);
    after = await state();
    assert.equal(after.historyDepth, base + 1);
    assert.equal(after.canReturn, true);
    assert.ok(await waitForEditorPosition(editor, point(firstJump.line, firstJump.start)));

    await exec('lazyvimFlash.backToOrigin');
    await tick(80);
    await settleSelection(editor);
    after = await state();
    assert.equal(after.historyDepth, base);
    if (base === 0) assert.equal(after.canReturn, false);
    assert.ok(await waitForEditorPosition(editor, point(0, 0)));
    assertTextUnchanged(editor, original);
  });
}

async function originMultiCursorFlow(index: number): Promise<void> {
  const content = occurrenceDoc('flash', 13);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await drainHistory();
    await refocusEditor(editor);
    const first = point(1, 0 + (index % 2));
    const second = point(2, index % 2);
    editor.selections = [
      new vscode.Selection(
        new vscode.Position(first.line, first.character),
        new vscode.Position(first.line, first.character)
      ),
      new vscode.Selection(
        new vscode.Position(second.line, second.character),
        new vscode.Position(second.line, second.character)
      ),
    ];
    await settleSelection(editor);

    await startFlash();
    await typeQuery(editor, 'flash');
    const during = await state();
    assert.ok(during.hits.length > 0);
    const target = during.hits[0];
    await pressLabel(editor, target.label);
    assert.equal((await state()).canReturn, true);

    await exec('lazyvimFlash.backToOrigin');
    await tick(80);
    await settleSelection(editor);
    assertSelectionSet(editor, [
      { anchor: first, active: first },
      { anchor: second, active: second },
    ]);
    assertTextUnchanged(editor, original);
  });
}

async function emptyHistoryFlow(index: number): Promise<void> {
  await withScratch(occurrenceDoc('flash', 7), async (editor) => {
    const original = editor.document.getText();
    await drainHistory();
    await refocusEditor(editor);
    await placeCursor(editor, 1, index);
    const before = await state();
    assert.equal(before.canReturn, false);

    await exec('lazyvimFlash.backToOrigin');
    await tick(60);
    await settleSelection(editor);
    const after = await state();
    assert.equal(after.phase, 'off');
    assert.equal(after.canReturn, false);
    assert.ok(await waitForEditorPosition(editor, point(1, index)));
    assertTextUnchanged(editor, original);
  });
}

async function cancelKeepsHistoryFlow(shape: QueryShape): Promise<void> {
  const content = occurrenceDoc(shape.token, 3);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await drainHistory();
    await refocusEditor(editor);
    const base = (await state()).historyDepth;
    await placeCursor(editor, 0, 0);
    await startFlash();
    await typeQuery(editor, shape.query);
    const target = (await state()).hits[0];
    await pressLabel(editor, target.label);

    // Enter and cancel a second session: cancelling must not drop history.
    await startFlash();
    await escape();
    let after = await state();
    assert.equal(after.canReturn, true);
    assert.equal(after.historyDepth, base + 1);

    await exec('lazyvimFlash.backToOrigin');
    await tick(80);
    await settleSelection(editor);
    after = await state();
    assert.equal(after.phase, 'off');
    assert.equal(after.historyDepth, base);
    assert.ok(await waitForEditorPosition(editor, point(0, 0)));
    assertTextUnchanged(editor, original);
  });
}

// ------------------------------------------------------------------- hints

type HintAction = 'jump' | 'enter' | 'escape' | 'ignore' | 'backspace';

async function lineHintFlow(
  content: string,
  placement: CursorPlacement,
  action: HintAction
): Promise<void> {
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    const entry = placementPosition(editor, placement);
    await placeCursor(editor, entry.line, entry.character);
    await startFlash('lazyvimFlash.lineHints');

    let current = await state();
    assertFlash(current, 'line');
    assert.equal(current.query, '');
    const expected = lineStartPositions(content);
    const cap = labelCap();
    assert.equal(current.hits.length, Math.min(expected.length, cap));
    if (expected.length <= cap) assertHitSet(current, expected);
    else assertHitSubset(current, expected);
    assertLabelsUnique(current.hits);

    if (action === 'ignore' || action === 'backspace') {
      if (action === 'ignore') await typeQuery(editor, '!');
      else await backspace();
      const after = await state();
      assertFlash(after, 'line');
      assert.equal(after.query, '', 'hint modes ignore query input');
      assert.deepEqual(after.hits.map(hitKey), current.hits.map(hitKey));
      assertTextUnchanged(editor, original);
      await escape();
      assertOff(await state());
      return;
    }

    if (action === 'escape') {
      await escape();
      assertOff(await state());
      assert.ok(await waitForEditorPosition(editor, point(entry.line, entry.character)));
      assertTextUnchanged(editor, original);
      return;
    }

    if (current.hits.length === 0) {
      if (action === 'enter') await enter();
      else await escape();
      const after = await state();
      if (action === 'enter') assert.equal(after.phase, 'flash');
      else assertOff(after);
      assertTextUnchanged(editor, original);
      return;
    }

    const target = current.hits[0];
    if (action === 'jump') await pressLabel(editor, target.label);
    else await enter();
    assertOff(await state());
    assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
    assertPosition(editor.selection.active, target.line, target.start);
    assert.equal(editor.selection.isEmpty, true);
    assertTextUnchanged(editor, original);
  });
}

async function wordHintFlow(
  content: string,
  placement: CursorPlacement,
  action: HintAction
): Promise<void> {
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    const entry = placementPosition(editor, placement);
    await placeCursor(editor, entry.line, entry.character);
    await startFlash('lazyvimFlash.wordHints');

    let current = await state();
    assertFlash(current, 'word');
    assert.equal(current.query, '');
    const expected = wordStartPositions(content);
    const cap = labelCap();
    assert.equal(current.hits.length, Math.min(expected.length, cap));
    if (expected.length <= cap) assertHitSet(current, expected);
    else assertHitSubset(current, expected);
    assertLabelsUnique(current.hits);

    if (action === 'ignore' || action === 'backspace') {
      if (action === 'ignore') await typeQuery(editor, '!');
      else await backspace();
      const after = await state();
      assertFlash(after, 'word');
      assert.equal(after.query, '');
      assert.deepEqual(after.hits.map(hitKey), current.hits.map(hitKey));
      assertTextUnchanged(editor, original);
      await escape();
      assertOff(await state());
      return;
    }

    if (action === 'escape') {
      await escape();
      assertOff(await state());
      assert.ok(await waitForEditorPosition(editor, point(entry.line, entry.character)));
      assertTextUnchanged(editor, original);
      return;
    }

    if (current.hits.length === 0) {
      if (action === 'enter') await enter();
      else await escape();
      const after = await state();
      if (action === 'enter') assert.equal(after.phase, 'flash');
      else assertOff(after);
      assertTextUnchanged(editor, original);
      return;
    }

    const target = current.hits[0];
    if (action === 'jump') await pressLabel(editor, target.label);
    else await enter();
    assertOff(await state());
    assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
    assertPosition(editor.selection.active, target.line, target.start);
    assert.equal(editor.selection.isEmpty, true);
    assertTextUnchanged(editor, original);
  });
}

// ------------------------------------------------------------ symbols/scope

type SymbolAction = 'jump' | 'enter' | 'shift';

async function symbolFlow(
  query: string,
  placement: CursorPlacement,
  action: SymbolAction
): Promise<void> {
  await withFixture(async (editor) => {
    const original = editor.document.getText();
    const entry = placementPosition(editor, placement);
    await placeCursor(editor, entry.line, entry.character);
    await startFlash('lazyvimFlash.symbolFlash');

    let current = await state();
    assertFlash(current, 'symbol');
    assert.equal(current.query, '');
    assert.ok(current.hits.length >= 3, 'fixture exposes symbols');
    assert.ok(current.statusText.includes('SYM'));

    if (query.length > 0) {
      await typeQuery(editor, query);
      current = await state();
    }
    assert.equal(current.query, query);
    assert.ok(current.statusText.includes('SYM'));
    const lowered = query.toLowerCase();
    for (const hit of current.hits) {
      assert.ok(hit.text.toLowerCase().includes(lowered), 'symbol filter is case-insensitive');
    }

    if (query === 'qq') {
      assert.deepEqual(current.hits, []);
      assert.equal(current.phase, 'flash');
      await escape();
      assertOff(await state());
      assertTextUnchanged(editor, original);
      return;
    }

    assert.ok(current.hits.length > 0);
    assertLabelsUnique(current.hits);
    const target = current.hits[0];

    if (action === 'shift') {
      // Symbol labels are uppercase; the label itself is a jump (there is no
      // symbol multi-cursor in v0.4.1).
      await pressLabel(editor, target.label);
      assertOff(await state());
      assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
      assertPosition(editor.selection.active, target.line, target.start);
      assert.equal(editor.selection.isEmpty, true);
    } else {
      if (action === 'jump') await pressLabel(editor, target.label);
      else await enter();
      assertOff(await state());
      assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
      assertPosition(editor.selection.active, target.line, target.start);
      assert.equal(editor.selection.isEmpty, true);
    }
    assertTextUnchanged(editor, original);
  });
}

async function symbolNamedFlow(name: string, placement: CursorPlacement): Promise<void> {
  await withFixture(async (editor) => {
    const original = editor.document.getText();
    const entry = placementPosition(editor, placement);
    await placeCursor(editor, entry.line, entry.character);
    await startFlash('lazyvimFlash.symbolFlash');

    const current = await state();
    assertFlash(current, 'symbol');
    const target = current.hits.find((hit) => hit.text === name);
    assert.ok(target, `symbol ${name} is not labeled`);
    await pressLabel(editor, target.label);
    assertOff(await state());
    assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
    assertTextUnchanged(editor, original);
  });
}

async function symbolNoProviderFlow(content: string): Promise<void> {
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await startFlash('lazyvimFlash.symbolFlash');
    const current = await state();
    assert.equal(current.phase, 'off');
    assert.equal(current.mode, null);
    assert.equal(current.searchMode, null);
    assert.deepEqual(current.hits, []);
    assert.deepEqual(current.decorations, { match: 0, label: 0, prompt: 0 });
    assert.ok(current.statusText.includes('FLASH'));
    assertTextUnchanged(editor, original);
  });
}

async function scopeFlow(
  position: { line: number; character: number },
  action: 'jump' | 'enter' | 'escape'
): Promise<void> {
  await withFixture(async (editor) => {
    const original = editor.document.getText();
    await placeCursor(editor, position.line, position.character);
    await startFlash('lazyvimFlash.scopeFlash');

    const current = await state();
    assertFlash(current, 'scope');
    assert.equal(current.query, '');
    assert.ok(current.hits.length >= 1, 'scope ranges');
    assert.ok(current.hits.length <= labelCap());
    assertLabelsUnique(current.hits);
    const target = current.hits[0];

    if (action === 'escape') {
      await escape();
      assertOff(await state());
      assert.ok(await waitForEditorPosition(editor, point(position.line, position.character)));
      assertTextUnchanged(editor, original);
      return;
    }

    if (action === 'jump') await pressLabel(editor, target.label);
    else await enter();
    assertOff(await state());
    assert.equal(editor.selection.isEmpty, false, 'scope jump selects the whole range');
    assert.equal(editor.selection.anchor.line, target.line);
    assert.equal(editor.selection.anchor.character, target.start);
    assert.ok(
      editor.selection.active.line > target.line ||
        (editor.selection.active.line === target.line &&
          editor.selection.active.character >= target.start)
    );
    assertTextUnchanged(editor, original);
  });
}

async function scopeExactFlow(action: 'jump' | 'enter' | 'order'): Promise<void> {
  await withFixture(async (editor) => {
    const original = editor.document.getText();
    await placeCursor(editor, 4, 9);
    await startFlash('lazyvimFlash.scopeFlash');

    const current = await state();
    assertFlash(current, 'scope');
    assert.ok(current.hits.length >= 2, 'nested ranges');
    const target = current.hits[0];
    // SPEC §4: innermost (smallest) range is labeled first.
    assert.equal(target.line, 4);
    assert.equal(target.start, 9);
    assert.equal(target.text, 'target');

    if (action === 'order') {
      await escape();
      assertOff(await state());
      assertTextUnchanged(editor, original);
      return;
    }

    if (action === 'jump') await pressLabel(editor, target.label);
    else await enter();
    assertOff(await state());
    assert.equal(editor.selection.isEmpty, false);
    assert.equal(editor.selection.anchor.line, 4);
    assert.equal(editor.selection.anchor.character, 9);
    assert.equal(editor.selection.active.line, 4);
    assert.equal(editor.selection.active.character, 15);
    assertTextUnchanged(editor, original);
  });
}

async function scopeEmptyFlow(): Promise<void> {
  await withScratch('', async (editor) => {
    const original = editor.document.getText();
    await startFlash('lazyvimFlash.scopeFlash');
    const current = await state();
    assert.equal(current.phase, 'off');
    assert.equal(current.searchMode, null);
    assert.deepEqual(current.hits, []);
    assert.deepEqual(current.decorations, { match: 0, label: 0, prompt: 0 });
    assertTextUnchanged(editor, original);
  });
}

// ------------------------------------- auto-scroll / windows / labels reuse

async function autoScrollFlow(
  token: string,
  query: string,
  hitLine: number,
  enabled: boolean
): Promise<void> {
  const content = longDocument(token, hitLine);
  await withScratch(
    content,
    async (editor) => {
      const original = editor.document.getText();
      await placeCursor(editor, 0, 0);
      await setFlashSetting('autoScroll', enabled);
      try {
        await startFlash();
        let current = await state();
        assert.equal(current.autoScroll, enabled);
        await typeQuery(editor, query);
        current = await state();

        if (enabled) {
          current = await waitForState((candidate) => candidate.hits.length === 1, 4500);
          assert.equal(current.hits.length, 1, 'auto-scroll labels the off-screen hit');
          assert.equal(current.hits[0].line, hitLine);
          assert.equal(current.hits[0].start, 2);
          assert.ok(await waitForVisibleLine(editor, hitLine, 3000), 'hit line not revealed');
          assert.equal(editor.selection.active.line, 0, 'auto-scroll must not move the cursor');
          assert.equal(editor.selection.active.character, 0);
          assert.equal(editor.selection.isEmpty, true);

          await pressLabel(editor, current.hits[0].label);
          assertOff(await state());
          assert.ok(await waitForEditorPosition(editor, point(hitLine, 2)));
          assertPosition(editor.selection.active, hitLine, 2);
        } else {
          assert.deepEqual(current.hits, [], 'autoScroll=false searches visible lines only');
          assert.equal(current.query, query);
          const revealed = editor.visibleRanges.some(
            (range) => range.start.line <= hitLine && range.end.line >= hitLine
          );
          assert.equal(revealed, false, 'autoScroll=false must not reveal the hit');
          assert.equal(editor.selection.active.line, 0);
          await escape();
          assertOff(await state());
        }
        assertTextUnchanged(editor, original);
      } finally {
        await setFlashSetting('autoScroll', undefined);
      }
    },
    false
  );
}

async function defaultsFlow(withFixtureEditor: boolean): Promise<void> {
  await setFlashSetting('autoScroll', undefined);
  await setFlashSetting('multiWindow', undefined);
  await setFlashSetting('labelPlacement', undefined);
  const body = async (editor: vscode.TextEditor): Promise<void> => {
    await placeCursor(editor, 0, 0);
    const current = await state();
    assert.equal(current.phase, 'off');
    assert.equal(current.mode, null);
    assert.equal(current.labelPlacement, 'before');
    assert.equal(current.autoScroll, true);
    assert.equal(current.multiWindow, true);
    assert.deepEqual(current.decorations, { match: 0, label: 0, prompt: 0 });
  };
  if (withFixtureEditor) await withFixture(body);
  else await withScratch(occurrenceDoc('flash', 3), body);
}

async function multiWindowFlow(
  leftCount: number,
  rightCount: number,
  action: 'surface0' | 'surface1' | 'none'
): Promise<void> {
  const leftContent = occurrenceDoc('shared', leftCount);
  const rightContent = occurrenceDoc('shared', rightCount);
  await withTwoColumnDocs(leftContent, rightContent, async ({ left, right, leftUri, rightUri }) => {
    const leftOriginal = left.document.getText();
    const rightOriginal = right.document.getText();
    const visible = vscode.window.visibleTextEditors.filter((candidate) => {
      const uri = candidate.document.uri.toString();
      return uri === leftUri || uri === rightUri;
    });
    assert.equal(visible.length, 2, 'both split editors must be visible');

    await vscode.window.showTextDocument(left.document, {
      viewColumn: vscode.ViewColumn.One,
      preview: false,
    });
    await tick(120);
    await placeCursor(left, 0, 0);
    await startFlash();

    let current = await state();
    assert.equal(current.multiWindow, true);
    await typeQuery(left, 'shared');
    current = await waitForState(
      (candidate) => candidate.surfaces.length === 2 && candidate.hits.length >= 2,
      4000
    );
    assert.equal(current.surfaces.length, 2);
    assert.equal(new Set(current.surfaces.map((surface) => surface.uri)).size, 2);
    assert.ok(current.surfaces.some((surface) => surface.uri === leftUri));
    assert.ok(current.surfaces.some((surface) => surface.uri === rightUri));
    for (const surface of current.surfaces) {
      assert.ok(surface.hits >= 1, 'surface reports hits');
      assert.ok(surface.labels >= 1, 'surface reports labels');
    }
    assertLabelsUnique(current.hits);
    assert.ok(current.hits.length <= labelCap(), 'labels are global and capped');

    const surfaceIds = new Set(current.hits.map((hit) => hit.surface ?? 0));
    assert.ok(surfaceIds.has(0), 'primary surface hits');
    assert.ok(surfaceIds.has(1), 'secondary surface hits');
    const leftHits = current.hits.filter((hit) => (hit.surface ?? 0) === 0);
    const rightHits = current.hits.filter((hit) => hit.surface === 1);
    assert.equal(leftHits.length, leftCount);
    assert.equal(rightHits.length, rightCount);
    assert.equal(current.hits.length, leftCount + rightCount);

    if (action === 'none') {
      await escape();
      assertOff(await state());
    } else {
      const target = action === 'surface1' ? rightHits[0] : leftHits[0];
      const targetEditor = action === 'surface1' ? right : left;
      const targetUri = action === 'surface1' ? rightUri : leftUri;
      await pressLabel(left, target.label);
      assertOff(await state());
      const active = await waitForActiveDocument(targetUri);
      assert.ok(active, 'jump focuses the target editor');
      assert.equal(active?.document.uri.toString(), targetUri);
      assert.ok(
        await waitForEditorPosition(targetEditor, point(target.line, target.start)),
        'multi-window jump did not settle'
      );
      assertPosition(targetEditor.selection.active, target.line, target.start);
    }
    assertTextUnchanged(left, leftOriginal);
    assertTextUnchanged(right, rightOriginal);
  });
}

async function multiWindowOffFlow(leftCount: number, rightCount: number): Promise<void> {
  const leftContent = occurrenceDoc('shared', leftCount);
  const rightContent = occurrenceDoc('shared', rightCount);
  await setFlashSetting('multiWindow', false);
  try {
    await withTwoColumnDocs(leftContent, rightContent, async ({ left }) => {
      const original = left.document.getText();
      await placeCursor(left, 0, 0);
      await startFlash();
      let current = await state();
      assert.equal(current.multiWindow, false);
      await typeQuery(left, 'shared');
      current = await state();
      assertFlash(current, 'text');
      assert.equal(current.surfaces.length, 1, 'multiWindow=false keeps one surface');
      assert.equal(current.hits.length, leftCount);
      assert.ok(current.hits.every((hit) => (hit.surface ?? 0) === 0));
      assertHitSet(current, findOccurrences(leftContent, 'shared'));
      assertTextUnchanged(left, original);
    });
  } finally {
    await setFlashSetting('multiWindow', undefined);
  }
}

async function singleSurfaceFlow(kind: 'text' | 'symbol'): Promise<void> {
  if (kind === 'symbol') {
    await withFixture(async () => {
      await startFlash('lazyvimFlash.symbolFlash');
      const current = await state();
      assertFlash(current, 'symbol');
      assert.equal(current.surfaces.length, 1);
      await escape();
      assertOff(await state());
    });
    return;
  }
  await withScratch(occurrenceDoc('flash', 3), async (editor) => {
    await startFlash();
    await typeQuery(editor, 'flash');
    const current = await state();
    assertFlash(current, 'text');
    assert.equal(current.surfaces.length, 1);
    await escape();
    assertOff(await state());
  });
}

async function placementFlow(shape: QueryShape, placement: 'before' | 'after'): Promise<void> {
  const content = occurrenceDoc(shape.token, 3);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await setFlashSetting('labelPlacement', placement);
    try {
      await placeCursor(editor, 0, 0);
      await startFlash();
      let current = await state();
      assert.equal(current.labelPlacement, placement);
      await typeQuery(editor, shape.query);
      current = await state();
      assertFlash(current, 'text');
      assert.equal(current.labelPlacement, placement);
      assertHitSet(current, findOccurrences(original, shape.token));
      assert.equal(current.decorations.label, 3);

      const target = current.hits[0];
      await pressLabel(editor, target.label);
      assertOff(await state());
      assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
      assertTextUnchanged(editor, original);
    } finally {
      await setFlashSetting('labelPlacement', undefined);
    }
  });
}

async function reuseFlow(
  prefix: string,
  fullQuery: string,
  reuse: boolean,
  token = fullQuery
): Promise<void> {
  const content = occurrenceDoc(token, 6);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await setFlashSetting('labelReuse', reuse);
    try {
      await placeCursor(editor, 0, 0);
      await startFlash();
      await typeQuery(editor, prefix);
      const shortState = await state();
      assertFlash(shortState, 'text');
      assert.equal(shortState.hits.length, 6);
      const shortLabels = new Map(shortState.hits.map((hit) => [hitKey(hit), hit.label]));

      await typeQuery(editor, fullQuery.slice(prefix.length));
      const longState = await state();
      assertFlash(longState, 'text');
      assert.equal(longState.query, fullQuery);
      assertLabelsUnique(longState.hits);
      const expected = findOccurrences(content, token);
      assert.equal(longState.hits.length, Math.min(expected.length, labelCap()));
      for (const hit of longState.hits) {
        assert.ok(DEFAULT_CHARSET.includes(hit.label));
        const previous = shortLabels.get(hitKey(hit));
        if (reuse && previous !== undefined) {
          assert.equal(hit.label, previous, 'labelReuse keeps a surviving position label');
        }
      }
      await escape();
      assertOff(await state());
      assertTextUnchanged(editor, original);
    } finally {
      await setFlashSetting('labelReuse', undefined);
    }
  });
}

// ----------------------------------------------------------------- actions

async function selectAllFlow(
  shape: QueryShape,
  count: number,
  placement: CursorPlacement
): Promise<void> {
  const content = occurrenceDoc(shape.token, count);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    const entry = placementPosition(editor, placement);
    await placeCursor(editor, entry.line, entry.character);
    await startFlash();
    await typeQuery(editor, shape.query);
    const during = await state();
    assertFlash(during, 'text');
    assert.ok(during.hits.length > 0);

    await exec('lazyvimFlash.selectAllHits');
    await tick(80);
    await settleSelection(editor);

    const after = await state();
    assertOff(after);
    const expected = findOccurrences(content, shape.token);
    assert.equal(editor.selections.length, expected.length, 'one selection per hit');
    assertSelectionSet(
      editor,
      expected.map((hit) => ({
        anchor: point(hit.line, hit.start),
        active: point(hit.line, hit.end),
      }))
    );
    for (const selection of editor.selections) assert.equal(selection.isEmpty, false);
    assertTextUnchanged(editor, original);
  });
}

async function selectAllNoopFlow(kind: 'empty-query' | 'no-hits' | 'symbol'): Promise<void> {
  if (kind === 'symbol') {
    await withFixture(async (editor) => {
      const original = editor.document.getText();
      await startFlash('lazyvimFlash.symbolFlash');
      await typeQuery(editor, 'fl');
      await exec('lazyvimFlash.selectAllHits');
      await tick(60);
      const after = await state();
      assertFlash(after, 'symbol');
      assert.equal(after.query, 'fl');
      assertTextUnchanged(editor, original);
      await escape();
      assertOff(await state());
    });
    return;
  }

  await withScratch(occurrenceDoc('flash', 3), async (editor) => {
    const original = editor.document.getText();
    await startFlash();
    if (kind === 'no-hits') await typeQuery(editor, 'zz');
    await exec('lazyvimFlash.selectAllHits');
    await tick(60);
    const after = await state();
    assertFlash(after, 'text');
    assert.equal(after.query, kind === 'no-hits' ? 'zz' : '');
    assert.deepEqual(after.hits, []);
    assert.deepEqual(after.decorations, { match: 0, label: 0, prompt: 1 });
    assertTextUnchanged(editor, original);
    await escape();
    assertOff(await state());
  });
}

async function backspaceFlow(shape: QueryShape, presses: number): Promise<void> {
  const content = occurrenceDoc(shape.token, 3);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await placeCursor(editor, 0, 0);
    await startFlash();
    await typeQuery(editor, shape.query);
    for (let index = 0; index < presses; index += 1) await backspace();

    const current = await state();
    const kept = Math.max(0, shape.query.length - presses);
    const expectedQuery = shape.query.slice(0, kept);
    assert.equal(current.query, expectedQuery);
    assert.equal(current.phase, 'flash');
    assert.equal(current.mode, 'text');

    const lastUnit = expectedQuery.charCodeAt(expectedQuery.length - 1);
    const loneSurrogate =
      expectedQuery.length > 0 && lastUnit >= 0xd800 && lastUnit <= 0xdfff;
    if (expectedQuery.length === 0) {
      assert.deepEqual(current.hits, []);
      assert.deepEqual(current.decorations, { match: 0, label: 0, prompt: 1 });
    } else if (shape.jamo) {
      // Any prefix of the dubeolsik key stream still hits the token starts.
      const expected = findOccurrences(content, shape.token);
      const cap = labelCap();
      assert.equal(current.hits.length, Math.min(expected.length, cap));
      if (expected.length <= cap) assertHitSet(current, expected);
    } else if (!loneSurrogate) {
      const expected = findOccurrences(content, expectedQuery);
      const cap = labelCap();
      assert.equal(current.hits.length, Math.min(expected.length, cap));
      if (expected.length <= cap) assertHitSet(current, expected);
    }

    await escape();
    assertOff(await state());
    assertTextUnchanged(editor, original);
  });
}

async function backspaceEmptyFlow(content: string): Promise<void> {
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await startFlash();
    await backspace();
    let current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, '');
    assert.deepEqual(current.hits, []);
    await backspace();
    current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, '');
    assert.deepEqual(current.hits, []);
    assertTextUnchanged(editor, original);
    await escape();
    assertOff(await state());
  });
}

async function backspaceMissFlow(typed: string): Promise<void> {
  await withScratch(occurrenceDoc('flash', 3), async (editor) => {
    const original = editor.document.getText();
    await startFlash();
    await typeQuery(editor, typed);
    assert.deepEqual((await state()).hits, []);
    await backspace();
    const current = await state();
    assertFlash(current, 'text');
    assert.equal(current.query, typed.slice(0, -1));
    assert.deepEqual(current.hits, []);
    assertTextUnchanged(editor, original);
    await escape();
    assertOff(await state());
  });
}

async function escapeTextFlow(
  command: 'lazyvimFlash.flash' | 'lazyvimFlash.flashSelect',
  placement: CursorPlacement,
  withSelection: boolean,
  direction: Direction
): Promise<void> {
  const content = occurrenceDoc('flash', 3);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    let anchor: { line: number; character: number };
    let active: { line: number; character: number };
    if (withSelection) {
      const first = findOccurrences(content, 'flash')[0];
      anchor = direction === 'forward' ? point(first.line, first.start) : point(first.line, first.end);
      active = direction === 'forward' ? point(first.line, first.end) : point(first.line, first.start);
      await selectRange(editor, anchor.line, anchor.character, active.line, active.character);
    } else {
      const entry = placementPosition(editor, placement);
      await placeCursor(editor, entry.line, entry.character);
      anchor = point(entry.line, entry.character);
      active = anchor;
    }

    await startFlash(command);
    if (command === 'lazyvimFlash.flash' && !withSelection) {
      await typeQuery(editor, 'flash');
    }
    assert.equal((await state()).phase, 'flash');

    await escape();
    assertOff(await state());
    assertSelectionEnds(editor, anchor, active);
    assertTextUnchanged(editor, original);
  });
}

async function escapeModeFlow(
  mode: 'symbol' | 'scope' | 'line' | 'word',
  placement: CursorPlacement
): Promise<void> {
  if (mode === 'symbol' || mode === 'scope') {
    const fixtureCursor =
      placement === 'middle'
        ? mode === 'scope'
          ? point(1, 6)
          : point(9, 0)
        : mode === 'scope'
          ? point(4, 9)
          : point(3, 5);
    await withFixture(async (editor) => {
      const original = editor.document.getText();
      await placeCursor(editor, fixtureCursor.line, fixtureCursor.character);
      await startFlash(MODE_COMMANDS[mode]);
      assert.equal((await state()).phase, 'flash');
      await escape();
      assertOff(await state());
      assert.ok(await waitForEditorPosition(editor, fixtureCursor));
      assertTextUnchanged(editor, original);
    });
    return;
  }

  await withScratch('alpha beta\n  gamma delta\n\n\tepsilon zeta\n', async (editor) => {
    const original = editor.document.getText();
    const entry = placementPosition(editor, placement);
    await placeCursor(editor, entry.line, entry.character);
    await startFlash(MODE_COMMANDS[mode]);
    assert.equal((await state()).phase, 'flash');
    await escape();
    assertOff(await state());
    assert.ok(await waitForEditorPosition(editor, point(entry.line, entry.character)));
    assertTextUnchanged(editor, original);
  });
}

async function shiftLabelFlow(count: number, targets: readonly number[]): Promise<void> {
  const content = occurrenceDoc('flash', count);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await placeCursor(editor, 0, 0);
    await startFlash();
    await typeQuery(editor, 'flash');
    const before = await state();
    assert.equal(before.hits.length, count);

    const chosen = targets.map((index) => before.hits[index]);
    for (const hit of chosen) {
      assert.ok(hit);
      await typeQuery(editor, hit.label.toUpperCase());
    }

    const during = await state();
    assertFlash(during, 'text');
    assert.equal(during.query, 'flash');
    assert.deepEqual(during.hits, before.hits);
    await settleSelection(editor);
    assert.equal(editor.selections.length, 1 + chosen.length);
    for (const hit of chosen) {
      assert.ok(
        editor.selections.some(
          (selection) =>
            selection.isEmpty &&
            selection.active.line === hit.line &&
            selection.active.character === hit.start
        ),
        'Shift+label adds a cursor at the hit'
      );
    }

    await escape();
    assertOff(await state());
    assert.equal(editor.selections.length, 1 + chosen.length, 'Esc leaves added cursors');
    assertTextUnchanged(editor, original);
  });
}

async function selectionShiftLabelFlow(shape: QueryShape, count: number): Promise<void> {
  const content = occurrenceDoc(shape.token, count);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    const first = findOccurrences(content, shape.token)[0];
    const anchor = point(first.line, first.start);
    await selectRange(editor, first.line, first.start, first.line, first.end);

    await startFlash('lazyvimFlash.flashSelect');
    const initial = await state();
    assertFlash(initial, 'text');
    assert.equal(initial.query, '');
    assert.deepEqual(initial.hits, []);

    await typeQuery(editor, shape.query);
    const entered = await state();
    assertFlash(entered, 'text');
    assert.equal(entered.query, shape.query);
    assert.ok(entered.hits.length >= 3);
    const target = entered.hits.find(
      (hit) => hit.line !== anchor.line || hit.start !== anchor.character
    );
    assert.ok(target, 'selection mode has another target');

    await typeQuery(editor, target.label.toUpperCase());
    const during = await state();
    assertFlash(during, 'text');
    assert.equal(during.query, shape.query);
    await settleSelection(editor);
    assert.equal(editor.selections.length, 2);
    const added = editor.selections.find(
      (selection) =>
        selection.isEmpty &&
        selection.active.line === target.line &&
        selection.active.character === target.start
    );
    assert.ok(added, 'Shift+label adds an empty cursor in selection mode');

    await escape();
    assertOff(await state());
    assertTextUnchanged(editor, original);
  });
}

async function enterTextFlow(count: number, placement: CursorPlacement): Promise<void> {
  const content = occurrenceDoc('flash', count);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    const entry = placementPosition(editor, placement);
    await placeCursor(editor, entry.line, entry.character);
    await startFlash();
    await typeQuery(editor, 'flash');
    const during = await state();
    assert.ok(during.hits.length > 0);
    const target = during.hits[0];

    await enter();
    assertOff(await state());
    assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
    assertPosition(editor.selection.active, target.line, target.start);
    assert.equal(editor.selection.isEmpty, true);
    assertTextUnchanged(editor, original);
  });
}

async function enterNoopFlow(kind: 'empty-query' | 'no-hits'): Promise<void> {
  await withScratch(occurrenceDoc('flash', 3), async (editor) => {
    const original = editor.document.getText();
    await startFlash();
    if (kind === 'no-hits') await typeQuery(editor, 'zz');
    await enter();
    const after = await state();
    assertFlash(after, 'text');
    assert.equal(after.query, kind === 'no-hits' ? 'zz' : '');
    assert.deepEqual(after.hits, []);
    assertTextUnchanged(editor, original);
    await escape();
    assertOff(await state());
  });
}

async function enterModeFlow(
  mode: 'symbol' | 'line' | 'word',
  placement: CursorPlacement
): Promise<void> {
  const content = 'alpha beta_gamma\n  gamma delta42\n\n\tepsilon zeta\n';
  if (mode === 'symbol') {
    const cursor = placement === 'start' ? point(3, 5) : point(9, 0);
    await withFixture(async (editor) => {
      const original = editor.document.getText();
      await placeCursor(editor, cursor.line, cursor.character);
      await startFlash('lazyvimFlash.symbolFlash');
      const during = await state();
      assert.ok(during.hits.length > 0);
      const target = during.hits[0];
      await enter();
      assertOff(await state());
      assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
      assert.equal(editor.selection.isEmpty, true);
      assertTextUnchanged(editor, original);
    });
    return;
  }

  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    const entry = placementPosition(editor, placement);
    await placeCursor(editor, entry.line, entry.character);
    await startFlash(MODE_COMMANDS[mode]);
    const during = await state();
    assert.equal(during.phase, 'flash');
    assert.ok(during.hits.length > 0);
    const target = during.hits[0];
    await enter();
    assertOff(await state());
    assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
    assert.equal(editor.selection.isEmpty, true);
    assertTextUnchanged(editor, original);
  });
}

async function decorationsClearedFlow(mode: 'text' | 'line' | 'word'): Promise<void> {
  const content = 'alpha beta\n  gamma delta\n\n\tepsilon zeta\n';
  if (mode === 'text') {
    await withScratch(occurrenceDoc('flash', 3), async (editor) => {
      const original = editor.document.getText();
      await startFlash();
      await typeQuery(editor, 'flash');
      const during = await state();
      assert.equal(during.decorations.match, 3);
      assert.equal(during.decorations.label, 3);
      assert.equal(during.decorations.prompt, 1);
      await escape();
      const after = await state();
      assertOff(after);
      assert.ok(after.statusText.includes('FLASH'));
      assertTextUnchanged(editor, original);
    });
    return;
  }
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await startFlash(MODE_COMMANDS[mode]);
    const during = await state();
    assert.ok(during.hits.length > 0);
    assert.ok(during.decorations.label > 0);
    await escape();
    const after = await state();
    assertOff(after);
    assert.ok(after.statusText.includes('FLASH'));
    assertTextUnchanged(editor, original);
  });
}

async function editorChangeFlow(mode: 'text' | 'line' | 'word'): Promise<void> {
  await withScratch(occurrenceDoc('flash', 3), async (editor) => {
    const original = editor.document.getText();
    await startFlash(MODE_COMMANDS[mode]);
    if (mode === 'text') await typeQuery(editor, 'flash');
    assert.equal((await state()).phase, 'flash');

    await openCaseDoc('second document\n');
    await tick(100);

    const after = await state();
    assertOff(after);
    assert.ok(after.statusText.includes('FLASH'));
    assertTextUnchanged(editor, original);
  });
}

async function documentChangeFlow(mode: 'text' | 'line' | 'word'): Promise<void> {
  await withScratch(occurrenceDoc('flash', 3), async (editor) => {
    const original = editor.document.getText();
    await startFlash(MODE_COMMANDS[mode]);
    if (mode === 'text') await typeQuery(editor, 'flash');
    assert.equal((await state()).phase, 'flash');

    await editor.edit((builder) => builder.insert(new vscode.Position(0, 0), 'X'));
    await tick(100);
    const after = await state();
    assertOff(after);
    assert.ok(editor.document.getText().startsWith('X'));

    await exec('undo');
    await tick(80);
    await exec('workbench.action.files.revert').catch(() => undefined);
    await tick(60);
    assert.equal(editor.document.getText(), original);
  });
}

async function multiWindowCleanupFlow(action: 'jump' | 'escape'): Promise<void> {
  const leftContent = occurrenceDoc('shared', 1);
  const rightContent = occurrenceDoc('shared', 1);
  await withTwoColumnDocs(leftContent, rightContent, async ({ left, right, rightUri }) => {
    const leftOriginal = left.document.getText();
    const rightOriginal = right.document.getText();
    await placeCursor(left, 0, 0);
    await startFlash();
    await typeQuery(left, 'shared');
    const during = await waitForState((candidate) => candidate.surfaces.length === 2, 4000);
    assert.equal(during.surfaces.length, 2);

    if (action === 'jump') {
      const target = during.hits.find((hit) => hit.surface === 1);
      assert.ok(target);
      await pressLabel(left, target.label);
      await waitForActiveDocument(rightUri);
    } else {
      await escape();
    }

    const after = await state();
    assertOff(after);
    assert.ok(after.statusText.includes('FLASH'));
    assertTextUnchanged(left, leftOriginal);
    assertTextUnchanged(right, rightOriginal);
  });
}

// ------------------------------------------------------- Korean / Unicode

async function emojiBackspaceFlow(presses: number): Promise<void> {
  const content = occurrenceDoc('🚀', 3);
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await placeCursor(editor, 0, 0);
    await startFlash();
    await typeQuery(editor, '🚀');
    assert.equal((await state()).hits.length, 3);
    for (let index = 0; index < presses; index += 1) await backspace();

    const current = await state();
    assert.equal(current.phase, 'flash');
    assert.equal(current.mode, 'text');
    if (presses >= 2) {
      assert.equal(current.query, '');
      assert.deepEqual(current.hits, []);
      assert.deepEqual(current.decorations, { match: 0, label: 0, prompt: 1 });
    } else {
      assert.equal(current.query.length, 1, 'a surrogate pair loses one UTF-16 unit');
    }
    assertTextUnchanged(editor, original);
    await escape();
    assertOff(await state());
  });
}

async function unicodeLineHintFlow(action: 'jump' | 'enter'): Promise<void> {
  const content = '  한글 줄\n\t플래시 검색\n';
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await placeCursor(editor, 0, 0);
    await startFlash('lazyvimFlash.lineHints');
    const current = await state();
    assertFlash(current, 'line');
    const expected = lineStartPositions(content);
    assertHitSet(current, expected);
    assert.deepEqual(
      expected.map((hit) => [hit.line, hit.start]),
      [
        [0, 2],
        [1, 1],
      ]
    );
    const target = current.hits[0];
    if (action === 'jump') await pressLabel(editor, target.label);
    else await enter();
    assertOff(await state());
    assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
    assertTextUnchanged(editor, original);
  });
}

async function unicodeWordHintFlow(action: 'jump' | 'enter'): Promise<void> {
  const content = '  한글단어 플래시\n\t검색_test 🚀\n';
  await withScratch(content, async (editor) => {
    const original = editor.document.getText();
    await placeCursor(editor, 0, 0);
    await startFlash('lazyvimFlash.wordHints');
    const current = await state();
    assertFlash(current, 'word');
    assertHitSet(current, wordStartPositions(content));
    const target = current.hits[0];
    if (action === 'jump') await pressLabel(editor, target.label);
    else await enter();
    assertOff(await state());
    assert.ok(await waitForEditorPosition(editor, point(target.line, target.start)));
    assertTextUnchanged(editor, original);
  });
}

// --------------------------------------------------------------------------

describe('matrix', () => {
  // ---- A: text query / jump matrix --------------------------------------
  // 7 shapes × 8 counts × 3 cursor placements = 168
  // + 7 shapes × 2 selection directions        = 14  -> 182
  {
    let index = 0;
    const register = (name: string, fn: TestFn): void => {
      index += 1;
      it(`[TXT-${String(index).padStart(3, '0')}] ${name}`, fn, { tags: ['matrix'] });
    };
    for (const shape of SHAPES) {
      for (const count of OCCURRENCE_COUNTS) {
        for (const placement of CURSOR_PLACEMENTS) {
          register(`${shape.id} x${count} cursor ${placement}`, () =>
            textQueryFlow(shape, count, placement)
          );
        }
      }
    }
    for (const shape of SHAPES) {
      for (const direction of DIRECTIONS) {
        register(`${shape.id} ${direction} selection jump`, () =>
          textSelectionFlow(shape, direction)
        );
      }
    }
  }

  // ---- B: selection entry / selection mode / origin return ---------------
  // entry 14 + multi-line 4 + non-printable 3 + empty 3
  // + selection mode 21 + 14
  // + origin 7 + 4 + 3 + 2 + 2 + 2 = 79
  {
    let index = 0;
    const register = (name: string, fn: TestFn): void => {
      index += 1;
      it(`[SEL-${String(index).padStart(3, '0')}] ${name}`, fn, { tags: ['matrix'] });
    };
    for (const shape of SHAPES) {
      for (const direction of DIRECTIONS) {
        register(`selection entry ${shape.id} ${direction}`, () =>
          selectionEntryFlow(shape, direction)
        );
      }
    }
    const multiLineDocs = [
      'alpha beta\ngamma delta\n',
      '한글 줄\n플래시 검색\n',
      '🚀 first\n🎯 second\n',
      'const a = 1;\nconst b = 2;\n',
    ];
    multiLineDocs.forEach((content, docIndex) => {
      register(`multi-line selection ${docIndex}`, () => multiLineSelectionFlow(content));
    });
    register('tab selection starts empty', () =>
      nonPrintableSelectionFlow('a\tb cd\n', 0, 3)
    );
    register('NUL selection starts empty', () =>
      nonPrintableSelectionFlow('x\u0000y z\n', 0, 3)
    );
    register('control char selection starts empty', () =>
      nonPrintableSelectionFlow('p\u0007q r\n', 0, 3)
    );
    for (const placement of CURSOR_PLACEMENTS) {
      register(`empty selection ${placement}`, () => emptySelectionFlow(placement));
    }
    for (const shape of SHAPES) {
      for (const placement of CURSOR_PLACEMENTS) {
        register(`selection mode ${shape.id} cursor ${placement}`, () =>
          selectionModeFlow(shape, placement, false, 'forward')
        );
      }
    }
    for (const shape of SHAPES) {
      for (const direction of DIRECTIONS) {
        register(`selection mode ${shape.id} ${direction} selection`, () =>
          selectionModeFlow(shape, 'start', true, direction)
        );
      }
    }
    for (const shape of SHAPES) {
      register(`origin return ${shape.id}`, () => originTextFlow(shape));
    }
    for (const mode of ['symbol', 'scope', 'line', 'word'] as const) {
      register(`origin return after ${mode} jump`, () => originModeFlow(mode));
    }
    for (const shape of [SHAPES[0], SHAPES[4], SHAPES[5]]) {
      register(`origin two-level ${shape.id}`, () => originTwoLevelFlow(shape));
    }
    register('origin restores two cursors 0', () => originMultiCursorFlow(0));
    register('origin restores two cursors 1', () => originMultiCursorFlow(1));
    register('empty history is a no-op 0', () => emptyHistoryFlow(0));
    register('empty history is a no-op 1', () => emptyHistoryFlow(1));
    register('cancel keeps history flash', () => cancelKeepsHistoryFlow(SHAPES[0]));
    register('cancel keeps history korean', () => cancelKeepsHistoryFlow(SHAPES[5]));
  }

  // ---- C: line / word hints ---------------------------------------------
  // line 18 + 4 + 4 + 3 + 3 = 32
  // word 18 + 4 + 4 + 3 + 3 = 32  -> 64
  {
    let index = 0;
    const register = (name: string, fn: TestFn): void => {
      index += 1;
      it(`[HNT-${String(index).padStart(3, '0')}] ${name}`, fn, { tags: ['matrix'] });
    };
    const lineDocs = [
      "const MIXED = 'alpha\n  bravo\n\n\tcharlie\ndelta\n",
      '  한글 줄\n\t🚀 이모지\n emoji\n',
      numberedLines(30),
      '',
      '   \n\t\n  \n',
      'a\n b\n\tc\n',
    ];
    lineDocs.forEach((content, docIndex) => {
      for (const placement of CURSOR_PLACEMENTS) {
        register(`line hints doc${docIndex} ${placement} jump`, () =>
          lineHintFlow(content, placement, 'jump')
        );
      }
    });
    for (const docIndex of [0, 1, 5, 3]) {
      register(`line hints doc${docIndex} enter`, () =>
        lineHintFlow(lineDocs[docIndex], 'middle', 'enter')
      );
    }
    for (const docIndex of [0, 2, 4, 5]) {
      register(`line hints doc${docIndex} escape`, () =>
        lineHintFlow(lineDocs[docIndex], 'start', 'escape')
      );
    }
    for (const docIndex of [0, 1, 5]) {
      register(`line hints doc${docIndex} ignores printable`, () =>
        lineHintFlow(lineDocs[docIndex], 'middle', 'ignore')
      );
    }
    for (const docIndex of [0, 1, 4]) {
      register(`line hints doc${docIndex} backspace no-op`, () =>
        lineHintFlow(lineDocs[docIndex], 'end', 'backspace')
      );
    }

    const wordDocs = [
      'alpha beta_gamma delta42\n  한글단어 test\n\nx_y z9\n',
      '🚀 이모지 test\n  foo_bar 42baz\n',
      twoWordLines(20),
      '',
      '   \n\t\n',
      'café résumé\n  under_score\n',
    ];
    wordDocs.forEach((content, docIndex) => {
      for (const placement of CURSOR_PLACEMENTS) {
        register(`word hints doc${docIndex} ${placement} jump`, () =>
          wordHintFlow(content, placement, 'jump')
        );
      }
    });
    for (const docIndex of [0, 1, 5, 3]) {
      register(`word hints doc${docIndex} enter`, () =>
        wordHintFlow(wordDocs[docIndex], 'middle', 'enter')
      );
    }
    for (const docIndex of [0, 2, 4, 5]) {
      register(`word hints doc${docIndex} escape`, () =>
        wordHintFlow(wordDocs[docIndex], 'start', 'escape')
      );
    }
    for (const docIndex of [0, 1, 5]) {
      register(`word hints doc${docIndex} ignores printable`, () =>
        wordHintFlow(wordDocs[docIndex], 'middle', 'ignore')
      );
    }
    for (const docIndex of [0, 1, 4]) {
      register(`word hints doc${docIndex} backspace no-op`, () =>
        wordHintFlow(wordDocs[docIndex], 'end', 'backspace')
      );
    }
  }

  // ---- D: symbols / scopes ----------------------------------------------
  // symbol 18 + 8 + 6 + 3 + 3 + 2 = 40
  // scope  15 + 3 + 2              = 20  -> 60
  {
    let index = 0;
    const register = (name: string, fn: TestFn): void => {
      index += 1;
      it(`[SYM-${String(index).padStart(3, '0')}] ${name}`, fn, { tags: ['matrix'] });
    };
    const symbolQueries = ['', 'fl', 'flash', 'fuzzy', 'jump', 'message'];
    for (const query of symbolQueries) {
      for (const placement of CURSOR_PLACEMENTS) {
        register(`symbol ${query || 'all'} ${placement} jump`, () =>
          symbolFlow(query, placement, 'jump')
        );
      }
    }
    for (const query of ['', 'fl', 'jump', 'fuzzy']) {
      for (const placement of ['start', 'middle'] as const) {
        register(`symbol ${query || 'all'} ${placement} enter`, () =>
          symbolFlow(query, placement, 'enter')
        );
      }
    }
    for (const query of ['fl', 'jump', 'message']) {
      for (const placement of ['start', 'end'] as const) {
        register(`symbol ${query} ${placement} uppercase-label jump`, () =>
          symbolFlow(query, placement, 'shift')
        );
      }
    }
    for (const placement of CURSOR_PLACEMENTS) {
      register(`symbol flashJump ${placement} named jump`, () =>
        symbolNamedFlow('flashJump', placement)
      );
    }
    const noSymbolDocs = ['', 'plain text only\n', 'one-line document\n'];
    noSymbolDocs.forEach((content, docIndex) => {
      register(`symbol no provider doc${docIndex}`, () => symbolNoProviderFlow(content));
    });
    for (const placement of ['start', 'end'] as const) {
      register(`symbol zero matches ${placement}`, () => symbolFlow('qq', placement, 'jump'));
    }

    const scopePositions = [
      point(1, 6),
      point(2, 6),
      point(3, 10),
      point(4, 2),
      point(5, 0),
    ];
    for (const position of scopePositions) {
      for (const action of ['jump', 'enter', 'escape'] as const) {
        register(`scope ${position.line}:${position.character} ${action}`, () =>
          scopeFlow(position, action)
        );
      }
    }
    for (const action of ['jump', 'enter', 'order'] as const) {
      register(`scope innermost identifier ${action}`, () => scopeExactFlow(action));
    }
    register('scope empty document jump', () => scopeEmptyFlow());
    register('scope empty document escape', async () => {
      await withScratch('', async (editor) => {
        await startFlash('lazyvimFlash.scopeFlash');
        await escape();
        assertOff(await state());
        assertTextUnchanged(editor, editor.document.getText());
      });
    });
  }

  // ---- E: auto-scroll / multi-window / placement / reuse ----------------
  // 9 + 9 + 2 + 9 + 4 + 2 + 14 + 14 = 63
  {
    let index = 0;
    const register = (name: string, fn: TestFn): void => {
      index += 1;
      it(`[AUTO-${String(index).padStart(3, '0')}] ${name}`, fn, { tags: ['matrix'] });
    };
    const autoTokens = [
      { token: 'needle', query: 'needle' },
      { token: '한글', query: 'gksrmf' },
      { token: '🚀', query: '🚀' },
    ] as const;
    const hitLines = [55, 75, 95];
    for (const { token, query } of autoTokens) {
      for (const hitLine of hitLines) {
        register(`auto-scroll ${token} line${hitLine}`, () =>
          autoScrollFlow(token, query, hitLine, true)
        );
      }
    }
    for (const { token, query } of autoTokens) {
      for (const hitLine of hitLines) {
        register(`no auto-scroll ${token} line${hitLine}`, () =>
          autoScrollFlow(token, query, hitLine, false)
        );
      }
    }
    register('defaults on scratch', () => defaultsFlow(false));
    register('defaults on fixture', () => defaultsFlow(true));

    const windowPairs = [
      [2, 2],
      [1, 3],
      [3, 1],
    ] as const;
    for (const [leftCount, rightCount] of windowPairs) {
      for (const action of ['surface0', 'surface1', 'none'] as const) {
        register(`multi-window ${leftCount}+${rightCount} ${action}`, () =>
          multiWindowFlow(leftCount, rightCount, action)
        );
      }
    }
    register('multi-window disabled 1+3', () => multiWindowOffFlow(1, 3));
    register('multi-window disabled 2+2', () => multiWindowOffFlow(2, 2));
    register('multi-window disabled 3+1', () => multiWindowOffFlow(3, 1));
    register('multi-window disabled 1+1', () => multiWindowOffFlow(1, 1));
    register('single surface text', () => singleSurfaceFlow('text'));
    register('single surface symbol', () => singleSurfaceFlow('symbol'));

    for (const placement of ['before', 'after'] as const) {
      for (const shape of SHAPES) {
        register(`label placement ${placement} ${shape.id}`, () =>
          placementFlow(shape, placement)
        );
      }
    }

    const reuseCases: ReadonlyArray<{ prefix: string; query: string; token?: string }> = [
      { prefix: 'fl', query: 'flash' },
      { prefix: 'FL', query: 'FLASH' },
      { prefix: 'Fl', query: 'FlAsH' },
      { prefix: 'v4', query: 'v41' },
      { prefix: 'm.', query: 'm.fx' },
      { prefix: 'caf', query: 'café' },
      { prefix: 'gks', query: 'gksrmf', token: '한글' },
    ];
    for (const { prefix, query, token } of reuseCases) {
      register(`label reuse on ${query}`, () => reuseFlow(prefix, query, true, token));
      register(`label reuse off ${query}`, () => reuseFlow(prefix, query, false, token));
    }
  }

  // ---- F: select-all / backspace / escape / shift / enter / cleanup -----
  // 14 + 3 + 18 + 15 + 6 + 4 + 12 + 11 = 83
  {
    let index = 0;
    const register = (name: string, fn: TestFn): void => {
      index += 1;
      it(`[ACT-${String(index).padStart(3, '0')}] ${name}`, fn, { tags: ['matrix'] });
    };
    for (const shape of SHAPES) {
      register(`select-all ${shape.id} x3`, () => selectAllFlow(shape, 3, 'start'));
    }
    for (const count of [1, 2, 6, 10]) {
      register(`select-all lower x${count}`, () => selectAllFlow(SHAPES[0], count, 'middle'));
    }
    for (const placement of CURSOR_PLACEMENTS) {
      register(`select-all lower x6 cursor ${placement}`, () =>
        selectAllFlow(SHAPES[0], 6, placement)
      );
    }
    register('select-all empty query no-op', () => selectAllNoopFlow('empty-query'));
    register('select-all no hits no-op', () => selectAllNoopFlow('no-hits'));
    register('select-all symbol mode no-op', () => selectAllNoopFlow('symbol'));

    for (const shape of SHAPES) {
      register(`backspace once ${shape.id}`, () => backspaceFlow(shape, 1));
      register(`backspace twice ${shape.id}`, () => backspaceFlow(shape, 2));
    }
    register('backspace on empty query keeps flash 0', () =>
      backspaceEmptyFlow(occurrenceDoc('flash', 3))
    );
    register('backspace on empty query keeps flash 1', () => backspaceEmptyFlow(''));
    register('backspace with zero hits 0', () => backspaceMissFlow('zz'));
    register('backspace with zero hits 1', () => backspaceMissFlow('qq'));

    for (const placement of CURSOR_PLACEMENTS) {
      register(`escape text ${placement}`, () =>
        escapeTextFlow('lazyvimFlash.flash', placement, false, 'forward')
      );
    }
    for (const direction of DIRECTIONS) {
      register(`escape text ${direction} selection`, () =>
        escapeTextFlow('lazyvimFlash.flash', 'start', true, direction)
      );
    }
    register('escape selection mode empty cursor', () =>
      escapeTextFlow('lazyvimFlash.flashSelect', 'middle', false, 'forward')
    );
    register('escape selection mode selection', () =>
      escapeTextFlow('lazyvimFlash.flashSelect', 'start', true, 'forward')
    );
    for (const mode of ['symbol', 'scope', 'line', 'word'] as const) {
      for (const placement of ['start', 'middle'] as const) {
        register(`escape ${mode} ${placement}`, () => escapeModeFlow(mode, placement));
      }
    }

    const shiftCases = [
      [3, [1]],
      [3, [1, 2]],
      [6, [1]],
      [6, [1, 2]],
      [10, [1]],
      [10, [2, 3]],
    ] as const;
    for (const [count, targets] of shiftCases) {
      register(`shift-label x${count} targets ${targets.join(',')}`, () =>
        shiftLabelFlow(count, targets)
      );
    }
    for (const shape of [SHAPES[0], SHAPES[5], SHAPES[2], SHAPES[6]]) {
      register(`selection-mode shift-label ${shape.id}`, () =>
        selectionShiftLabelFlow(shape, 3)
      );
    }

    for (const count of [3, 6]) {
      for (const placement of ['start', 'end'] as const) {
        register(`enter nearest x${count} ${placement}`, () => enterTextFlow(count, placement));
      }
    }
    register('enter empty query no-op', () => enterNoopFlow('empty-query'));
    register('enter zero hits no-op', () => enterNoopFlow('no-hits'));
    for (const mode of ['symbol', 'line', 'word'] as const) {
      for (const placement of ['start', 'middle'] as const) {
        register(`enter ${mode} nearest ${placement}`, () => enterModeFlow(mode, placement));
      }
    }
    for (const mode of ['text', 'line', 'word'] as const) {
      register(`decorations cleared ${mode}`, () => decorationsClearedFlow(mode));
    }
    for (const mode of ['text', 'line', 'word'] as const) {
      register(`editor change cancels ${mode}`, () => editorChangeFlow(mode));
    }
    for (const mode of ['text', 'line', 'word'] as const) {
      register(`document change cancels ${mode}`, () => documentChangeFlow(mode));
    }
    register('multi-window cleanup after jump', () => multiWindowCleanupFlow('jump'));
    register('multi-window cleanup after escape', () => multiWindowCleanupFlow('escape'));
  }

  // ---- G: Korean / Unicode ----------------------------------------------
  // 5 shapes × 4 counts × 3 placements = 60
  // + emoji backspace 2 + selection entry 2 + line 2 + word 2 = 68
  {
    let index = 0;
    const register = (name: string, fn: TestFn): void => {
      index += 1;
      it(`[UNI-${String(index).padStart(3, '0')}] ${name}`, fn, { tags: ['matrix'] });
    };
    for (const shape of UNICODE_SHAPES) {
      for (const count of [1, 3, 6, 10] as const) {
        for (const placement of CURSOR_PLACEMENTS) {
          register(`${shape.id} x${count} cursor ${placement}`, () =>
            textQueryFlow(shape, count, placement)
          );
        }
      }
    }
    register('emoji query loses one UTF-16 unit', () => emojiBackspaceFlow(1));
    register('emoji query backspace twice empties', () => emojiBackspaceFlow(2));
    register('korean selection entry 한글', () =>
      selectionEntryFlow(UNICODE_SHAPES[0], 'forward')
    );
    register('korean selection entry 플래시 backward', () =>
      selectionEntryFlow(UNICODE_SHAPES[1], 'backward')
    );
    register('korean line hint jump', () => unicodeLineHintFlow('jump'));
    register('korean line hint enter', () => unicodeLineHintFlow('enter'));
    register('korean word hint jump', () => unicodeWordHintFlow('jump'));
    register('korean word hint enter', () => unicodeWordHintFlow('enter'));
  }
});

// -------------------------------------------------------- block selections

describe('block selections', () => {
  it('two selections start empty with Alt+F', async () => {
    const content = 'alpha one\nbravo two\ncharlie three\n';
    await withScratch(content, async (editor) => {
      const original = editor.document.getText();
      editor.selections = [
        new vscode.Selection(0, 0, 0, 5),
        new vscode.Selection(1, 0, 1, 5),
      ];
      await settleSelection(editor);
      await startFlash();

      const current = await state();
      assertFlash(current, 'text');
      assert.equal(current.query, '', 'more than one selection must start empty');
      assert.deepEqual(current.hits, []);
      assert.deepEqual(current.decorations, { match: 0, label: 0, prompt: 1 });

      await escape();
      assertOff(await state());
      assertTextUnchanged(editor, original);
    });
  });

  it('three-line block starts empty with Alt+F', async () => {
    const content = 'aaaaaa\nbbbbbb\ncccccc\n';
    await withScratch(content, async (editor) => {
      const original = editor.document.getText();
      editor.selections = [0, 1, 2].map(
        (line) => new vscode.Selection(line, 2, line, 6)
      );
      await settleSelection(editor);
      await startFlash();

      let current = await state();
      assertFlash(current, 'text');
      assert.equal(current.query, '', 'a three-line block must start empty');
      assert.deepEqual(current.hits, []);

      await typeQuery(editor, 'q');
      current = await state();
      assertFlash(current, 'text');
      assert.equal(current.query, 'q', 'the first keystroke must extend the query');
      assert.deepEqual(current.hits, []);

      await escape();
      assertOff(await state());
      assertTextUnchanged(editor, original);
    });
  });

  it('three-line block anchors Alt+S at the primary cursor', async () => {
    const content = 'aaaaaa flash\nbbbbbb flash\ncccccc flash\n';
    await withScratch(content, async (editor) => {
      const original = editor.document.getText();
      editor.selections = [0, 1, 2].map(
        (line) => new vscode.Selection(line, 2, line, 6)
      );
      await settleSelection(editor);
      const primaryActive = editor.selection.active;
      await startFlash('lazyvimFlash.flashSelect');

      let current = await state();
      assertFlash(current, 'text');
      assert.equal(current.query, '', 'a three-line block must start empty');
      assert.deepEqual(current.hits, []);

      await typeQuery(editor, 'flash');
      current = await state();
      assert.equal(current.query, 'flash');

      const target = current.hits[current.hits.length - 1];
      assert.ok(target, 'three flash occurrences are labeled');
      await pressLabel(editor, target.label);
      assertOff(await state());
      assert.ok(
        await waitForSelection(editor, primaryActive, point(target.line, target.start)),
        'selection-mode jump did not extend from the primary cursor'
      );
      assert.equal(editor.selections.length, 1);
      assert.equal(editor.selection.anchor.line, primaryActive.line);
      assert.equal(editor.selection.anchor.character, primaryActive.character);
      assert.equal(editor.selection.active.line, target.line);
      assert.equal(editor.selection.active.character, target.start);
      assertTextUnchanged(editor, original);
    });
  });

  it('single-line selection starts empty', () =>
    selectionEntryFlow(SHAPES[0], 'forward'));

  it('multi-cursor empty selections start empty with Alt+F', async () => {
    const content = 'flash one\nflash two\n';
    await withScratch(content, async (editor) => {
      const original = editor.document.getText();
      editor.selections = [
        new vscode.Selection(0, 0, 0, 0),
        new vscode.Selection(1, 0, 1, 0),
      ];
      await settleSelection(editor);
      await startFlash();

      const current = await state();
      assertFlash(current, 'text');
      assert.equal(current.query, '', 'empty selections stay empty');
      assert.deepEqual(current.hits, []);

      await escape();
      assertOff(await state());
      assertTextUnchanged(editor, original);
    });
  });
});
