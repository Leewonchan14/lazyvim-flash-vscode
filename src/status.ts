import * as vscode from 'vscode';
import type { FlashSession } from './flash';
import type { FlashMode, Phase, SearchMode } from './shared';

/** Short mode label used by the status bar and prompt. */
export function modeLabel(mode: FlashMode): string {
  switch (mode) {
    case 'symbol':
      return 'SYM';
    case 'scope':
      return 'SCOPE';
    case 'line':
      return 'LINE';
    case 'word':
      return 'WORD';
    default:
      return 'FLASH';
  }
}

/** Query text as shown by the status bar / prompt (`…` when empty). */
export function queryToken(flash: FlashSession): string {
  return flash.query.length > 0 ? `“${flash.query}”` : '…';
}

/** Number of labeled hits across every surface. */
export function flashHitCount(flash: FlashSession): number {
  let count = 0;
  for (const surface of flash.surfaces) count += surface.labeled.length;
  return count;
}

function statusIcon(mode: FlashMode): string {
  switch (mode) {
    case 'symbol':
      return '$(symbol-class)';
    case 'scope':
      return '$(bracket)';
    case 'line':
      return '$(list-unordered)';
    case 'word':
      return '$(symbol-word)';
    default:
      return '$(zap)';
  }
}

/** Exact status bar text (codicons included, as VS Code receives them). */
export function formatStatus(phase: Phase, flash: FlashSession | null): string {
  if (phase === 'flash' && flash) {
    return `${statusIcon(flash.mode)} ${modeLabel(flash.mode)} ${queryToken(flash)} · ${flashHitCount(flash)}`;
  }
  return '$(zap) FLASH';
}

/** Prompt decoration text shown at the primary active line. */
export function formatFlashPrompt(flash: FlashSession): string {
  const token = `${queryToken(flash)} · ${flashHitCount(flash)}`;
  return flash.mode === 'text' ? token : `${modeLabel(flash.mode)} ${token}`;
}

/** Mode-specific debug search label (`exact` for text). */
export function searchModeOf(flash: FlashSession | null): SearchMode | null {
  if (!flash) return null;
  return flash.mode === 'text' ? 'exact' : flash.mode;
}

const STATUS_BACKGROUND = new vscode.ThemeColor('statusBarItem.warningBackground');

/** The single status bar item owned by the extension. */
export class StatusBar implements vscode.Disposable {
  readonly item: vscode.StatusBarItem;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.item.name = 'LazyVim Flash';
    this.item.command = 'lazyvimFlash.flash';
    this.item.tooltip = 'LazyVim Flash — Alt+F to flash';
    this.item.text = formatStatus('off', null);
  }

  update(phase: Phase, flash: FlashSession | null, visible: boolean): void {
    this.item.text = formatStatus(phase, flash);
    const active = phase === 'flash';
    this.item.backgroundColor = active ? STATUS_BACKGROUND : undefined;
    if (visible) this.item.show();
    else this.item.hide();
  }

  dispose(): void {
    this.item.dispose();
  }
}
