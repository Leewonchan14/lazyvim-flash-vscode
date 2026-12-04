import * as vscode from 'vscode';
import type { LabeledHit, SearchHit } from './shared';

export interface DecorationCounts {
  match: number;
  label: number;
  charHint: number;
  prompt: number;
}

export const ZERO_DECORATION_COUNTS: DecorationCounts = {
  match: 0,
  label: 0,
  charHint: 0,
  prompt: 0,
};

const LABEL_STYLE: vscode.DecorationRenderOptions = {
  before: {
    color: '#1b1b1b',
    backgroundColor: '#ff9d2e',
    fontWeight: 'bold',
    // Spec-approved fallback for the negative margin: keeps the badge at the
    // hit's first character without shifting/overlapping surrounding text.
    margin: '0 0.1ch 0 0',
  },
};

/** Creates the four decoration types once per activation and renders a flash. */
export class DecorationManager implements vscode.Disposable {
  private readonly matchType: vscode.TextEditorDecorationType;
  private readonly labelType: vscode.TextEditorDecorationType;
  private readonly charHintType: vscode.TextEditorDecorationType;
  private readonly promptType: vscode.TextEditorDecorationType;

  constructor() {
    this.matchType = vscode.window.createTextEditorDecorationType({
      backgroundColor: 'rgba(255, 164, 60, 0.22)',
      border: '1px solid rgba(255, 164, 60, 0.45)',
      borderRadius: '2px',
    });
    this.labelType = vscode.window.createTextEditorDecorationType(LABEL_STYLE);
    this.charHintType = vscode.window.createTextEditorDecorationType(LABEL_STYLE);
    this.promptType = vscode.window.createTextEditorDecorationType({
      after: {
        color: '#ffb26b',
        backgroundColor: 'rgba(28, 28, 28, 0.92)',
        border: '1px solid rgba(255, 158, 46, 0.45)',
        margin: '0 0 0 0.4ch',
      },
    });
  }

  apply(
    editor: vscode.TextEditor,
    hits: readonly SearchHit[],
    labeled: readonly LabeledHit[],
    promptText: string,
    charMode: boolean
  ): DecorationCounts {
    const matchRanges = hits.map(
      (hit) => new vscode.Range(hit.line, hit.start, hit.line, hit.end)
    );

    const badgeOptions: vscode.DecorationOptions[] = labeled.map((hit) => ({
      range: new vscode.Range(hit.line, hit.start, hit.line, hit.start),
      renderOptions: { before: { contentText: hit.label } },
    }));

    const activeLine = editor.selection.active.line;
    const lineText = editor.document.lineAt(activeLine).text;
    const promptCharacter = Math.max(0, lineText.length - 1);
    const promptRange = new vscode.Range(activeLine, promptCharacter, activeLine, promptCharacter);

    // Exactly one badge per labeled hit: char flash renders on charHintType,
    // exact/fuzzy flash on labelType. The other type stays empty.
    const labelBadges = charMode ? [] : badgeOptions;
    const charHintBadges = charMode ? badgeOptions : [];

    editor.setDecorations(this.matchType, matchRanges);
    editor.setDecorations(this.labelType, labelBadges);
    editor.setDecorations(this.charHintType, charHintBadges);
    editor.setDecorations(this.promptType, [
      { range: promptRange, renderOptions: { after: { contentText: promptText } } },
    ]);

    return {
      match: matchRanges.length,
      label: labelBadges.length,
      charHint: charHintBadges.length,
      prompt: 1,
    };
  }

  clear(editor: vscode.TextEditor): void {
    editor.setDecorations(this.matchType, []);
    editor.setDecorations(this.labelType, []);
    editor.setDecorations(this.charHintType, []);
    editor.setDecorations(this.promptType, []);
  }

  dispose(): void {
    this.matchType.dispose();
    this.labelType.dispose();
    this.charHintType.dispose();
    this.promptType.dispose();
  }
}
