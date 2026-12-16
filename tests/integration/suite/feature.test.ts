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

  it('Hangul input is ignored in flash mode; dubeolsik keys still search it', async () => {
    const editor = await freshFixture();
    const originalText = editor.document.getText();

    await exec('lazyvimFlash.flash');
    await typeText(editor, '한글');
    let state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.query, '', 'Hangul must not enter the flash query');
    assert.deepEqual(state.hits, []);
    assert.match(state.statusText, /FLASH … · 0/);
    assert.equal(editor.document.getText(), originalText);
    assert.equal(editor.selection.isEmpty, true);

    // A mixed chunk drops only the Hangul characters and keeps Latin input.
    await typeText(editor, '한g');
    state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.query, 'g');

    // English dubeolsik keys still find the Korean text.
    await typeText(editor, 'ks');
    state = await debugState();
    assert.equal(state.phase, 'flash');
    assert.equal(state.query, 'gks');
    assert.equal(state.hits.length, 3);
    for (const hit of state.hits) assert.equal(hit.text, '한');
    assert.match(state.statusText, /gks/);

    const koreanLine = 6;
    const expectedStart = lineText(editor, koreanLine).indexOf('한글');
    assert.ok(expectedStart >= 0, 'fixture line 6 must contain 한글');
    const target = state.hits.find(
      (hit) => hit.line === koreanLine && hit.start === expectedStart
    );
    assert.ok(target, 'line 6 한 must be labeled');

    await typeText(editor, target.label);
    assert.equal((await debugState()).phase, 'off');
    assertPosition(editor.selection.active, koreanLine, expectedStart);

    // Non-text flash modes ignore Hangul too: symbol search keeps every match.
    await exec('lazyvimFlash.symbolFlash');
    let symbolState = await debugState();
    assert.equal(symbolState.phase, 'flash');
    assert.equal(symbolState.mode, 'symbol');
    const symbolCount = symbolState.hits.length;
    assert.ok(symbolCount > 0, 'fixture exposes symbols');
    await typeText(editor, '한');
    symbolState = await debugState();
    assert.equal(symbolState.phase, 'flash');
    assert.equal(symbolState.query, '', 'Hangul must not filter symbols');
    assert.equal(symbolState.hits.length, symbolCount);
    await escape();
    assert.equal((await debugState()).phase, 'off');

    await ensureOff(editor);
    assertPristine(editor, originalText);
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

  it('korean IME composition events are ignored while flash is active', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await exec('compositionStart');

      await exec('type', { text: 'ㅎ' });
      await tick();
      assert.equal((await debugState()).query, '');
      assertScratchPristine(editor, content, dirtyAtEntry);

      await exec('replacePreviousChar', { text: '하', replaceCharCnt: 1 });
      await tick();
      assert.equal((await debugState()).query, '');
      assertScratchPristine(editor, content, dirtyAtEntry);

      await exec('replacePreviousChar', { text: '한', replaceCharCnt: 1 });
      await tick();
      assert.equal((await debugState()).query, '');

      await exec('compositionEnd');
      await tick();

      const state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, '', 'composed Hangul must not enter the query');
      assert.deepEqual(state.hits, []);
      assert.match(state.statusText, /FLASH … · 0/);
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
    }
  });

  it('backspace after ignored IME composition stays alive with an empty query', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await exec('compositionStart');
      await exec('type', { text: 'ㅎ' });
      await tick();
      assert.equal((await debugState()).query, '');

      await backspace();
      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, '');
      assert.deepEqual(state.hits, []);
      assertScratchPristine(editor, content, dirtyAtEntry);

      await exec('compositionEnd');
      await tick();
      state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, '');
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

  it('latin input works after ignored korean composition without compositionEnd', async () => {
    const content = '한글 값 밥';
    const editor = await openScratch(content);
    const dirtyAtEntry = editor.document.isDirty;
    try {
      await exec('lazyvimFlash.flash');
      await exec('compositionStart');

      await exec('type', { text: 'ㅎ' });
      await tick();
      assert.equal((await debugState()).query, '');

      await exec('replacePreviousChar', { text: '하', replaceCharCnt: 1 });
      await tick();
      assert.equal((await debugState()).query, '');

      await exec('replacePreviousChar', { text: '한', replaceCharCnt: 1 });
      await tick();

      // No compositionEnd: ignored Hangul must not lock out Latin input.
      await typeText(editor, 'gks');
      let state = await debugState();
      assert.equal(state.phase, 'flash');
      assert.equal(state.query, 'gks');
      const target = state.hits.find(
        (hit) => hit.line === 0 && hit.start === 0 && hit.text === '한'
      );
      assert.ok(target, 'dubeolsik gks must label 한');

      await typeText(editor, target.label);

      state = await debugState();
      assert.equal(state.phase, 'off', 'label jump must end flash without compositionEnd');
      assert.ok(
        await waitForSelection(editor, { line: 0, character: 0 }, { line: 0, character: 0 }),
        'label jump after ignored composition did not settle'
      );
      assertScratchPristine(editor, content, dirtyAtEntry);
    } finally {
      await escape();
      await closeActiveEditor();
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
