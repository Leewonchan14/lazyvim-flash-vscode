import * as vscode from 'vscode';

/** Default label charset from package.json (`lazyvimFlash.labelCharset`). */
export const DEFAULT_LABEL_CHARSET = 'asdfghjklqwertyuiopzxcvbnm';

export interface FlashConfig {
  /** Deduplicated label characters, whitespace removed. Never empty. */
  labelCharset: string;
  smartCase: boolean;
  autoExitNavOnUnmappedKey: boolean;
  showStatusBar: boolean;
}

/**
 * Normalize a configured charset: keep one copy of each UTF-16 code unit,
 * drop whitespace, and fall back to the package.json default when nothing is
 * left. Order is preserved.
 */
export function normalizeLabelCharset(raw: string | undefined | null): string {
  const source = raw ?? DEFAULT_LABEL_CHARSET;
  const seen = new Set<string>();
  let result = '';
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (/\s/u.test(character)) continue;
    if (seen.has(character)) continue;
    seen.add(character);
    result += character;
  }
  return result.length > 0 ? result : DEFAULT_LABEL_CHARSET;
}

/** Read the current `lazyvimFlash.*` settings. Values are re-read per use. */
export function readConfig(): FlashConfig {
  const configuration = vscode.workspace.getConfiguration('lazyvimFlash');
  return {
    labelCharset: normalizeLabelCharset(
      configuration.get<string>('labelCharset', DEFAULT_LABEL_CHARSET)
    ),
    smartCase: configuration.get<boolean>('smartCase', true),
    autoExitNavOnUnmappedKey: configuration.get<boolean>('autoExitNavOnUnmappedKey', true),
    showStatusBar: configuration.get<boolean>('showStatusBar', true),
  };
}
