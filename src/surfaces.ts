/**
 * Surface resolution for flash entry. Pure and vscode-free so the fallback
 * order is unit-testable; the extension adapts `TextEditor` to `SurfaceEditor`.
 */

/** Minimal structural view of the tab inputs relevant to flash. */
export interface SurfaceTabInput {
  uri?: unknown;
  original?: unknown;
  modified?: unknown;
  textDiffs?: unknown;
  notebookType?: unknown;
  viewType?: unknown;
}

/** Anything that carries a document uri (a `vscode.TextEditor` qualifies). */
export interface SurfaceEditor {
  readonly document: { readonly uri: { toString(): string } };
}

function isUriLike(value: unknown): value is { toString(): string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof value.toString === 'function' &&
    'scheme' in value &&
    typeof value.scheme === 'string' &&
    'path' in value &&
    typeof value.path === 'string'
  );
}

function sameUri(left: { toString(): string }, right: { toString(): string }): boolean {
  return left.toString() === right.toString();
}

function findEditor<T extends SurfaceEditor>(
  visible: readonly T[],
  uri: { toString(): string }
): T | undefined {
  return visible.find((editor) => sameUri(editor.document.uri, uri));
}

/**
 * Resolution order:
 * 1. `window.activeTextEditor`;
 * 2. the last focused editor if still visible;
 * 3. the active tab input (text, diff, multi-diff);
 * 4. a single visible text editor;
 * 5. `null` (webviews/custom editors/notebooks never fall through).
 */
export function resolveSurfaceEditor<T extends SurfaceEditor>(
  active: T | null | undefined,
  lastFocused: T | null | undefined,
  visible: readonly T[],
  input: SurfaceTabInput | undefined
): T | null {
  if (active) return active;

  if (lastFocused && visible.includes(lastFocused)) return lastFocused;

  if (input) {
    const fromTab = resolveFromTabInput(input, lastFocused, visible);
    // `null` means not a text surface; `undefined` allows step 4.
    if (fromTab !== undefined) return fromTab;
  }

  return visible.length === 1 ? visible[0] : null;
}

function resolveFromTabInput<T extends SurfaceEditor>(
  input: SurfaceTabInput,
  lastFocused: T | null | undefined,
  visible: readonly T[]
): T | null | undefined {
  if (typeof input.notebookType === 'string') {
    return null;
  }
  // Custom editors expose a `uri` too; they resolve the way a text tab does
  // when a TextEditor for that document is visible, and refuse otherwise.
  const isCustomEditor = typeof input.viewType === 'string';

  if (Array.isArray(input.textDiffs)) {
    const uris: Array<{ toString(): string }> = [];
    for (const entry of input.textDiffs) {
      if (entry === null || typeof entry !== 'object') continue;
      const modified = 'modified' in entry ? entry.modified : undefined;
      const original = 'original' in entry ? entry.original : undefined;
      const uri = isUriLike(modified) ? modified : isUriLike(original) ? original : undefined;
      if (uri) uris.push(uri);
    }
    if (uris.length === 0) return undefined;

    if (
      lastFocused &&
      visible.includes(lastFocused) &&
      uris.some((uri) => sameUri(uri, lastFocused.document.uri))
    ) {
      return lastFocused;
    }
    for (const uri of uris) {
      const editor = findEditor(visible, uri);
      if (editor) return editor;
    }
    return undefined;
  }

  const original = isUriLike(input.original) ? input.original : undefined;
  const modified = isUriLike(input.modified) ? input.modified : undefined;
  if (original || modified) {
    if (modified) {
      const fromModified = findEditor(visible, modified);
      if (fromModified) return fromModified;
    }
    if (original) {
      const fromOriginal = findEditor(visible, original);
      if (fromOriginal) return fromOriginal;
    }
    return undefined;
  }

  if (isUriLike(input.uri)) {
    const editor = findEditor(visible, input.uri);
    return editor ?? (isCustomEditor ? null : undefined);
  }

  return null;
}
