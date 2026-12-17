/**
 * Data-driven helpers for the v4.1 E2E matrix (`matrix.test.ts`).
 *
 * The matrix intentionally uses only the public extension surface: real
 * commands (`vscode.commands.executeCommand`), real `type` events, real
 * editors, and the `lazyvimFlash._debugState` contract from SPEC-v4.1 §3.
 * No helper reaches into extension internals.
 *
 * `MatrixDebugState` widens the shipped `DebugState` with the v4.1 fields. The
 * `src/` tree is owned by other worktrees in this split, so the matrix must not
 * depend on those typings having landed yet; the cast happens at one boundary
 * (`state()`), every assertion below stays strongly typed.
 */
import * as assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import * as vscode from 'vscode';
import {
  debugState,
  ensureActivated,
  exec,
  freshFixture,
  settleSelection,
  tick,
  typeText,
  waitForSelection,
  waitForVisibleLine,
} from './helpers';

export type MatrixMode = 'text' | 'symbol' | 'scope' | 'line' | 'word';

export interface MatrixHit {
  surface?: number;
  label: string;
  line: number;
  start: number;
  end: number;
  text: string;
}

export interface MatrixSurface {
  uri: string;
  hits: number;
  labels: number;
}

export interface MatrixDebugState {
  phase: 'off' | 'flash';
  mode: MatrixMode | null;
  searchMode: 'exact' | 'symbol' | 'scope' | 'line' | 'word' | null;
  query: string;
  hits: MatrixHit[];
  surfaces: MatrixSurface[];
  decorations: { match: number; label: number; prompt: number };
  statusText: string;
  canReturn: boolean;
  historyDepth: number;
  labelPlacement: 'before' | 'after';
  autoScroll: boolean;
  multiWindow: boolean;
}

export interface Point {
  line: number;
  character: number;
}

export interface HitPosition {
  line: number;
  start: number;
  end: number;
}

export const ZERO_DECORATIONS = { match: 0, label: 0, prompt: 0 } as const;

export const DEFAULT_CHARSET = 'asdfghjklqwertyuiopzxcvbnm';

export interface QueryShape {
  id: string;
  token: string;
  query: string;
  /** Query reaches `token` through dubeolsik jamo keys (no literal Hangul). */
  jamo?: boolean;
}

/**
 * Lower/upper/mixed/digits/punctuation/Korean/emoji. The Korean shape is
 * searched with dubeolsik keys; typing the Hangul text directly converts to
 * those same keys.
 */
export const SHAPES: readonly QueryShape[] = [
  { id: 'lower', token: 'flash', query: 'flash' },
  { id: 'upper', token: 'FLASH', query: 'FLASH' },
  { id: 'mixed', token: 'FlAsH', query: 'FlAsH' },
  { id: 'digits', token: 'v41', query: 'v41' },
  { id: 'punct', token: 'm.f', query: 'm.f' },
  { id: 'korean', token: '한글', query: 'gksrmf', jamo: true },
  { id: 'emoji', token: '🚀', query: '🚀' },
];

/** Unicode shapes dedicated to the Korean/Unicode category. */
export const UNICODE_SHAPES: readonly QueryShape[] = [
  { id: 'korean-hangul', token: '한글', query: 'gksrmf', jamo: true },
  { id: 'korean-flash', token: '플래시', query: 'vmffotl', jamo: true },
  { id: 'korean-search', token: '검색', query: 'rjator', jamo: true },
  { id: 'emoji-rocket', token: '🚀', query: '🚀' },
  { id: 'emoji-target', token: '🎯', query: '🎯' },
];

export const OCCURRENCE_COUNTS = [0, 1, 2, 3, 6, 10, 26, 30] as const;

export const CURSOR_PLACEMENTS = ['start', 'middle', 'end'] as const;
export type CursorPlacement = (typeof CURSOR_PLACEMENTS)[number];

// --------------------------------------------------------------- debug state

export async function state(): Promise<MatrixDebugState> {
  return (await debugState()) as unknown as MatrixDebugState;
}

/** Configured label cap (charset length after dedupe/whitespace removal). */
export function labelCap(): number {
  const configured = vscode.workspace.getConfiguration('lazyvimFlash').get<string>(
    'labelCharset',
    DEFAULT_CHARSET
  );
  const seen = new Set<string>();
  let count = 0;
  for (const character of configured) {
    if (/\s/u.test(character)) continue;
    if (seen.has(character)) continue;
    seen.add(character);
    count += 1;
  }
  return count > 0 ? count : DEFAULT_CHARSET.length;
}

export async function waitForState(
  predicate: (current: MatrixDebugState) => boolean,
  timeoutMs = 4000
): Promise<MatrixDebugState> {
  const deadline = Date.now() + timeoutMs;
  let current = await state();
  while (Date.now() < deadline) {
    if (predicate(current)) return current;
    await delay(25);
    current = await state();
  }
  return current;
}

export async function waitForEditorPosition(
  editor: vscode.TextEditor,
  position: Point,
  timeoutMs = 3000
): Promise<boolean> {
  return waitForSelection(
    editor,
    { line: position.line, character: position.character },
    { line: position.line, character: position.character },
    timeoutMs
  );
}

export async function waitForActiveDocument(
  uri: string,
  timeoutMs = 3500
): Promise<vscode.TextEditor | undefined> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const active = vscode.window.activeTextEditor;
    if (active?.document.uri.toString() === uri) return active;
    await delay(25);
  }
  return vscode.window.activeTextEditor;
}

// -------------------------------------------------------------- doc builders

export function docLines(text: string): string[] {
  if (text.length === 0) return [''];
  return text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n');
}

/**
 * A document with exactly `count` occurrences of `token`, at most six per
 * line so occurrence counts up to 30 stay inside one rendered screen.
 */
export function occurrenceDoc(token: string, count: number): string {
  if (count <= 0) return 'no match on this line\nand none here either\n';
  const lines: string[] = [];
  let remaining = count;
  let index = 0;
  while (remaining > 0) {
    const take = Math.min(6, remaining);
    const parts: string[] = [];
    for (let i = 0; i < take; i += 1) parts.push(token);
    lines.push(`L${index} ${parts.join(' ')}`);
    remaining -= take;
    index += 1;
  }
  return `${lines.join('\n')}\n`;
}

/** Every literal occurrence of `needle` in `text` (UTF-16 offsets). */
export function findOccurrences(text: string, needle: string): HitPosition[] {
  const result: HitPosition[] = [];
  if (needle.length === 0) return result;
  const lines = docLines(text);
  for (let line = 0; line < lines.length; line += 1) {
    const source = lines[line];
    let from = 0;
    for (;;) {
      const index = source.indexOf(needle, from);
      if (index < 0) break;
      result.push({ line, start: index, end: index + needle.length });
      from = index + needle.length;
    }
  }
  return result;
}

/** First non-whitespace character of every non-blank line. */
export function lineStartPositions(content: string): HitPosition[] {
  const positions: HitPosition[] = [];
  docLines(content).forEach((text, line) => {
    const match = /\S/u.exec(text);
    if (match) positions.push({ line, start: match.index, end: match.index + 1 });
  });
  return positions;
}

/** Unicode word starts: letter/number/underscore after a non-word character. */
export function wordStartPositions(content: string): HitPosition[] {
  const positions: HitPosition[] = [];
  const lines = docLines(content);
  for (let line = 0; line < lines.length; line += 1) {
    const source = lines[line];
    let offset = 0;
    let previousWord = false;
    for (const character of source) {
      const isWord = /[\p{L}\p{N}_]/u.test(character);
      if (isWord && !previousWord) {
        positions.push({ line, start: offset, end: offset + character.length });
      }
      previousWord = isWord;
      offset += character.length;
    }
  }
  return positions;
}

export function numberedLines(count: number, prefix = 'line'): string {
  const lines: string[] = [];
  for (let index = 0; index < count; index += 1) {
    lines.push(`${index % 4 === 3 ? '  ' : ''}${prefix}${index}`);
  }
  return `${lines.join('\n')}\n`;
}

export function twoWordLines(count: number): string {
  const lines: string[] = [];
  for (let index = 0; index < count; index += 1) {
    lines.push(`word${index}a word${index}b`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Long document whose only hit for `token` is on `hitLine`. Lines 0..2 stay
 * visible; the hit line is far below any default viewport.
 */
export function longDocument(token: string, hitLine: number, totalLines = 120): string {
  const lines: string[] = [];
  for (let index = 0; index < totalLines; index += 1) {
    lines.push(index === hitLine ? `  ${token} here` : `padding line ${index}`);
  }
  return `${lines.join('\n')}\n`;
}

export function placementPosition(
  editor: vscode.TextEditor,
  placement: CursorPlacement
): vscode.Position {
  const last = editor.document.lineCount - 1;
  if (placement === 'start') return new vscode.Position(0, 0);
  if (placement === 'middle') {
    const line = Math.max(0, Math.floor(last / 2));
    return new vscode.Position(line, Math.min(2, editor.document.lineAt(line).text.length));
  }
  const line = Math.max(0, last - 1);
  return new vscode.Position(line, editor.document.lineAt(line).text.length);
}

// ------------------------------------------------------------- editor driving

export async function openCaseDoc(
  content: string,
  waitLastLine = true
): Promise<vscode.TextEditor> {
  await ensureActivated();
  const document = await vscode.workspace.openTextDocument({
    content,
    language: 'plaintext',
  });
  const editor = await vscode.window.showTextDocument(document, {
    preview: false,
    preserveFocus: false,
  });
  const lastLine = Math.max(
    0,
    document.lineCount - (content.length > 0 && content.endsWith('\n') ? 2 : 1)
  );
  await waitForVisibleLine(editor, waitLastLine ? lastLine : 0, 3000);
  await tick(40);
  return editor;
}

/**
 * Escape, then close what the case opened. Multi-window cases leave a split,
 * so fall back to `closeAllEditors`; every matrix case owns its documents.
 */
export async function cleanupEditors(): Promise<void> {
  try {
    await exec('lazyvimFlash.escape');
  } catch {
    // The worktree may not register the command yet; other worktrees do.
  }
  await tick(20);
  // Discard any scratch edit before closing so no save dialog can block the
  // next case. Matrix cases never save.
  try {
    await exec('workbench.action.files.revert');
  } catch {
    // Non-revertible editors are already clean.
  }
  await tick(20);
  try {
    await exec('workbench.action.closeAllEditors');
  } catch {
    // Closing is best effort: the next case opens fresh documents.
  }
  await tick(40);
}

export async function withScratch(
  content: string,
  body: (editor: vscode.TextEditor) => Promise<void>,
  waitLastLine = true
): Promise<void> {
  const editor = await openCaseDoc(content, waitLastLine);
  try {
    await body(editor);
  } finally {
    await cleanupEditors();
  }
}

export async function withFixture(
  body: (editor: vscode.TextEditor) => Promise<void>
): Promise<void> {
  const editor = await freshFixture();
  try {
    await body(editor);
  } finally {
    await cleanupEditors();
  }
}

export interface TwoColumnDocs {
  left: vscode.TextEditor;
  right: vscode.TextEditor;
  leftUri: string;
  rightUri: string;
}

export async function openTwoColumnDocs(
  leftContent: string,
  rightContent: string
): Promise<TwoColumnDocs> {
  await ensureActivated();
  const leftDocument = await vscode.workspace.openTextDocument({
    content: leftContent,
    language: 'plaintext',
  });
  const left = await vscode.window.showTextDocument(leftDocument, {
    viewColumn: vscode.ViewColumn.One,
    preview: false,
    preserveFocus: false,
  });
  await waitForVisibleLine(left, Math.max(0, leftDocument.lineCount - 2), 3000);

  const rightDocument = await vscode.workspace.openTextDocument({
    content: rightContent,
    language: 'plaintext',
  });
  const right = await vscode.window.showTextDocument(rightDocument, {
    viewColumn: vscode.ViewColumn.Two,
    preview: false,
    preserveFocus: false,
  });
  await waitForVisibleLine(right, Math.max(0, rightDocument.lineCount - 2), 3000);

  // Re-focus the left column so the matrix starts flash on the primary surface.
  await vscode.window.showTextDocument(leftDocument, {
    viewColumn: vscode.ViewColumn.One,
    preview: false,
    preserveFocus: false,
  });
  await tick(150);
  return {
    left,
    right,
    leftUri: leftDocument.uri.toString(),
    rightUri: rightDocument.uri.toString(),
  };
}

export async function withTwoColumnDocs(
  leftContent: string,
  rightContent: string,
  body: (docs: TwoColumnDocs) => Promise<void>
): Promise<void> {
  const docs = await openTwoColumnDocs(leftContent, rightContent);
  try {
    await body(docs);
  } finally {
    await cleanupEditors();
  }
}

export async function setFlashSetting(key: string, value: unknown): Promise<void> {
  await vscode.workspace
    .getConfiguration('lazyvimFlash')
    .update(key, value, vscode.ConfigurationTarget.Global);
  await tick(60);
}

export async function startFlash(command = 'lazyvimFlash.flash'): Promise<void> {
  await exec(command);
  await tick(50);
}

/** Type the whole query in one `type` event (never a single label char). */
export async function typeQuery(editor: vscode.TextEditor, text: string): Promise<void> {
  if (text.length === 0) return;
  await typeText(editor, text);
}

export async function pressLabel(editor: vscode.TextEditor, label: string): Promise<void> {
  await typeText(editor, label);
  await tick(50);
  await settleSelection(editor);
}

export async function placeCursor(
  editor: vscode.TextEditor,
  line: number,
  character: number
): Promise<void> {
  const position = new vscode.Position(line, character);
  editor.selection = new vscode.Selection(position, position);
  await settleSelection(editor);
}

export async function selectRange(
  editor: vscode.TextEditor,
  anchorLine: number,
  anchorCharacter: number,
  activeLine: number,
  activeCharacter: number
): Promise<void> {
  editor.selection = new vscode.Selection(
    new vscode.Position(anchorLine, anchorCharacter),
    new vscode.Position(activeLine, activeCharacter)
  );
  await settleSelection(editor);
}

// -------------------------------------------------------------- assertions

export function hitKey(hit: { line: number; start: number }): string {
  return `${hit.line}:${hit.start}`;
}

export function sortedHitKeys(hits: readonly { line: number; start: number }[]): string[] {
  return hits.map(hitKey).sort();
}

export function assertHitSet(
  current: MatrixDebugState,
  expected: readonly { line: number; start: number }[]
): void {
  assert.deepEqual(sortedHitKeys(current.hits), sortedHitKeys(expected));
}

export function assertHitSubset(
  current: MatrixDebugState,
  expected: readonly { line: number; start: number }[]
): void {
  const allowed = new Set(expected.map(hitKey));
  for (const hit of current.hits) {
    assert.ok(allowed.has(hitKey(hit)), `unexpected hit ${hitKey(hit)}`);
  }
}

export function assertLabelsUnique(hits: readonly { label: string }[]): void {
  const labels = hits.map((hit) => hit.label);
  assert.equal(new Set(labels).size, labels.length, 'duplicate label');
  for (const label of labels) assert.ok(label.length === 1, `bad label ${label}`);
}

export function assertOff(current: MatrixDebugState): void {
  assert.equal(current.phase, 'off');
  assert.equal(current.query, '');
  assert.deepEqual(current.hits, []);
  assert.deepEqual(current.decorations, { ...ZERO_DECORATIONS });
}

export function assertFlash(current: MatrixDebugState, mode: MatrixMode): void {
  assert.equal(current.phase, 'flash');
  assert.equal(current.mode, mode);
  assert.equal(current.searchMode, mode === 'text' ? 'exact' : mode);
}

export function selectionKey(selection: vscode.Selection): string {
  return `${selection.anchor.line}:${selection.anchor.character}>${selection.active.line}:${selection.active.character}`;
}

export function assertSelectionSet(
  editor: vscode.TextEditor,
  expected: ReadonlyArray<{ anchor: Point; active: Point }>
): void {
  const actual = editor.selections.map(selectionKey).sort();
  const wanted = expected
    .map(
      (entry) =>
        `${entry.anchor.line}:${entry.anchor.character}>${entry.active.line}:${entry.active.character}`
    )
    .sort();
  assert.deepEqual(actual, wanted);
}

export function point(line: number, character: number): Point {
  return { line, character };
}

/** Assert the active selection spans `anchor` → `active` (either direction). */
export function assertSelectionEnds(
  editor: vscode.TextEditor,
  anchor: Point,
  active: Point
): void {
  assert.equal(editor.selection.anchor.line, anchor.line, 'anchor line');
  assert.equal(editor.selection.anchor.character, anchor.character, 'anchor character');
  assert.equal(editor.selection.active.line, active.line, 'active line');
  assert.equal(editor.selection.active.character, active.character, 'active character');
}

/**
 * Untitled scratch documents report `isDirty === true` from creation, so the
 * matrix's non-edit invariant is text equality, not VS Code's dirty flag.
 * File-backed fixtures additionally stay non-dirty.
 */
export function assertTextUnchanged(
  editor: vscode.TextEditor,
  original: string
): void {
  assert.equal(editor.document.getText(), original, 'document text changed');
  if (editor.document.uri.scheme === 'file') {
    assert.equal(editor.document.isDirty, false, 'file-backed document became dirty');
  }
}

/** Re-activate a matrix editor after `backToOrigin` may have focused another. */
export async function refocusEditor(editor: vscode.TextEditor): Promise<void> {
  if (vscode.window.activeTextEditor !== editor) {
    await vscode.window.showTextDocument(editor.document, {
      preview: false,
      preserveFocus: false,
    });
  }
  await tick(30);
  await settleSelection(editor);
}
