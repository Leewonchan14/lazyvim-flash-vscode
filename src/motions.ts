import * as vscode from 'vscode';

/** Word characters per SPEC-extension: `[\p{L}\p{N}_]`. */
export function isWordChar(character: string | undefined): boolean {
  return character !== undefined && /[\p{L}\p{N}_]/u.test(character);
}

function lineLength(document: vscode.TextDocument, line: number): number {
  return document.lineAt(line).text.length;
}

function characterAt(
  document: vscode.TextDocument,
  line: number,
  character: number
): string | undefined {
  const text = document.lineAt(line).text;
  return character >= 0 && character < text.length ? text[character] : undefined;
}

/** Start of the next word in reading order; clamps to the document end. */
export function wordForward(
  document: vscode.TextDocument,
  position: vscode.Position
): vscode.Position {
  const lastLine = document.lineCount - 1;
  let line = position.line;
  let character = position.character;
  let length = lineLength(document, line);

  // From the middle of a word, first skip to its end.
  if (isWordChar(characterAt(document, line, character))) {
    while (character < length && isWordChar(characterAt(document, line, character))) {
      character++;
    }
  }

  for (;;) {
    if (character >= length) {
      if (line >= lastLine) {
        return new vscode.Position(lastLine, lineLength(document, lastLine));
      }
      line++;
      character = 0;
      length = lineLength(document, line);
      continue;
    }
    if (isWordChar(characterAt(document, line, character))) {
      return new vscode.Position(line, character);
    }
    character++;
  }
}

/** Start of the previous word (current word when inside one); clamps to (0,0). */
export function wordBackward(
  document: vscode.TextDocument,
  position: vscode.Position
): vscode.Position {
  let line = position.line;
  let character = position.character;

  if (character > 0 && isWordChar(characterAt(document, line, character - 1))) {
    while (character > 0 && isWordChar(characterAt(document, line, character - 1))) {
      character--;
    }
    return new vscode.Position(line, character);
  }

  character--;
  for (;;) {
    if (character < 0) {
      if (line === 0) return new vscode.Position(0, 0);
      line--;
      character = lineLength(document, line) - 1;
      continue;
    }
    if (isWordChar(characterAt(document, line, character))) {
      while (character > 0 && isWordChar(characterAt(document, line, character - 1))) {
        character--;
      }
      return new vscode.Position(line, character);
    }
    character--;
  }
}

/** Last character of the next word (current word when in its middle). */
export function wordEnd(
  document: vscode.TextDocument,
  position: vscode.Position
): vscode.Position {
  const lastLine = document.lineCount - 1;
  let line = position.line;
  let character = position.character;
  let length = lineLength(document, line);

  if (character < length && isWordChar(characterAt(document, line, character))) {
    if (character + 1 < length && isWordChar(characterAt(document, line, character + 1))) {
      while (
        character + 1 < length &&
        isWordChar(characterAt(document, line, character + 1))
      ) {
        character++;
      }
      return new vscode.Position(line, character);
    }
    // Already at the end of a word: advance to the next one.
    character++;
  } else if (character >= length) {
    line++;
    character = 0;
  } else {
    character++;
  }

  for (;;) {
    if (line > lastLine) {
      return new vscode.Position(lastLine, Math.max(0, lineLength(document, lastLine) - 1));
    }
    length = lineLength(document, line);
    if (character >= length) {
      line++;
      character = 0;
      continue;
    }
    if (isWordChar(characterAt(document, line, character))) {
      while (
        character + 1 < length &&
        isWordChar(characterAt(document, line, character + 1))
      ) {
        character++;
      }
      return new vscode.Position(line, character);
    }
    character++;
  }
}

/** Index of the first non-whitespace character (`^`). */
export function firstNonBlank(text: string): number {
  const match = /^\s*/u.exec(text);
  return match ? match[0].length : 0;
}

/**
 * Build a whole-line selection with `activeLine` as the moving end.
 * Works in both directions: `start.character` is 0 and `end.character` is the
 * bottom line's length for the linewise range between the two lines.
 */
export function linewiseSelection(
  document: vscode.TextDocument,
  anchorLine: number,
  activeLine: number
): vscode.Selection {
  if (activeLine >= anchorLine) {
    return new vscode.Selection(
      new vscode.Position(anchorLine, 0),
      new vscode.Position(activeLine, lineLength(document, activeLine))
    );
  }
  return new vscode.Selection(
    new vscode.Position(anchorLine, lineLength(document, anchorLine)),
    new vscode.Position(activeLine, 0)
  );
}

/** One character to the left; wraps to the end of the previous line. */
export function moveLeft(
  document: vscode.TextDocument,
  position: vscode.Position
): vscode.Position {
  if (position.character > 0) {
    return new vscode.Position(position.line, position.character - 1);
  }
  if (position.line === 0) return new vscode.Position(0, 0);
  const previousLine = position.line - 1;
  return new vscode.Position(previousLine, lineLength(document, previousLine));
}

/** Line delta for `Ctrl+d`/`Ctrl+u`: `max(2, floor(visibleLineCount / 2))`. */
export function halfPageLineDelta(editor: vscode.TextEditor): number {
  let visibleLines = 0;
  for (const range of editor.visibleRanges) {
    visibleLines += Math.max(1, range.end.line - range.start.line + 1);
  }
  if (visibleLines === 0) visibleLines = 20;
  return Math.max(2, Math.floor(visibleLines / 2));
}
