import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as vscode from 'vscode';
import type { DebugState } from '../../../src/shared';

export const EXTENSION_ID = 'leewonchan14.lazyvim-flash-vscode';

export function repoRoot(): string {
  return process.env.LAZYVIM_FLASH_REPO_ROOT ?? path.resolve(__dirname, '..');
}

export function fixturePath(): string {
  return path.join(repoRoot(), 'tests', 'fixtures', 'sample.ts');
}

/** Wait for the extension's async state updates / editor changes to settle. */
export async function tick(ms = 30): Promise<void> {
  await delay(ms);
}

/** Poll until VS Code reports `editor` as the active text editor. */
export async function waitForActiveEditor(
  editor: vscode.TextEditor,
  timeoutMs = 2500
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (vscode.window.activeTextEditor === editor) return;
    await delay(20);
  }
}

/**
 * Poll until `editor.selections` stops changing across consecutive polls.
 * The extension host's cached selection view can lag behind direct writes.
 */
export async function settleSelection(
  editor: vscode.TextEditor,
  timeoutMs = 2000
): Promise<void> {
  const snapshot = (): string =>
    JSON.stringify([
      editor.selections.length,
      ...editor.selections.map((selection) => [
        selection.anchor.line,
        selection.anchor.character,
        selection.active.line,
        selection.active.character,
      ]),
    ]);

  const deadline = Date.now() + timeoutMs;
  let previous = snapshot();
  let stable = 0;
  while (Date.now() < deadline) {
    await delay(20);
    const current = snapshot();
    if (current === previous) {
      stable += 1;
      if (stable >= 3) return;
      continue;
    }
    stable = 0;
    previous = current;
  }
}

export async function exec<T>(command: string, ...args: unknown[]): Promise<T> {
  return (await vscode.commands.executeCommand<T>(command, ...args)) as T;
}

/** Poll until `line` is inside the editor's rendered (visible) ranges. */
export async function waitForVisibleLine(
  editor: vscode.TextEditor,
  line: number,
  timeoutMs = 4000
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (
      editor.visibleRanges.some(
        (range) => range.start.line <= line && range.end.line >= line
      )
    ) {
      return true;
    }
    await delay(25);
  }
  return false;
}

/** Poll until the editor reports the expected primary selection. */
export async function waitForSelection(
  editor: vscode.TextEditor,
  anchor: { line: number; character: number },
  active: { line: number; character: number },
  timeoutMs = 3000
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const selection = editor.selection;
    if (
      selection.anchor.line === anchor.line &&
      selection.anchor.character === anchor.character &&
      selection.active.line === active.line &&
      selection.active.character === active.character
    ) {
      return true;
    }
    await delay(20);
  }
  return false;
}

export async function ensureActivated(): Promise<vscode.Extension<unknown>> {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `extension ${EXTENSION_ID} is not available in this host`);
  if (!extension.isActive) {
    await extension.activate();
  }
  return extension;
}

/** Open `tests/fixtures/sample.ts`, put the cursor at (0,0) and settle. */
export async function openFixture(): Promise<vscode.TextEditor> {
  await ensureActivated();
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(fixturePath()));
  const editor = await vscode.window.showTextDocument(document, {
    preview: false,
    preserveFocus: false,
  });
  // Flash only searches rendered lines; wait for the fixture's last content
  // line before tests measure hits.
  await waitForVisibleLine(editor, 9);
  const start = new vscode.Position(0, 0);
  editor.selection = new vscode.Selection(start, start);
  await settleSelection(editor);
  return editor;
}

/** Open an untitled scratch document with fixed content. */
export async function openScratch(content: string): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument({
    content,
    language: 'plaintext',
  });
  const editor = await vscode.window.showTextDocument(document, {
    preview: false,
    preserveFocus: false,
  });
  const contentLines = content.replace(/\n$/, '').split('\n').length;
  await waitForVisibleLine(editor, Math.max(0, contentLines - 1));
  await tick();
  return editor;
}

/** The extension overrides `type`; while flash is off it must pass through. */
export async function typeText(editor: vscode.TextEditor, text: string): Promise<void> {
  await exec('type', { text });
  await tick();
  await settleSelection(editor);
}

export async function press(editor: vscode.TextEditor, char: string): Promise<void> {
  await typeText(editor, char);
}

export async function escape(): Promise<void> {
  await exec('lazyvimFlash.escape');
  await tick();
  const editor = vscode.window.activeTextEditor;
  if (editor) await settleSelection(editor);
}

export async function enter(): Promise<void> {
  await exec('lazyvimFlash.acceptNearest');
  await tick();
  const editor = vscode.window.activeTextEditor;
  if (editor) await settleSelection(editor);
}

export async function backspace(): Promise<void> {
  await exec('lazyvimFlash.backspace');
  await tick();
  const editor = vscode.window.activeTextEditor;
  if (editor) await settleSelection(editor);
}

export async function debugState(): Promise<DebugState> {
  await ensureActivated();
  return exec<DebugState>('lazyvimFlash._debugState');
}

/** Close the active editor without saving; never a file write. */
export async function closeActiveEditor(): Promise<void> {
  await exec('workbench.action.revertAndCloseActiveEditor');
  await tick();
}

/** Leave flash (if active), then report the state. */
export async function ensureOff(editor: vscode.TextEditor): Promise<DebugState> {
  let state = await debugState();
  for (let i = 0; i < 3 && state.phase !== 'off'; i += 1) {
    await escape();
    state = await debugState();
  }
  assert.equal(state.phase, 'off', 'failed to leave flash');
  assert.equal(editor.document.isDirty, false, 'ensureOff left the document dirty');
  return state;
}

/** Fresh fixture editor with flash off. */
export async function freshFixture(): Promise<vscode.TextEditor> {
  const editor = await openFixture();
  if (editor.document.isDirty) {
    await exec('workbench.action.files.revert');
    await tick();
  }
  assert.equal(editor.document.isDirty, false, 'fixture document is still dirty after revert');
  await ensureOff(editor);
  return editor;
}

export function lineText(editor: vscode.TextEditor, line: number): string {
  return editor.document.lineAt(line).text;
}

export function setCursor(
  editor: vscode.TextEditor,
  line: number,
  character: number
): void {
  const position = new vscode.Position(line, character);
  editor.selection = new vscode.Selection(position, position);
}

export function assertPristine(
  editor: vscode.TextEditor,
  originalText: string
): void {
  assert.equal(editor.document.getText(), originalText, 'document text changed');
  assert.equal(editor.document.isDirty, false, 'document became dirty');
}

export function assertPosition(
  position: vscode.Position,
  line: number,
  character: number,
  message?: string
): void {
  assert.equal(position.line, line, `${message ?? 'position'} line`);
  assert.equal(position.character, character, `${message ?? 'position'} character`);
}
