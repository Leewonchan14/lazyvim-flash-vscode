import * as vscode from 'vscode';
import type { FlashSession } from './flash';
import type { FlashMode, Phase, SearchMode } from './shared';

/** Query text as shown by the status bar / prompt (`…` when empty). */
export function flashDisplayQuery(flash: FlashSession): string {
  return flash.query.length > 0 ? flash.query : '…';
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

function queryLabel(mode: FlashMode): string {
  switch (mode) {
    case 'symbol':
      return 'sym';
    case 'scope':
      return 'scope';
    case 'line':
      return 'line';
    case 'word':
      return 'word';
    default:
      return 's';
  }
}

/** Exact status bar text (codicons included, as VS Code receives them). */
export function formatStatus(phase: Phase, flash: FlashSession | null): string {
  if (phase === 'flash' && flash) {
    return `${statusIcon(flash.mode)} ${queryLabel(flash.mode)}: ${flashDisplayQuery(flash)} · ${flashHitCount(flash)}`;
  }
  return '$(zap) FLASH';
}

/** Prompt decoration text shown at the primary active line. */
export function formatFlashPrompt(flash: FlashSession): string {
  return ` ⟨ ${queryLabel(flash.mode)}:${flashDisplayQuery(flash)} · ${flashHitCount(flash)} ⟩`;
}

/** Mode-specific debug search label (`exact` for text). */
export function searchModeOf(flash: FlashSession | null): SearchMode | null {
  if (!flash) return null;
  return flash.mode === 'text' ? 'exact' : flash.mode;
}

/** The single status bar item owned by the extension. */
export class StatusBar implements vscode.Disposable {
  readonly item: vscode.StatusBarItem;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.item.command = 'lazyvimFlash.flash';
    this.item.tooltip = 'LazyVim Flash — Alt+F to flash';
    this.item.text = formatStatus('off', null);
  }

  update(phase: Phase, flash: FlashSession | null, visible: boolean): void {
    this.item.text = formatStatus(phase, flash);
    if (visible) this.item.show();
    else this.item.hide();
  }

  dispose(): void {
    this.item.dispose();
  }
}
