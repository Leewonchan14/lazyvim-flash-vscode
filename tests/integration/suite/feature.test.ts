import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { describe, it } from './harness';
import type { DebugState } from '../../../src/shared';
import {
  assertPosition,
  assertPristine,
  backspace,
  closeActiveEditor,
  debugState,
  enter,
  ensureActivated,
  ensureOff,
  escape,
  exec,
  EXTENSION_ID,
  freshFixture,
  lineText,
  openScratch,
  press,
  setCursor,
  settleSelection,
  tick,
  typeText,
  waitForSelection,
  waitForVisibleLine,
} from './helpers';

const ZERO_DECORATIONS = { match: 0, label: 0, prompt: 0 } as const;

function assertNoDecorations(state: DebugState): void {
  assert.deepEqual(state.decorations, ZERO_DECORATIONS);
}

/**
 * Untitled scratch documents report `isDirty === true` from creation, so a
 * flash interaction must preserve both the text and its initial dirtiness.
 */
function assertScratchPristine(
  editor: vscode.TextEditor,
  content: string,
  dirtyAtEntry: boolean
): void {
  assert.equal(editor.document.getText(), content, 'document text changed');
  assert.equal(
    editor.document.isDirty,
    dirtyAtEntry,
    'scratch document dirtiness changed'
  );
}

async function focusDiffSide(filePath: string): Promise<vscode.TextEditor> {
  let active = vscode.window.activeTextEditor;
  if (active?.document.uri.fsPath === filePath) return active;

  // A vscode.diff tab has two focusable sides; whichever one holds focus is
  // the editor the extension must capture.
  for (const command of [
    'workbench.action.compareEditor.focusOtherSide',
    'workbench.action.compareEditor.focusSecondarySide',
    'workbench.action.compareEditor.focusPrimarySide',
  ]) {
    try {
      await exec(command);
    } catch {
      continue;
    }
    await tick(200);
    active = vscode.window.activeTextEditor;
    if (active?.document.uri.fsPath === filePath) return active;
  }

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    active = vscode.window.activeTextEditor;
    if (active?.document.uri.fsPath === filePath) return active;
    await tick(100);
  }
  return active as vscode.TextEditor;
}

describe('feature', () => {
  it('activation + idle status bar shows FLASH', async () => {
    const extension = await ensureActivated();
    assert.equal(extension.isActive, true);

    const editor = await freshFixture();
    const originalText = editor.document.getText();
    const state = await debugState();

    assert.equal(state.phase, 'off');
    assert.equal(state.searchMode, null);
    assert.equal(state.query, '');
    assert.deepEqual(state.hits, []);
    assert.deepEqual(state.decorations, ZERO_DECORATIONS);
    assert.match(state.statusText, /FLASH/);

    assertPristine(editor, originalText);
  });

  it('flash command (Alt+F entry) starts empty with no hits', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await tick();
    const state = await debugState();

    assert.equal(state.phase, 'flash');
    assert.equal(state.searchMode, 'exact');
    assert.equal(state.query, '');
    assert.deepEqual(state.hits, []);
    assert.deepEqual(state.decorations, { match: 0, label: 0, prompt: 1 });
    assert.match(state.statusText, /FLASH … · 0/);

    await escape();
    assert.equal((await debugState()).phase, 'off');
    assertPristine(editor, originalText);
  });

  it('exact query flash labels six hits nearest first', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'flash');

    const state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.searchMode, 'exact');
    assert.equal(state.query, 'flash');
    assert.equal(state.hits.length, 6);
    for (const hit of state.hits) assert.equal(hit.text, 'flash');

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
      prompt: 1,
    });
    assert.match(state.statusText, /FLASH “flash”/);
    assert.match(state.statusText, /· 6/);

    await escape();
    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('label jump moves the cursor and clears flash decorations', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'fla');
    const before = await debugState();
    assert.equal(before.hits.length, 7);
    assert.deepEqual(
      before.hits.map((hit) => hit.label),
      ['a', 'd', 'f', 'g', 'h', 'j', 'k']
    );

    await typeText(editor, before.hits[0].label);

    const state = await debugState();
    const firstFlash = lineText(editor, 0).indexOf('flash');
    assert.ok(
      await waitForSelection(editor, { line: 0, character: firstFlash }, { line: 0, character: firstFlash }),
      'label jump did not settle on the hit'
    );
    assert.equal(editor.selection.isEmpty, true);
    assertPosition(editor.selection.active, 0, firstFlash);
    assert.equal(state.phase, 'off');
    assertNoDecorations(state);
    assert.match(state.statusText, /FLASH/);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('continuation labels exclude a/A; a extends the query instead', async () => {
    const content = 'm.failedLigands\nm.failedLigands\nm.failedLigands\n';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'm.f');

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'm.f');
      assert.equal(state.hits.length, 3);
      assert.deepEqual(
        state.hits.map((hit) => hit.label),
        ['s', 'd', 'f']
      );
      for (const hit of state.hits) {
        assert.notEqual(hit.label, 'a');
        assert.notEqual(hit.label, 'A');
      }

      // `a` is a continuation character, not a label: it extends the query.
      await press(editor, 'a');
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'm.fa');
      assert.equal(state.hits.length, 3);

      await escape();
      assert.equal((await debugState()).phase, 'off');

      // Separate run: the first label jumps.
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'm.f');
      state = await debugState();
      assert.equal(state.hits.length, 3);
      await typeText(editor, state.hits[0].label);

      assert.equal((await debugState()).phase, 'off');
      assertPosition(editor.selection.active, 0, 0);
      assert.equal(editor.selection.isEmpty, true);
      assert.equal(editor.document.getText(), content);
      assert.equal(editor.document.isDirty, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('Enter jumps to the nearest hit', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'flash');
    const before = await debugState();
    assert.equal(before.hits.length, 6);

    await enter();

    const state = await debugState();
    assert.equal(state.phase, 'off');
    const firstFlash = lineText(editor, 0).indexOf('flash');
    assert.ok(
      await waitForSelection(editor, { line: 0, character: firstFlash }, { line: 0, character: firstFlash }),
      'Enter jump did not settle'
    );
    assertPosition(editor.selection.active, 0, firstFlash);

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('Backspace edits the query and is a no-op on empty', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'fla');

    let state = await debugState();
    assert.equal(state.query, 'fla');
    assert.equal(state.hits.length, 7);

    await backspace();
    state = await debugState();
    assert.equal(state.query, 'fl');
    assert.equal(state.phase, 'flash');

    await backspace();
    await backspace();

    state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.query, '');
    assert.deepEqual(state.hits, []);

    // Backspace on an empty query must keep flash alive.
    await backspace();
    state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.query, '');
    assert.deepEqual(state.hits, []);

    await escape();
    assert.equal((await debugState()).phase, 'off');

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('smart case: Flash misses, flash hits six', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'Flash');

    let state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.query, 'Flash');
    assert.equal(state.hits.length, 0);

    await escape();
    await exec('lazyvimFlash.flash');
    await typeText(editor, 'flash');
    state = await debugState();
    assert.equal(state.hits.length, 6);

    await escape();
    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('Hangul input converts to dubeolsik keys and searches Korean text', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, '한');

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gks');
      assert.equal(state.hits.length, 1);
      assert.deepEqual(
        {
          line: state.hits[0].line,
          start: state.hits[0].start,
          end: state.hits[0].end,
          text: state.hits[0].text,
        },
        { line: 0, start: 0, end: 1, text: '한' }
      );
      assert.match(state.statusText, /gks/);
      assertPosition(editor.selection.active, 0, content.length, 'no jump');
      assert.equal(editor.selection.isEmpty, true);
      assertScratchPristine(editor, content, dirtyAtEntry);

      await escape();
      await exec('lazyvimFlash.flash');
      await typeText(editor, '한글');
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gksrmf');
      assert.equal(state.hits.length, 1);
      assert.equal(state.hits[0].text, '한글');
      assert.equal(state.hits[0].line, 0);
      assert.equal(state.hits[0].start, 0);
      assert.equal(state.hits[0].end, 2);
      assertScratchPristine(editor, content, dirtyAtEntry);

      // A mixed chunk converts Hangul and keeps Latin in place.
      await escape();
      await exec('lazyvimFlash.flash');
      await typeText(editor, '한g');
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gksg');
      assert.deepEqual(state.hits, []);
      assertPosition(editor.selection.active, 0, content.length, 'mixed chunk must not jump');
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('multi-key Hangul conversion never jumps to a label', async () => {
    const content = '한 '.repeat(26);
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, '한');

      const state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gks');
      assert.equal(state.hits.length, 26);
      for (const hit of state.hits) assert.equal(hit.text, '한');
      assertPosition(
        editor.selection.active,
        0,
        content.length,
        'multi-key conversion must not jump'
      );
      assert.equal(editor.selection.isEmpty, true);
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('compatibility jamo ㅁ jumps to label a after a Korean query', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');
      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gks');
      assert.equal(state.hits.length, 1);
      assert.equal(state.hits[0].label, 'a');

      await typeText(editor, 'ㅁ');

      state = await debugState();
      assert.equal(state.phase, 'off');
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'ㅁ label jump did not settle on 한'
      );
      assert.equal(editor.selection.isEmpty, true);
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('lone-jamo composition that matches a label is pending until compositionEnd', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');

      await exec('compositionStart');
      await exec('type', { text: 'ㅁ' });
      await tick();

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gks', 'pending jamo must keep the query');
      assert.equal(state.hits.length, 1, 'pending jamo must keep the hits');
      assertPosition(editor.selection.active, 0, content.length, 'pending jamo must not jump');
      assertScratchPristine(editor, content, dirtyAtEntry);

      await exec('compositionEnd');
      await tick();

      state = await debugState();
      assert.equal(state.phase, 'off');
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'committed ㅁ label jump did not settle on 한'
      );
      assert.equal(editor.selection.isEmpty, true);
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('typing while flash is off passes through to the editor', async () => {
    const editor = await openScratch('');
    try {
      assert.equal((await debugState()).phase, 'off');
      await exec('type', { text: 'x' });
      await tick();
      assert.equal(editor.document.getText(), 'x');

      await exec('undo');
      await tick();
    } finally {
      await closeActiveEditor();
    }
  });

  it('Escape cancels flash without touching the document or selection', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    editor.selection = new vscode.Selection(
      new vscode.Position(1, 2),
      new vscode.Position(1, 4)
    );
    await settleSelection(editor);

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'fla');
    await escape();

    const state = await debugState();
    assert.equal(state.phase, 'off');
    assertPosition(editor.selection.anchor, 1, 2, 'anchor');
    assertPosition(editor.selection.active, 1, 4, 'active');
    assertPristine(editor, originalText);
  });

  it('selection entry starts empty and preserves the native anchor', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    // Select the word "flash" on line 1: flash must open with an empty query
    // and leave this native selection untouched.
    editor.selection = new vscode.Selection(
      new vscode.Position(1, 6),
      new vscode.Position(1, 11)
    );
    await settleSelection(editor);

    await exec('lazyvimFlash.flash');
    await tick();
    const entering = await debugState();
    assert.equal(entering.query, '');
    assert.equal(entering.hits.length, 0);

    await escape();

    assert.equal((await debugState()).phase, 'off');
    assertPosition(editor.selection.anchor, 1, 6, 'anchor');
    assertPosition(editor.selection.active, 1, 11, 'active');
    assertPristine(editor, originalText);
  });

  it('swap selection ends command works on native selections', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    editor.selection = new vscode.Selection(
      new vscode.Position(1, 2),
      new vscode.Position(3, 4)
    );
    await settleSelection(editor);
    assertPosition(editor.selection.anchor, 1, 2);
    assertPosition(editor.selection.active, 3, 4);

    await exec('lazyvimFlash.swapSelectionEnds');
    await tick();
    await settleSelection(editor);

    assertPosition(editor.selection.anchor, 3, 4);
    assertPosition(editor.selection.active, 1, 2);
    assertPristine(editor, originalText);
  });

  it('diff editor: flash on the focused right side jumps there only', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyvim-flash-diff-'));
    const leftPath = path.join(directory, 'left.txt');
    const rightPath = path.join(directory, 'right.txt');
    const leftText = 'left side untouched\n';
    const rightText = '  m.failedLigands\n  m.failedLigands\n  m.failedLigands\n';
    fs.writeFileSync(leftPath, leftText, 'utf8');
    fs.writeFileSync(rightPath, rightText, 'utf8');

    try {
      await exec(
        'vscode.diff',
        vscode.Uri.file(leftPath),
        vscode.Uri.file(rightPath),
        'Flash Diff'
      );
      await tick(600);

      const right = await focusDiffSide(rightPath);
      assert.equal(right.document.uri.fsPath, rightPath, 'right diff side is not focused');
      const left = vscode.window.visibleTextEditors.find(
        (candidate) => candidate.document.uri.fsPath === leftPath
      );
      assert.ok(left, 'left diff side is not visible');
      const leftStart = left.selection.active;

      setCursor(right, 0, 0);
      await tick();

      await exec('lazyvimFlash.flash');
      await typeText(right, 'm.f');

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'm.f');
      assert.equal(state.hits.length, 3);
      assert.deepEqual(
        state.hits.map((hit) => [hit.line, hit.start]),
        [
          [0, 2],
          [1, 2],
          [2, 2],
        ]
      );
      assert.deepEqual(
        state.hits.map((hit) => hit.label),
        ['s', 'd', 'f']
      );

      const target = state.hits[0];
      await typeText(right, target.label);

      state = await debugState();
      assert.equal(state.phase, 'off');
      const active = vscode.window.activeTextEditor;
      assert.ok(active, 'no active editor after the diff jump');
      assert.equal(active.document.uri.fsPath, rightPath);
      assert.ok(
        await waitForSelection(right, { line: 0, character: 2 }, { line: 0, character: 2 }),
        'diff jump did not settle on the hit'
      );
      assertPosition(active.selection.active, 0, 2);

      const leftDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(leftPath));
      const rightDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(rightPath));
      assert.equal(leftDoc.getText(), leftText);
      assert.equal(rightDoc.getText(), rightText);
      assert.equal(leftDoc.isDirty, false);
      assert.equal(rightDoc.isDirty, false);
      assertPosition(left.selection.active, leftStart.line, leftStart.character, 'left cursor');
    } finally {
      await escape();
      await exec('workbench.action.closeAllEditors').catch(() => undefined);
      await tick(200);
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('multi-diff (vscode.changes): flash resolves the visible modified side', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyvim-flash-changes-'));
    const leftPath = path.join(directory, 'left.txt');
    const rightPath = path.join(directory, 'right.txt');
    const leftText = 'left side untouched\n';
    const rightText = '  m.failedLigands\n  m.failedLigands\n  m.failedLigands\n';
    fs.writeFileSync(leftPath, leftText, 'utf8');
    fs.writeFileSync(rightPath, rightText, 'utf8');

    try {
      // Close leftover editors so the changes tab is the active surface (its
      // input is the multi-diff `textDiffs` list the extension must resolve).
      await exec('workbench.action.closeAllEditors').catch(() => undefined);
      await tick(300);

      await exec(
        'vscode.changes',
        'Flash Changes',
        [[vscode.Uri.file(rightPath), vscode.Uri.file(leftPath), vscode.Uri.file(rightPath)]]
      );
      await tick(1000);

      const right = vscode.window.visibleTextEditors.find(
        (candidate) => candidate.document.uri.fsPath === rightPath
      );
      assert.ok(right, 'multi-diff modified side is not visible');
      const left = vscode.window.visibleTextEditors.find(
        (candidate) => candidate.document.uri.fsPath === leftPath
      );
      assert.ok(left, 'multi-diff original side is not visible');
      const leftStart = left.selection.active;

      setCursor(right, 0, 0);
      await tick();

      await exec('lazyvimFlash.flash');
      await typeText(right, 'm.f');

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'm.f');
      assert.equal(state.hits.length, 3);
      assert.deepEqual(
        state.hits.map((hit) => [hit.line, hit.start]),
        [
          [0, 2],
          [1, 2],
          [2, 2],
        ]
      );
      assert.deepEqual(
        state.hits.map((hit) => hit.label),
        ['s', 'd', 'f']
      );

      await typeText(right, state.hits[0].label);

      state = await debugState();
      assert.equal(state.phase, 'off');
      assert.ok(
        await waitForSelection(right, { line: 0, character: 2 }, { line: 0, character: 2 }),
        'multi-diff jump did not settle on the hit'
      );
      assertPosition(right.selection.active, 0, 2);

      const leftDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(leftPath));
      const rightDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(rightPath));
      assert.equal(leftDoc.getText(), leftText);
      assert.equal(rightDoc.getText(), rightText);
      assert.equal(leftDoc.isDirty, false);
      assert.equal(rightDoc.isDirty, false);
      assertPosition(left.selection.active, leftStart.line, leftStart.character, 'left cursor');
    } finally {
      await escape();
      await exec('workbench.action.closeAllEditors').catch(() => undefined);
      await tick(200);
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('webview surface: flash does not start without a text editor', async () => {
    await freshFixture();
    await exec('workbench.action.closeAllEditors').catch(() => undefined);
    await tick(300);

    // The Settings editor is a webview tab: no `activeTextEditor`, and the
    // tab input must not fall through to an unrelated visible editor.
    await exec('workbench.action.openSettings', `@ext:${EXTENSION_ID}`).catch(() => undefined);
    await tick(1200);

    await exec('lazyvimFlash.flash');
    await tick();
    const state = await debugState();
    assert.equal(state.phase, 'off');
    assert.equal(state.searchMode, null);
    assert.deepEqual(state.hits, []);
    assert.match(state.statusText, /FLASH/);

    await exec('workbench.action.closeAllEditors').catch(() => undefined);
    await tick(200);
  });

  it('Shift+label adds a cursor, keeps flash open; Esc leaves the cursors', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'flash');

    const before = await debugState();
    assert.equal(before.phase, 'flash');
    assert.equal(before.hits.length, 6);
    const target = before.hits[1];

    await typeText(editor, target.label.toUpperCase());

    const during = await debugState();
    assert.equal(during.phase, 'flash');
    assert.equal(during.query, 'flash', 'Shift+label must not extend the query');
    assert.deepEqual(during.hits, before.hits, 'Shift+label must not change the hits');
    await settleSelection(editor);
    assert.equal(editor.selections.length, 2, 'expected two selections');
    assert.ok(
      editor.selections.some(
        (selection) =>
          selection.active.line === target.line &&
          selection.active.character === target.start
      ),
      'added cursor is not at the shifted label hit'
    );

    assert.equal(editor.document.getText(), originalText);

    await escape();
    const state = await debugState();
    assert.equal(state.phase, 'off');
    await settleSelection(editor);
    assert.equal(editor.selections.length, 2, 'Esc must leave the added cursors in place');
    assertPristine(editor, originalText);
  });

  it('a full flash and jump never edits the document', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'fla');
    const state = await debugState();
    assert.equal(state.hits.length, 7);
    await press(editor, state.hits[0].label);

    assert.equal(editor.document.getText(), originalText);
    assert.equal(editor.document.isDirty, false);
    assert.equal((await debugState()).phase, 'off');

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('status text shows the query while flashing and FLASH after jumping', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'fla');

    let state = await debugState();
    assert.equal(state.statusText, '$(zap) FLASH “fla” · 7');

    await typeText(editor, state.hits[0].label);

    state = await debugState();
    assert.equal(state.statusText, '$(zap) FLASH');

    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('decorations render exactly one badge per labeled hit', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'fla');

    const state = await debugState();
    assert.equal(state.hits.length, 7);
    assert.deepEqual(state.decorations, {
      match: 7,
      label: 7,
      prompt: 1,
    });

    await escape();
    assertNoDecorations(await debugState());
    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('empty query after Backspace shows zero hits and no labels', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, 'fla');
    await backspace();
    await backspace();
    await backspace();

    const state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.query, '');
    assert.deepEqual(state.hits, []);
    assert.deepEqual(state.decorations, { match: 0, label: 0, prompt: 1 });
    assert.match(state.statusText, /FLASH … · 0/);

    await escape();
    assert.equal((await debugState()).phase, 'off');
    await ensureOff(editor);
    assertPristine(editor, originalText);
  });

  it('korean jamo: g→gk→gks prefix matches 한 without IME', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'g');

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'g');
      assert.ok(
        state.hits.some((hit) => hit.line === 0 && hit.start === 0 && hit.end === 1),
        'g must label 한'
      );
      assert.ok(
        !state.hits.some((hit) => hit.label === 'k'),
        'next key k must not be a label'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);

      // k extends the query (g → gk) instead of jumping.
      await typeText(editor, 'k');
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gk');
      assert.ok(state.hits.some((hit) => hit.line === 0 && hit.start === 0));
      assertScratchPristine(editor, content, dirtyAtEntry);

      await typeText(editor, 's');
      state = await debugState();
      assert.equal(state.query, 'gks');
      assert.ok(
        state.hits.some((hit) => hit.line === 0 && hit.start === 0 && hit.end === 1),
        'gks must still label 한'
      );
      assert.ok(
        !state.hits.some((hit) => hit.label === 'r'),
        'next key r must not be a label'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);

      const target = state.hits.find((hit) => hit.line === 0 && hit.start === 0);
      assert.ok(target, 'expected a labeled 한 hit');
      await typeText(editor, target.label);

      assert.equal((await debugState()).phase, 'off');
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'label jump did not settle on 한'
      );
      assert.equal(editor.selection.isEmpty, true);
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('latin exact search still finds two flash hits with jamo matching on', async () => {
    const content = 'flash one\nflash two\n';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'flash');

      const state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'flash');
      assert.equal(state.hits.length, 2);
      for (const hit of state.hits) assert.equal(hit.text, 'flash');
      assert.deepEqual(
        state.hits.map((hit) => [hit.line, hit.start]),
        [
          [0, 0],
          [1, 0],
        ]
      );
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('lone-jamo composition jumps to its label without compositionEnd', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');

      // macOS/Windows IMEs keep a lone jamo composing until the next key.
      await exec('compositionStart');
      await exec('replacePreviousChar', { text: 'ㅁ', replaceCharCnt: 0 });

      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'composing ㅁ did not jump to label a'
      );
      assert.equal((await debugState()).phase, 'off');

      // The IME commits later; that text must not reach the document.
      // VS Code uses compositionType because the jump moved the caret.
      await exec('compositionType', {
        text: 'ㅁ',
        replacePrevCharCnt: 0,
        replaceNextCharCnt: 1,
        positionDelta: 0,
      });
      await exec('compositionEnd');
      await tick();
      assertScratchPristine(editor, content, dirtyAtEntry);

      // Typing works normally again after the drained composition.
      await typeText(editor, 'X');
      assert.equal(editor.document.getText(), `X${content}`);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('leftover Hangul type after a composing label jump is swallowed', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');
      await exec('compositionStart');
      await exec('replacePreviousChar', { text: 'ㅁ', replaceCharCnt: 0 });
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'composing ㅁ did not jump to label a'
      );

      await exec('type', { text: 'ㅁ' });
      await tick();
      assertScratchPristine(editor, content, dirtyAtEntry);

      // Non-Hangul typing releases the drain and types normally.
      await typeText(editor, 'X');
      assert.equal(editor.document.getText(), `X${content}`);
      assert.equal((await debugState()).phase, 'off');
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('compositionEnd then a leftover replacePreviousChar after a composing label jump is swallowed', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');
      await exec('compositionStart');
      await exec('replacePreviousChar', { text: 'ㅁ', replaceCharCnt: 0 });
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'composing ㅁ did not jump to label a'
      );

      await exec('compositionEnd');
      await exec('replacePreviousChar', { text: 'ㅁonst beta = ', replaceCharCnt: 13 });
      await tick();
      assertScratchPristine(editor, content, dirtyAtEntry);

      await typeText(editor, 'X');
      assert.equal(editor.document.getText(), `X${content}`);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('compositionEnd then a leftover compositionType after a composing label jump is swallowed', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');
      await exec('compositionStart');
      await exec('replacePreviousChar', { text: 'ㅁ', replaceCharCnt: 0 });
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'composing ㅁ did not jump to label a'
      );

      await exec('compositionEnd');
      await exec('compositionType', {
        text: 'ㅁ',
        replacePrevCharCnt: 0,
        replaceNextCharCnt: 1,
        positionDelta: 0,
      });
      await tick();
      assertScratchPristine(editor, content, dirtyAtEntry);

      await exec('compositionStart');
      await tick();
      await typeText(editor, 'X');
      assert.equal(editor.document.getText(), `X${content}`);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('Hangul type stay swallowed until a fresh composition starts', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');
      await exec('compositionStart');
      await exec('replacePreviousChar', { text: 'ㅁ', replaceCharCnt: 0 });
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'composing ㅁ did not jump to label a'
      );

      await exec('type', { text: 'ㅁ' });
      await exec('type', { text: '한' });
      await exec('compositionEnd');
      await tick();
      assertScratchPristine(editor, content, dirtyAtEntry);

      await exec('compositionStart');
      await tick();
      await typeText(editor, 'X');
      assert.equal(editor.document.getText(), `X${content}`);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('a label key that joins the syllable as a final consonant still jumps', async () => {
    const content = '하나 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await exec('compositionStart');
      await exec('replacePreviousChar', { text: 'ㅎ', replaceCharCnt: 0 });
      await exec('replacePreviousChar', { text: '하', replaceCharCnt: 1 });
      const state = await debugState();
      assert.equal(state.query, 'gk');
      assert.equal(state.hits[0]?.label, 'a');

      await exec('replacePreviousChar', { text: '함', replaceCharCnt: 1 });
      assert.equal((await debugState()).query, 'gk', 'held label key must keep the query');
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        '함 did not select label a'
      );
      await exec('compositionEnd');
      await tick();
      assert.equal((await debugState()).phase, 'off');
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('a held label key that grows into the next syllable extends the query', async () => {
    const content = '하나 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await exec('compositionStart');
      await exec('replacePreviousChar', { text: 'ㅎ', replaceCharCnt: 0 });
      await exec('replacePreviousChar', { text: '하', replaceCharCnt: 1 });
      await exec('replacePreviousChar', { text: '함', replaceCharCnt: 1 });
      await exec('replacePreviousChar', { text: '하마', replaceCharCnt: 1 });

      // Longer than the hold window: a stale timer must not jump.
      await tick(400);
      const state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gkak');
      assertPosition(editor.selection.active, 0, content.length, 'growing syllable must not jump');
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await exec('compositionEnd');
      await closeActiveEditor();
    }
  });

  it('line hints accept a composing jamo as a label', async () => {
    const content = 'one\ntwo\nthree\n';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, 0);
      await tick(60);
      await exec('lazyvimFlash.lineHints');
      const target = (await debugState()).hits.find((hit) => hit.label === 's');
      assert.ok(target, 'expected line label s');

      await exec('compositionStart');
      await exec('replacePreviousChar', { text: 'ㄴ', replaceCharCnt: 0 });
      const at = { line: target.line, character: target.start };
      assert.ok(await waitForSelection(editor, at, at), 'composing ㄴ did not jump to label s');
      await exec('compositionEnd');
      await tick();
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('Escape during composition keeps the rest of it out of the document', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await exec('compositionStart');
      await exec('replacePreviousChar', { text: 'ㅎ', replaceCharCnt: 0 });
      await escape();
      await exec('replacePreviousChar', { text: 'ㅎ', replaceCharCnt: 1 });
      await exec('compositionEnd');
      await tick();
      assert.equal((await debugState()).phase, 'off');
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('edits to a document without labels keep flash and its labels alive', async () => {
    const background = await vscode.workspace.openTextDocument({
      content: 'background',
      language: 'plaintext',
    });
    const content = 'flash one\nflash two\n';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 2, 0);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'fla');
      const target = (await debugState()).hits.find((hit) => hit.line === 0);
      assert.ok(target, 'expected a label on the first line');

      const change = new vscode.WorkspaceEdit();
      change.insert(background.uri, new vscode.Position(0, 0), 'agent ');
      assert.ok(await vscode.workspace.applyEdit(change));
      await tick(60);
      assert.equal((await debugState()).phase, 'flash', 'a background edit must not cancel flash');

      await typeText(editor, target.label);
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'label jump after a background edit did not settle'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('an edit to the flashed document still cancels flash', async () => {
    const editor = await openScratch('flash one\n');
    try {
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'fla');
      assert.equal((await debugState()).phase, 'flash');
      await editor.edit((builder) => builder.insert(new vscode.Position(1, 0), 'x'));
      await tick();
      assert.equal((await debugState()).phase, 'off');
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('korean IME composition mirrors dubeolsik keys in the query without jumping', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await exec('compositionStart');

      await exec('type', { text: 'ㅎ' });
      await tick();
      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'g');
      assert.equal(state.hits.length, 1);
      assert.equal(state.hits[0].text, '한');
      assertPosition(editor.selection.active, 0, content.length, 'composing must not jump');
      assertScratchPristine(editor, content, dirtyAtEntry);

      await exec('replacePreviousChar', { text: '하', replaceCharCnt: 1 });
      await tick();
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gk');
      assertScratchPristine(editor, content, dirtyAtEntry);

      await exec('replacePreviousChar', { text: '한', replaceCharCnt: 1 });
      await tick();
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gks');
      assert.equal(state.hits.length, 1);
      assert.equal(state.hits[0].text, '한');
      assertPosition(editor.selection.active, 0, content.length, 'composing must not jump');

      await exec('compositionEnd');
      await tick();
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gks');
      assert.equal(state.hits.length, 1);
      assert.equal(state.hits[0].text, '한');
      assertPosition(
        editor.selection.active,
        0,
        content.length,
        'committed composition must not jump'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('backspace during korean IME composition empties the query and stays alive', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await exec('compositionStart');
      await exec('type', { text: 'ㅎ' });
      await tick();
      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'g');

      await backspace();
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, '');
      assert.deepEqual(state.hits, []);
      assertScratchPristine(editor, content, dirtyAtEntry);

      await exec('compositionEnd');
      await tick();
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, '');
      assert.deepEqual(state.hits, []);
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('spurious compositionStart does not swallow a latin label jump', async () => {
    const content = 'flash one\nflash two\n';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      // VS Code/CDP typing sends compositionStart even for latin input.
      await exec('compositionStart');
      await typeText(editor, 'fla');

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'fla', 'latin typing after compositionStart must extend the query');
      assert.equal(state.hits.length, 2);
      const target = state.hits.find((hit) => hit.line === 0 && hit.start === 0);
      assert.ok(target, 'expected the first flash label');

      await typeText(editor, target.label);

      state = await debugState();
      assert.equal(state.phase, 'off', 'label jump must still end flash');
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'latin label jump did not settle after a spurious compositionStart'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('latin label jump commits korean composition without compositionEnd', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await exec('compositionStart');

      await exec('type', { text: 'ㅎ' });
      await tick();
      await exec('replacePreviousChar', { text: '하', replaceCharCnt: 1 });
      await tick();
      await exec('replacePreviousChar', { text: '한', replaceCharCnt: 1 });
      await tick();

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gks');
      const target = state.hits.find(
        (hit) => hit.line === 0 && hit.start === 0 && hit.text === '한'
      );
      assert.ok(target, 'composing 한 must be labeled before the latin input');

      // No compositionEnd: the latin label commits the composition and jumps.
      await typeText(editor, target.label);

      state = await debugState();
      assert.equal(state.phase, 'off', 'latin label must end flash without compositionEnd');
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'composition-committing label jump did not settle'
      );
      assert.equal(editor.selection.isEmpty, true);
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('label-conflicting composition jamo is pending until the syllable grows', async () => {
    const content = '한 한 한 글';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gks');
      assert.equal(state.hits.length, 3);
      assert.ok(
        state.hits.some((hit) => hit.label === 'd'),
        'expected label d among the three 한 hits'
      );

      await exec('compositionStart');
      await exec('type', { text: 'ㅇ' });
      await tick();

      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gks', 'pending jamo must keep the query');
      assert.equal(state.hits.length, 3, 'pending jamo must keep the hits');
      assertPosition(editor.selection.active, 0, content.length, 'pending jamo must not jump');

      await exec('replacePreviousChar', { text: '아', replaceCharCnt: 1 });
      await tick();

      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gksdk');
      assert.deepEqual(state.hits, []);

      await exec('compositionEnd');
      await tick();
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gksdk');
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('korean IME composition of 까 mirrors uppercase dubeolsik keys', async () => {
    const content = '까 있어';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await exec('compositionStart');

      await exec('type', { text: 'ㄲ' });
      await tick();
      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'R');
      assert.equal(state.hits.length, 1);
      assert.equal(state.hits[0].text, '까');
      assertPosition(editor.selection.active, 0, content.length, 'composing ㄲ must not jump');

      await exec('replacePreviousChar', { text: '까', replaceCharCnt: 1 });
      await tick();
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'Rk');
      assert.equal(state.hits.length, 1);
      assert.deepEqual(
        {
          line: state.hits[0].line,
          start: state.hits[0].start,
          end: state.hits[0].end,
          text: state.hits[0].text,
        },
        { line: 0, start: 0, end: 1, text: '까' }
      );
      assertPosition(editor.selection.active, 0, content.length, 'composing 까 must not jump');

      await exec('compositionEnd');
      await tick();
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'Rk');
      assert.equal(state.hits.length, 1);
      assert.equal(state.hits[0].text, '까');
      assertPosition(editor.selection.active, 0, content.length, 'committed 까 must not jump');
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('uppercase dubeolsik keys dlTdj match 있어 without jumping', async () => {
    const content = '까 있어';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, content.length);
      await tick(60);
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'dlTdj');

      const state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'dlTdj');
      assert.equal(state.hits.length, 1);
      assert.deepEqual(
        {
          line: state.hits[0].line,
          start: state.hits[0].start,
          end: state.hits[0].end,
          text: state.hits[0].text,
        },
        { line: 0, start: 2, end: 4, text: '있어' }
      );
      assertPosition(
        editor.selection.active,
        0,
        content.length,
        'uppercase jamo query must not jump'
      );
      assert.equal(editor.selection.isEmpty, true);
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('symbol mode converts Hangul input to a dubeolsik filter', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();
    try {
      await exec('lazyvimFlash.symbolFlash');
      await tick(300);
      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.mode, 'symbol');
      const symbolCount = state.hits.length;
      assert.ok(symbolCount > 0, 'fixture exposes symbols');

      await typeText(editor, '한');
      state = await debugState();
      assert.equal(state.phase, 'flash', 'symbol flash must stay active');
      assert.equal(state.mode, 'symbol');
      assert.equal(state.query, 'gks', 'Hangul must convert to dubeolsik symbol filter');
      for (const hit of state.hits) {
        assert.ok(hit.text.toLowerCase().includes('gks'));
      }
      assertPristine(editor, originalText);
    } finally {
      await escape();
      await ensureOff(editor);
    }
  });

  it('koreanJamo off falls back to exact matching only', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    const config = vscode.workspace.getConfiguration('lazyvimFlash');
    try {
      await config.update('koreanJamo', false, vscode.ConfigurationTarget.Global);
      await tick(100);

      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');
      let state = await debugState();
      assert.equal(state.query, 'gks');
      assert.ok(
        !state.hits.some((hit) => hit.line === 0 && hit.start === 0),
        'exact gks must not match 한'
      );

      await escape();
      await config.update('koreanJamo', true, vscode.ConfigurationTarget.Global);
      await tick(100);

      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');
      state = await debugState();
      assert.ok(
        state.hits.some((hit) => hit.line === 0 && hit.start === 0 && hit.text === '한'),
        'jamo gks must match 한 again'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await config.update('koreanJamo', true, vscode.ConfigurationTarget.Global);
      await tick(60);
      await escape();
      await closeActiveEditor();
    }
  });

  it('korean jamo query auto-scrolls to an off-screen syllable', async () => {
    const lines: string[] = [];
    for (let index = 0; index < 40; index += 1) {
      lines.push(index === 30 ? '한글 target' : `filler line ${index}`);
    }
    const content = `${lines.join('\n')}\n`;
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, 0);
      await tick(60);
      // This window renders all 40 lines, so zoom in until line 30 is outside
      // the viewport: only auto-scroll can answer the query then.
      for (
        let step = 0;
        step < 8 &&
        editor.visibleRanges.some(
          (range) => range.start.line <= 30 && range.end.line >= 30
        );
        step += 1
      ) {
        await exec('workbench.action.zoomIn');
        await tick(200);
      }
      assert.equal(
        editor.visibleRanges.some(
          (range) => range.start.line <= 30 && range.end.line >= 30
        ),
        false,
        'target line must start off-screen'
      );
      // Let the zoom layout settle before flash reads the visible ranges.
      await tick(500);

      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gks');

      assert.ok(await waitForVisibleLine(editor, 30, 4000), 'jamo hit line not revealed');
      const deadline = Date.now() + 4000;
      let state = await debugState();
      while (
        Date.now() < deadline &&
        !state.hits.some((hit) => hit.line === 30 && hit.start === 0 && hit.text === '한')
      ) {
        await tick(25);
        state = await debugState();
      }
      assert.equal(state.query, 'gks');
      assert.ok(
        state.hits.some((hit) => hit.line === 30 && hit.start === 0 && hit.text === '한'),
        'revealed line 30 must carry the 한 hit'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await exec('workbench.action.zoomReset');
      await tick(60);
      await escape();
      await closeActiveEditor();
    }
  });

  it('korean chosung: g → gr labels 한 then 한글', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'g');

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'g');
      const syllable = state.hits.find(
        (hit) => hit.line === 0 && hit.start === 0
      );
      assert.ok(syllable, 'g must label 한');
      assert.equal(syllable.end, 1, 'g must label 한, not 한글');
      assert.ok(
        !state.hits.some((hit) => hit.label === 'r'),
        'next chosung key r must not be a label'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);

      // r extends the chosung query instead of jumping.
      await typeText(editor, 'r');
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gr');
      const target = state.hits.find(
        (hit) => hit.line === 0 && hit.start === 0 && hit.end === 2
      );
      assert.ok(target, 'gr must label 한글');
      assert.equal(target.text, '한글');
      assertScratchPristine(editor, content, dirtyAtEntry);

      await typeText(editor, target.label);
      assert.equal((await debugState()).phase, 'off');
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'chosung label jump did not settle on 한글'
      );
      assert.equal(editor.selection.isEmpty, true);
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('korean chosung: gr on 한글자 excludes w and extends to grw', async () => {
    const content = '한글자';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'g');
      await typeText(editor, 'r');

      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gr');
      let target = state.hits.find(
        (hit) => hit.line === 0 && hit.start === 0 && hit.end === 2
      );
      assert.ok(target, 'gr must label 한글');
      assert.equal(target.text, '한글');
      assert.ok(
        !state.hits.some((hit) => hit.label === 'w'),
        'next chosung key w must not be a label'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);

      await typeText(editor, 'w');
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'grw');
      target = state.hits.find(
        (hit) => hit.line === 0 && hit.start === 0 && hit.end === 3
      );
      assert.ok(target, 'grw must label 한글자');
      assert.equal(target.text, '한글자');
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('koreanChosung off disables only the chosung path', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    const config = vscode.workspace.getConfiguration('lazyvimFlash');
    try {
      await config.update('koreanChosung', false, vscode.ConfigurationTarget.Global);
      await tick(100);

      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gr');
      let state = await debugState();
      assert.equal(state.query, 'gr');
      assert.ok(
        !state.hits.some((hit) => hit.line === 0 && hit.start === 0 && hit.end === 2),
        'chosung gr must not match 한글 while disabled'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);

      await escape();
      await config.update('koreanChosung', true, vscode.ConfigurationTarget.Global);
      await tick(100);

      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gr');
      state = await debugState();
      assert.ok(
        state.hits.some(
          (hit) => hit.line === 0 && hit.start === 0 && hit.end === 2 && hit.text === '한글'
        ),
        'chosung gr must match 한글 again'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await config.update('koreanChosung', true, vscode.ConfigurationTarget.Global);
      await tick(60);
      await escape();
      await closeActiveEditor();
    }
  });

  it('korean chosung query auto-scrolls to an off-screen syllable', async () => {
    const lines: string[] = [];
    for (let index = 0; index < 40; index += 1) {
      lines.push(index === 30 ? '한글 target' : `filler line ${index}`);
    }
    const content = `${lines.join('\n')}\n`;
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      setCursor(editor, 0, 0);
      await tick(60);
      // This window renders all 40 lines, so zoom in until line 30 is outside
      // the viewport: only auto-scroll can answer the query then.
      for (
        let step = 0;
        step < 8 &&
        editor.visibleRanges.some(
          (range) => range.start.line <= 30 && range.end.line >= 30
        );
        step += 1
      ) {
        await exec('workbench.action.zoomIn');
        await tick(200);
      }
      assert.equal(
        editor.visibleRanges.some(
          (range) => range.start.line <= 30 && range.end.line >= 30
        ),
        false,
        'target line must start off-screen'
      );
      // Let the zoom layout settle before flash reads the visible ranges.
      await tick(500);

      await exec('lazyvimFlash.flash');
      await typeText(editor, 'gr');

      assert.ok(
        await waitForVisibleLine(editor, 30, 4000),
        'chosung hit line not revealed'
      );
      const deadline = Date.now() + 4000;
      let state = await debugState();
      while (
        Date.now() < deadline &&
        !state.hits.some(
          (hit) => hit.line === 30 && hit.start === 0 && hit.end === 2 && hit.text === '한글'
        )
      ) {
        await tick(25);
        state = await debugState();
      }
      assert.equal(state.query, 'gr');
      assert.ok(
        state.hits.some(
          (hit) => hit.line === 30 && hit.start === 0 && hit.end === 2 && hit.text === '한글'
        ),
        'revealed line 30 must carry the 한글 chosung hit'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await exec('workbench.action.zoomReset');
      await tick(60);
      await escape();
      await closeActiveEditor();
    }
  });

  it('replacePreviousChar outside composition does not edit the document', async () => {
    const content = '한글 값 밥 flash';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await typeText(editor, 'fl');
      let state = await debugState();
      assert.equal(state.query, 'fl');

      await exec('replacePreviousChar', { text: 'ZZZ', replaceCharCnt: 1 });
      await tick();

      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'fl', 'replacePreviousChar must not touch the query');
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });
});
