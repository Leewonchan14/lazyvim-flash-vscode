import * as vscode from 'vscode';
import type { FlashSession } from './flash';
import type { Phase } from './shared';

export function flashModeLabel(mode: FlashSession['mode']): 's' | 'S' | 'f' {
  if (mode === 'fuzzy') return 'S';
  if (mode === 'char') return 'f';
  return 's';
}

/** Query text as shown by the status bar / prompt (char flash shows its target). */
export function flashDisplayQuery(flash: FlashSession): string {
  if (flash.mode === 'char') return flash.charTarget ?? '…';
  return flash.query.length > 0 ? flash.query : '…';
}

/** Exact status bar text (codicons included, as VS Code receives them). */
export function formatStatus(phase: Phase, flash: FlashSession | null): string {
  switch (phase) {
    case 'nav':
      return '$(zap) NAV';
    case 'visual':
    case 'visualLine':
      return '$(zap) VIS';
    case 'flash':
      if (flash) {
        return `$(zap) ${flashModeLabel(flash.mode)}: ${flashDisplayQuery(flash)} · ${flash.hits.length}`;
      }
      return '$(zap) FLASH';
    default:
      return '$(zap) FLASH';
  }
}

/** Prompt decoration text shown at the active line, e.g. ` ⟨ s:fla · 7 ⟩`. */
export function formatFlashPrompt(flash: FlashSession): string {
  return ` ⟨ ${flashModeLabel(flash.mode)}:${flashDisplayQuery(flash)} · ${flash.hits.length} ⟩`;
}

/** The single status bar item owned by the extension. */
export class StatusBar implements vscode.Disposable {
  readonly item: vscode.StatusBarItem;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.item.command = 'lazyvimFlash.toggleNavMode';
    this.item.text = formatStatus('off', null);
    this.item.show();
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
