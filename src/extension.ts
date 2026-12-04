import type * as vscode from 'vscode';
import type { DebugState } from './shared';

/**
 * Stub activation. Replaced by the "extension" work item (SPEC-extension.md).
 *
 * The real implementation must export `activate(context)` / `deactivate()`
 * and register every command listed in package.json.
 */
export function activate(_context: vscode.ExtensionContext): void {
  // stub
}

export function deactivate(): void {
  // stub
}

/** Debug-state command contract (see SPEC-extension.md). */
export type { DebugState };
