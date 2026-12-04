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

/**
 * Poll until `editor.selections` stops changing across two consecutive polls.
 * The extension host's cached selection view can lag behind direct writes.
 */
export async function settleSelection(
  editor: vscode.TextEditor,
  timeoutMs = 2500
): Promise<void> {
  const matchesTracked = async (): Promise<boolean | null> => {
    let tracked: DebugState;
    try {
      tracked = await debugState();
    } catch {
      return null;
    }
    if (
      !tracked.trackedCursor ||
      tracked.phase === 'flash' ||
      tracked.phase === 'off'
    ) {
      return null;
    }
    const active = editor.selection.active;
    const anchor = editor.selection.anchor;
    const cursorOk =
      active.line === tracked.trackedCursor.line &&
      active.character === tracked.trackedCursor.character;
    const anchorOk =
      !tracked.trackedAnchor ||
      (anchor.line === tracked.trackedAnchor.line &&
        anchor.character === tracked.trackedAnchor.character);
    return cursorOk && anchorOk;
  };

  const deadline = Date.now() + timeoutMs;
  let previous = '';
  for (;;) {
    await delay(20);
    const state = await matchesTracked();
    if (state === true) return;
    const current = JSON.stringify([
      editor.selections.length,
      ...editor.selections.map((selection) => [
        selection.anchor.line,
        selection.anchor.character,
        selection.active.line,
        selection.active.character,
      ]),
    ]);
    if (state === null && current === previous) return;
    previous = current;
    if (Date.now() >= deadline) return;
  }
}

export async function exec<T>(command: string, ...args: unknown[]): Promise<T> {
  return (await vscode.commands.executeCommand<T>(command, ...args)) as T;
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
  const start = new vscode.Position(0, 0);
  editor.selection = new vscode.Selection(start, start);
  await tick();
  return editor;
}

/** `type` command route (the extension overrides `type` while nav is on). */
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

export async function toggleNav(): Promise<void> {
  await exec('lazyvimFlash.toggleNavMode');
  await tick();
  const editor = vscode.window.activeTextEditor;
  if (editor) await settleSelection(editor);
}

/** Leave every nav-layer phase and any flash session, then report the state. */
export async function ensureOff(editor: vscode.TextEditor): Promise<DebugState> {
  let state = await debugState();
  for (let i = 0; i < 3 && state.phase !== 'off'; i += 1) {
    if (state.phase === 'flash' || state.phase === 'visual' || state.phase === 'visualLine') {
      await escape();
    } else {
      await toggleNav();
    }
    state = await debugState();
  }
  assert.equal(state.phase, 'off', 'failed to turn the navigation layer off');
  assert.equal(editor.document.isDirty, false, 'ensureOff left the document dirty');
  return state;
}

/** Turn the nav layer on (from any phase), ending up in `phase === 'nav'`. */
export async function enterNav(_editor: vscode.TextEditor): Promise<DebugState> {
  let state = await debugState();
  for (let i = 0; i < 3 && state.phase !== 'nav'; i += 1) {
    if (state.phase === 'off') {
      await toggleNav();
    } else {
      await escape();
    }
    state = await debugState();
  }
  assert.equal(state.phase, 'nav', 'failed to enter nav mode');
  assert.equal(state.navMode, true, 'navMode context is not set in nav phase');
  return state;
}

/** Fresh fixture editor with the navigation layer off. */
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
