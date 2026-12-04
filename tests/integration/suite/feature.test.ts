import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { describe, it } from './harness';
import type { DebugState } from '../../../src/shared';
import {
  assertPosition,
  assertPristine,
  backspace,
  debugState,
  enter,
  enterNav,
  ensureOff,
  escape,
  exec,
  freshFixture,
  lineText,
  press,
  setCursor,
  settleSelection,
  tick,
  toggleNav,
  typeText,
} from './helpers';

const ZERO_DECORATIONS = { match: 0, label: 0, charHint: 0, prompt: 0 } as const;

function assertNoDecorations(state: DebugState): void {
  assert.deepEqual(state.decorations, ZERO_DECORATIONS);
}

describe('feature', () => {
  it('activate + status bar shows NAV', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    const state = await enterNav(editor);
    assert.equal(state.phase, 'nav');
    assert.equal(state.navMode, true);
    assert.match(state.statusText, /NAV/);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('flash opens with an empty query and no hits', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 's');

    const state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.searchMode, 'exact');
    assert.equal(state.navMode, true);
    assert.equal(state.query, '');
    assert.deepEqual(state.hits, []);

    await escape();
    assert.equal((await debugState()).phase, 'nav');

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('exact query labels every hit, nearest first', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 's');
    await press(editor, 'f');
    await press(editor, 'l');
    await press(editor, 'a');
    await press(editor, 's');
    await press(editor, 'h');

    const state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.searchMode, 'exact');
    assert.equal(state.query, 'flash');
    assert.equal(state.hits.length, 6);
    for (const hit of state.hits) {
      assert.equal(hit.text, 'flash');
    }
    const firstFlash = lineText(editor, 0).indexOf('flash');
    assert.ok(firstFlash >= 0, 'fixture line 0 must contain flash');
    assert.equal(state.hits[0].line, 0);
    assert.equal(state.hits[0].start, firstFlash);
    assert.deepEqual(
      state.hits.map((hit) => hit.label),
      ['a', 's', 'd', 'f', 'g', 'h']
    );
    assert.deepEqual(state.decorations, {
      match: 6,
      label: 6,
      charHint: 0,
      prompt: 1,
    });
    assert.match(state.statusText, /s: flash/);
    assert.match(state.statusText, /· 6/);

    await escape();
    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('label jump moves the cursor and clears flash decorations', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 's');
    await typeText(editor, 'flash');
    const before = await debugState();
    assert.equal(before.hits.length, 6);

    await typeText(editor, before.hits[0].label);

    const state = await debugState();
    assert.equal(editor.selection.isEmpty, true);
    const firstFlash = lineText(editor, 0).indexOf('flash');
    assertPosition(editor.selection.active, 0, firstFlash);
    assert.equal(state.phase, 'nav');
    assertNoDecorations(state);
    assert.match(state.statusText, /NAV/);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('Enter jumps to the nearest hit', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 's');
    await typeText(editor, 'flash');
    await enter();

    const state = await debugState();
    const firstFlash = lineText(editor, 0).indexOf('flash');
    assertPosition(editor.selection.active, 0, firstFlash);
    assert.equal(state.phase, 'nav');

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('Backspace shrinks the query', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 's');
    await typeText(editor, 'fla');

    let state = await debugState();
    assert.equal(state.query, 'fla');
    assert.equal(state.hits.length, 7);

    await backspace();
    state = await debugState();
    assert.equal(state.query, 'fl');

    await backspace();
    state = await debugState();
    assert.equal(state.query, 'f');
    assert.equal(state.query.includes('a'), false);

    await escape();
    assert.equal((await debugState()).phase, 'nav');

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('nav Backspace moves left and collapses selections without editing', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    setCursor(editor, 2, 0);
    await tick();

    await exec('lazyvimFlash.navBackspace');
    await tick();
    await settleSelection(editor);

    assertPosition(editor.selection.active, 2, 0);
    assert.equal(editor.document.getText(), originalText);
    assert.equal(editor.document.isDirty, false);

    // A non-zero column moves left by one.
    await press(editor, 'l');
    await press(editor, 'l');
    await press(editor, 'l');
    assertPosition(editor.selection.active, 2, 3);

    await exec('lazyvimFlash.navBackspace');
    await tick();
    await settleSelection(editor);

    assertPosition(editor.selection.active, 2, 2);

    // A non-empty nav selection collapses to the cursor.
    await tick(150); // let the nav quiet window elapse before an external move
    editor.selection = new vscode.Selection(
      new vscode.Position(2, 0),
      new vscode.Position(2, 3)
    );
    await settleSelection(editor);

    await exec('lazyvimFlash.navBackspace');
    await tick();
    await settleSelection(editor);

    assertPosition(editor.selection.anchor, 2, 2);
    assertPosition(editor.selection.active, 2, 2);
    assert.equal(editor.selection.isEmpty, true);
    assert.equal(editor.document.getText(), originalText);
    assert.equal(editor.document.isDirty, false);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('smart case: Flash misses, flash hits six', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 's');
    let typedQuery = '';
    for (const character of 'Flash') {
      typedQuery += character;
      await press(editor, character);
      const typed = await debugState();
      assert.equal(typed.query, typedQuery);
      assert.equal(typed.hits.length, 0);
      assert.equal(editor.selections.length, 1);
    }
    let state = await debugState();
    assert.equal(state.query, 'Flash');
    assert.equal(state.hits.length, 0);

    await escape();
    await press(editor, 's');
    await typeText(editor, 'flash');
    state = await debugState();
    assert.equal(state.hits.length, 6);

    await escape();
    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('uppercase query characters extend instead of adding a cursor', async () => {
    const content = 'FlaS FlaA FlaF FlaG FlaH FlaJ FlaK Fla';
    const document = await vscode.workspace.openTextDocument({
      content,
      language: 'plaintext',
    });
    const editor = await vscode.window.showTextDocument(document, {
      preview: false,
      preserveFocus: false,
    });
    await tick();

    await enterNav(editor);
    await press(editor, 's');
    for (const character of 'Fla') await press(editor, character);

    let state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.query, 'Fla');
    assert.equal(state.hits.length, 8);
    assert.ok(
      state.hits.some((hit) => hit.label === 's'),
      'label s must be assigned to one of the eight hits'
    );

    // Uppercase S matches label s, but `FlaS` is a real case-sensitive hit,
    // so it must extend the query rather than add a cursor.
    await press(editor, 'S');
    state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.query, 'FlaS');
    assert.equal(state.hits.length, 1);
    assert.equal(state.hits[0].text, 'FlaS');
    assert.equal(editor.selections.length, 1);

    await escape();
    assert.equal((await debugState()).phase, 'nav');
    assert.equal(document.uri.scheme, 'untitled');
    assert.equal(document.getText(), content, 'the scratch document was edited');

    // Close without saving: discard the untitled buffer, never a file write.
    const scratchUri = document.uri.toString();
    await exec('workbench.action.revertAndCloseActiveEditor');
    await tick();
    assert.notEqual(vscode.window.activeTextEditor?.document.uri.toString(), scratchUri);
  });

  it('Korean query matches three 한글 occurrences', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 's');
    await typeText(editor, '한글');

    const state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.hits.length, 3);
    for (const hit of state.hits) {
      assert.equal(hit.text, '한글');
    }
    assert.match(state.statusText, /한글/);

    const koreanLine = 6;
    const expectedStart = lineText(editor, koreanLine).indexOf('한글');
    assert.ok(expectedStart >= 0, 'fixture line 6 must contain 한글');
    assert.equal(state.hits[0].line, koreanLine);
    assert.equal(state.hits[0].start, expectedStart);

    await typeText(editor, state.hits[0].label);
    assertPosition(editor.selection.active, koreanLine, expectedStart);
    assert.equal((await debugState()).phase, 'nav');

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('fuzzy flsh labels flash windows and fxr finds fixture', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flashFuzzy');
    await press(editor, 'f');
    await press(editor, 'l');
    await press(editor, 's');
    await press(editor, 'h');
    let state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.searchMode, 'fuzzy');
    assert.equal(state.query, 'flsh');
    assert.equal(state.hits.length, 8);
    const firstFlash = lineText(editor, 0).indexOf('flash');
    assert.ok(firstFlash >= 0, 'fixture line 0 must contain flash');
    assert.equal(state.hits[0].line, 0);
    assert.equal(state.hits[0].start, firstFlash);
    assert.equal(state.hits[0].end, firstFlash + 'flash'.length);
    assert.equal(state.hits[0].text, 'flash');

    await escape();
    await exec('lazyvimFlash.flashFuzzy');
    await typeText(editor, 'fxr');
    state = await debugState();
    assert.ok(
      state.hits.some((hit) => hit.text.startsWith('fixtur')),
      'fuzzy fxr should produce a window starting with fixtur'
    );

    await escape();
    await exec('lazyvimFlash.flashFuzzy');
    await typeText(editor, 'FS');
    state = await debugState();
    assert.equal(state.query, 'FS');
    assert.equal(state.hits.length, 0);

    await escape();
    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('char flash f jumps forward to the first x', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 'f');

    let state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.searchMode, 'char');
    assert.equal(state.charTarget, null);
    assert.deepEqual(state.hits, []);

    await typeText(editor, 'x');
    state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.charTarget, 'x');
    // Frozen fixture has four `x` characters: one in `fixture` and three on
    // the `// extra: box index` line.
    assert.equal(state.hits.length, 4);
    for (const hit of state.hits) {
      assert.equal(hit.text, 'x');
    }

    const firstHit = state.hits[0];
    const firstX = lineText(editor, 0).indexOf('x');
    assert.ok(firstX >= 0, 'fixture line 0 must contain x');
    assert.equal(firstHit.line, 0);

    await typeText(editor, firstHit.label);
    assert.equal((await debugState()).phase, 'nav');
    assertPosition(editor.selection.active, 0, firstX);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('char flash t lands one character before x', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 't');
    await typeText(editor, 'x');

    const state = await debugState();
    assert.equal(state.searchMode, 'char');
    assert.equal(state.charTarget, 'x');
    assert.equal(state.hits.length, 4);

    const firstHit = state.hits[0];
    const xIndex = lineText(editor, firstHit.line).indexOf('x');
    assert.ok(xIndex > 0, 'there must be a character before the first x');

    await typeText(editor, firstHit.label);
    assert.equal((await debugState()).phase, 'nav');
    assertPosition(editor.selection.active, firstHit.line, xIndex - 1);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('f char search is case-sensitive', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 'f');
    await typeText(editor, 'F');

    const state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.searchMode, 'char');
    assert.equal(state.charTarget, 'F');
    assert.deepEqual(state.hits, []);

    await escape();
    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('semicolon repeats the last char flash', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 'f');
    await typeText(editor, 'x');
    const first = await debugState();
    assert.equal(first.hits.length, 4);
    await typeText(editor, first.hits[0].label);
    assert.equal((await debugState()).phase, 'nav');

    await press(editor, ';');
    const repeated = await debugState();
    assert.equal(repeated.phase, 'flash');
    assert.equal(repeated.searchMode, 'char');
    assert.equal(repeated.charTarget, 'x');
    // `;` searches forward from the jumped cursor, so the first `x` (at the
    // cursor) is excluded and only the remaining three are labeled.
    assert.equal(repeated.hits.length, 3);

    await escape();
    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('star flashes the word under the cursor', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    // SPEC-extension treats a `[\p{L}\p{N}_]+` run as the word, so
    // `flashMessage` would be one word. Use the standalone `flash` inside the
    // quoted string on line 1, which exercises the specified observable
    // (query `flash`, six hits).
    const line1 = lineText(editor, 1);
    const quotedFlash = line1.indexOf('"flash');
    assert.ok(quotedFlash >= 0, 'fixture line 1 must contain the quoted word flash');
    setCursor(editor, 1, quotedFlash + 2);
    await tick();
    await enterNav(editor);

    await press(editor, '*');
    const state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.searchMode, 'exact');
    assert.equal(state.query, 'flash');
    assert.equal(state.hits.length, 6);

    await escape();
    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('o swaps visual selection ends', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 'v');
    assert.equal((await debugState()).phase, 'visual');

    // Empty selection: swapping is a no-op.
    await press(editor, 'o');
    assertPosition(editor.selection.anchor, 0, 0);
    assertPosition(editor.selection.active, 0, 0);

    // Extend to (0,2), then swap.
    await press(editor, 'l');
    await press(editor, 'l');
    assertPosition(editor.selection.anchor, 0, 0);
    assertPosition(editor.selection.active, 0, 2);

    await press(editor, 'o');
    assertPosition(editor.selection.anchor, 0, 2);
    assertPosition(editor.selection.active, 0, 0);

    await escape();
    assert.equal((await debugState()).phase, 'nav');

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('V selects whole lines and extends with j', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    setCursor(editor, 1, 3);
    await tick();

    await press(editor, 'V');
    let state = await debugState();
    assert.equal(state.phase, 'visualLine');

    const line1Length = lineText(editor, 1).length;
    const line2Length = lineText(editor, 2).length;
    assertPosition(editor.selection.start, 1, 0, 'V start');
    assertPosition(editor.selection.end, 1, line1Length, 'V end');

    await press(editor, 'j');
    assertPosition(editor.selection.start, 1, 0, 'j start');
    assertPosition(editor.selection.end, 2, line2Length, 'j end');

    await press(editor, 'o');
    assert.equal(editor.selection.anchor.line, 2);
    assert.equal(editor.selection.active.line, 1);
    assertPosition(editor.selection.start, 1, 0, 'o start');
    assertPosition(editor.selection.end, 2, line2Length, 'o end');

    await escape();
    state = await debugState();
    assert.equal(state.phase, 'nav');

    await escape();
    state = await debugState();
    assert.equal(state.phase, 'off');
    assert.equal(state.navMode, false);

    assertPristine(editor, originalText);
  });

  it('visual flash extends the existing selection', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    editor.selection = new vscode.Selection(
      new vscode.Position(2, 0),
      new vscode.Position(2, 5)
    );
    await tick();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'flash');

    const state = await debugState();
    assert.equal(state.hits.length, 6);
    // Labels are nearest-first from the live cursor (selection.active = 2,5),
    // so hits[0] is the closest hit, not necessarily (0,3).
    const target = state.hits[0];

    await typeText(editor, target.label);

    assertPosition(editor.selection.anchor, 2, 0, 'anchor');
    assertPosition(editor.selection.active, target.line, target.start, 'active');
    assert.equal((await debugState()).phase, 'visual');

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('Shift+label adds a cursor and keeps flashing', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 's');
    await typeText(editor, 'flash');

    const before = await debugState();
    assert.equal(before.hits.length, 6);
    assert.equal(before.hits.length > 1, true);
    const secondLabel = before.hits[1].label;

    await typeText(editor, secondLabel.toUpperCase());

    const state = await debugState();
    assert.equal(editor.selections.length, 2);
    assert.equal(state.phase, 'flash');
    assert.deepEqual(state.hits, before.hits);

    await escape();
    assert.equal((await debugState()).phase, 'nav');
    assert.equal(editor.selections.length, 2);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('motions w/e/b move by words', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();
    const flashStart = lineText(editor, 0).indexOf('flash');
    assert.ok(flashStart >= 0);

    await enterNav(editor);

    setCursor(editor, 0, 0);
    await tick();
    await press(editor, 'w');
    assertPosition(editor.selection.active, 0, flashStart);

    await tick(150); // let the nav quiet window elapse before an external move
    setCursor(editor, 0, 0);
    await tick();
    await press(editor, 'e');
    assertPosition(editor.selection.active, 0, flashStart + 4);

    await tick(150);
    setCursor(editor, 0, flashStart);
    await tick();
    await press(editor, 'b');
    assertPosition(editor.selection.active, 0, 0);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('gg/G/0/$/^ motions', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    const lastLine = editor.document.lineCount - 1;
    await enterNav(editor);

    await press(editor, 'G');
    assert.equal(editor.selection.active.line, lastLine);

    await press(editor, 'g');
    await press(editor, 'g');
    assertPosition(editor.selection.active, 0, 0);

    const lineNumber = 4;
    const text = lineText(editor, lineNumber);
    const firstNonBlank = text.search(/\S/);
    assert.equal(firstNonBlank, 2);

    await tick(150); // let the nav quiet window elapse before an external move
    setCursor(editor, lineNumber, 0);
    await tick();

    await press(editor, '$');
    assertPosition(editor.selection.active, lineNumber, text.length);

    await press(editor, '0');
    assertPosition(editor.selection.active, lineNumber, 0);

    await press(editor, '^');
    assertPosition(editor.selection.active, lineNumber, firstNonBlank);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('Escape layers flash/visual to nav, nav to off', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 'v');
    assert.equal((await debugState()).phase, 'visual');

    await escape();
    assert.equal((await debugState()).phase, 'nav');

    await escape();
    const state = await debugState();
    assert.equal(state.phase, 'off');
    assert.equal(state.navMode, false);

    assertPristine(editor, originalText);
  });

  it('unmapped key auto-exits nav and types the character', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await typeText(editor, 'z');

    let state = await debugState();
    assert.equal(state.phase, 'off');
    assert.equal(editor.document.getText(), `z${originalText}`);

    await exec('undo');
    await tick();
    assert.equal(editor.document.getText(), originalText);
    assert.equal(editor.document.isDirty, false);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('one-shot flash from off returns to off', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'flash');

    let state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.navMode, false);
    assert.equal(state.hits.length, 6);

    await typeText(editor, state.hits[0].label);

    state = await debugState();
    assert.equal(state.phase, 'off');
    assert.equal(state.navMode, false);

    assertPristine(editor, originalText);
  });

  it('cursor style becomes Block in nav and is restored', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();
    const originalCursorStyle = editor.options.cursorStyle;

    await enterNav(editor);
    assert.equal(
      (await debugState()).cursorStyle,
      vscode.TextEditorCursorStyle.Block
    );

    await toggleNav();
    const state = await debugState();
    assert.equal(state.phase, 'off');
    assert.equal(editor.options.cursorStyle, originalCursorStyle);

    assertPristine(editor, originalText);
  });

  it('swap selection ends command works on native selections', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    editor.selection = new vscode.Selection(
      new vscode.Position(1, 2),
      new vscode.Position(3, 4)
    );
    await tick();
    assertPosition(editor.selection.anchor, 1, 2);
    assertPosition(editor.selection.active, 3, 4);

    await exec('lazyvimFlash.swapSelectionEnds');
    await tick();

    assertPosition(editor.selection.anchor, 3, 4);
    assertPosition(editor.selection.active, 1, 2);

    assertPristine(editor, originalText);
  });

  it('rapid repeated motions keep every keystroke', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    setCursor(editor, 0, 0);
    await tick();

    for (let i = 0; i < 10; i += 1) {
      await exec('type', { text: 'l' });
      if (i < 9) await tick(10);
    }
    await settleSelection(editor);
    assert.equal(editor.selection.active.line, 0, 'rapid l presses stay on line 0');
    assert.equal(
      editor.selection.active.character,
      10,
      'ten rapid l presses must advance ten columns'
    );

    for (let i = 0; i < 10; i += 1) {
      await exec('type', { text: 'h' });
      if (i < 9) await tick(10);
    }
    await settleSelection(editor);
    assert.equal(
      editor.selection.active.character,
      0,
      'ten rapid h presses must return to column 0'
    );

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('a navigation sequence never edits the document', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await enterNav(editor);
    await press(editor, 's');
    await typeText(editor, 'flash');
    await press(editor, 'a');
    await press(editor, 'v');
    await press(editor, 'l');
    await press(editor, 'o');
    await escape();
    await press(editor, 'G');
    await press(editor, 'g');
    await press(editor, 'g');

    assert.equal(editor.document.getText(), originalText);
    assert.equal(editor.document.isDirty, false);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });
});
