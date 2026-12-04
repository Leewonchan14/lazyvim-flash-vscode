/**
 * Structural views of VS Code's DocumentSymbol / SelectionRange results, so
 * the flattening logic stays unit-testable without importing `vscode`.
 */

export interface SymbolPositionLike {
  line: number;
  character: number;
}

export interface SymbolRangeLike {
  start: SymbolPositionLike;
  end: SymbolPositionLike;
}

export interface SymbolNodeLike {
  name: string;
  range: SymbolRangeLike;
  selectionRange: SymbolRangeLike;
  children?: readonly SymbolNodeLike[];
}

export interface SymbolHitLike {
  name: string;
  line: number;
  start: number;
  endLine: number;
  end: number;
}

/** Depth-first flattening, document order. */
export function flattenSymbols(
  _symbols: readonly SymbolNodeLike[]
): SymbolNodeLike[] {
  throw new Error('flattenSymbols is implemented in the v41-symbols worktree');
}

/** One hit per symbol, on its name (`selectionRange`). */
export function symbolHits(
  _symbols: readonly SymbolNodeLike[]
): SymbolHitLike[] {
  throw new Error('symbolHits is implemented in the v41-symbols worktree');
}

/** Enclosing ranges → hits, innermost (smallest) first. */
export function scopeHits(
  _ranges: readonly SymbolRangeLike[]
): SymbolHitLike[] {
  throw new Error('scopeHits is implemented in the v41-symbols worktree');
}
