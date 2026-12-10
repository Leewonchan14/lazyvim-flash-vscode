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
  symbols: readonly SymbolNodeLike[]
): SymbolNodeLike[] {
  const flat: SymbolNodeLike[] = [];
  const visit = (nodes: readonly SymbolNodeLike[]): void => {
    for (const node of nodes) {
      flat.push(node);
      if (node.children && node.children.length > 0) visit(node.children);
    }
  };
  visit(symbols);
  return flat;
}

/** One hit per symbol, on its name (`selectionRange`). */
export function symbolHits(
  symbols: readonly SymbolNodeLike[]
): SymbolHitLike[] {
  return flattenSymbols(symbols).map((symbol) => ({
    name: symbol.name,
    line: symbol.selectionRange.start.line,
    start: symbol.selectionRange.start.character,
    endLine: symbol.selectionRange.end.line,
    end: symbol.selectionRange.end.character,
  }));
}

/**
 * Enclosing ranges → hits, innermost (smallest) first.
 * Zero-length ranges and exact duplicates are dropped; names are empty.
 */
export function scopeHits(
  ranges: readonly SymbolRangeLike[]
): SymbolHitLike[] {
  const unique = new Map<string, SymbolRangeLike>();
  for (const range of ranges) {
    const { start, end } = range;
    if (
      start.line === end.line &&
      start.character === end.character
    ) {
      continue;
    }
    const key = `${start.line}:${start.character}-${end.line}:${end.character}`;
    if (!unique.has(key)) unique.set(key, range);
  }

  // Innermost = latest start; on equal starts, the earlier end is smaller.
  const sorted = [...unique.values()].sort(
    (a, b) =>
      b.start.line - a.start.line ||
      b.start.character - a.start.character ||
      a.end.line - b.end.line ||
      a.end.character - b.end.character
  );

  return sorted.map((range) => ({
    name: '',
    line: range.start.line,
    start: range.start.character,
    endLine: range.end.line,
    end: range.end.character,
  }));
}
