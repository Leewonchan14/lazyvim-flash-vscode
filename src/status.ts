import * as vscode from 'vscode';
import type { FlashSession } from './flash';
import type { Phase } from './shared';

/** Query text as shown by the status bar / prompt (`…` when empty). */
export function flashDisplayQuery(flash: FlashSession): string {
  return flash.query.length > 0 ? flash.query : '…';
}

/** Exact status bar text (codicons included, as VS Code receives them). */
export function formatStatus(phase: Phase, flash: FlashSession | null): string {
  if (phase === 'flash' && flash) {
    return `$(zap) s: ${flashDisplayQuery(flash)} · ${flash.hits.length}`;
  }
  return '$(zap) FLASH';
}

/** Prompt decoration text shown at the active line, e.g. ` ⟨ s:fla · 7 ⟩`. */
export function formatFlashPrompt(flash: FlashSession): string {
  return ` ⟨ s:${flashDisplayQuery(flash)} · ${flash.hits.length} ⟩`;
}

/** The single status bar item owned by the extension. */
export class StatusBar implements vscode.Disposable {
  readonly item: vscode.StatusBarItem;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.item.command = 'lazyvimFlash.flash';
    this.item.tooltip = 'LazyVim Flash — Alt+S to flash';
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
