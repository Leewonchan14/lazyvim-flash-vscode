import * as vscode from 'vscode';
import type { LabelPlacement } from './shared';

/** Default label charset from package.json (`lazyvimFlash.labelCharset`). */
export const DEFAULT_LABEL_CHARSET = 'asdfghjklqwertyuiopzxcvbnm';

export interface FlashConfig {
  /** Deduplicated label characters, whitespace removed. Never empty. */
  labelCharset: string;
  smartCase: boolean;
  showStatusBar: boolean;
  autoScroll: boolean;
  multiWindow: boolean;
  labelReuse: boolean;
  labelPlacement: LabelPlacement;
  /** Match Hangul through dubeolsik key streams (prefix matching). */
  koreanJamo: boolean;
  /** Match Hangul through initial-consonant key streams. */
  koreanChosung: boolean;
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

/** Normalize the configured badge placement. */
export function normalizeLabelPlacement(raw: string | undefined | null): LabelPlacement {
  return raw === 'after' ? 'after' : 'before';
}

/** Read the current `lazyvimFlash.*` settings. Values are re-read per use. */
export function readConfig(): FlashConfig {
  const configuration = vscode.workspace.getConfiguration('lazyvimFlash');
  return {
    labelCharset: normalizeLabelCharset(
      configuration.get<string>('labelCharset', DEFAULT_LABEL_CHARSET)
    ),
    smartCase: configuration.get<boolean>('smartCase', true),
    showStatusBar: configuration.get<boolean>('showStatusBar', true),
    autoScroll: configuration.get<boolean>('autoScroll', true),
    multiWindow: configuration.get<boolean>('multiWindow', true),
    labelReuse: configuration.get<boolean>('labelReuse', true),
    labelPlacement: normalizeLabelPlacement(
      configuration.get<string>('labelPlacement', 'before')
    ),
    koreanJamo: configuration.get<boolean>('koreanJamo', true),
    koreanChosung: configuration.get<boolean>('koreanChosung', true),
  };
}
