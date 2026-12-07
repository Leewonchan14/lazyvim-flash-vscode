import * as vscode from 'vscode';
import type { LabelPlacement, LabeledHit, SearchHit } from './shared';

export interface DecorationCounts {
  match: number;
  label: number;
  prompt: number;
}

export const ZERO_DECORATION_COUNTS: DecorationCounts = {
  match: 0,
  label: 0,
  prompt: 0,
};

/** Multi-line hits (scope mode) carry their end line out-of-band. */
type RangedHit = SearchHit & { endLine?: number };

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

const LABEL_AFTER_STYLE: vscode.DecorationRenderOptions = {
  after: {
    color: '#1b1b1b',
    backgroundColor: '#ff9d2e',
    fontWeight: 'bold',
    margin: '0 0 0 0.1ch',
  },
};

/** Creates the decoration types once per activation and renders a flash. */
export class DecorationManager implements vscode.Disposable {
  private readonly matchType: vscode.TextEditorDecorationType;
  private readonly labelBeforeType: vscode.TextEditorDecorationType;
  private readonly labelAfterType: vscode.TextEditorDecorationType;
  private readonly promptType: vscode.TextEditorDecorationType;

  constructor() {
    this.matchType = vscode.window.createTextEditorDecorationType({
      backgroundColor: 'rgba(255, 164, 60, 0.22)',
      border: '1px solid rgba(255, 164, 60, 0.45)',
      borderRadius: '2px',
    });
    this.labelBeforeType = vscode.window.createTextEditorDecorationType(LABEL_STYLE);
    this.labelAfterType = vscode.window.createTextEditorDecorationType(LABEL_AFTER_STYLE);
    const promptAfter: vscode.ThemableDecorationAttachmentRenderOptions = {
      color: new vscode.ThemeColor('lazyvimFlash.statusForeground'),
      backgroundColor: new vscode.ThemeColor('lazyvimFlash.statusBackground'),
      fontWeight: 'bold',
      margin: '0 0 0 0.8ch',
      border: '1px solid rgba(0, 0, 0, 0.25)',
    };
    this.promptType = vscode.window.createTextEditorDecorationType({ after: promptAfter });
  }

  /**
   * Render one surface. `promptText` is null for non-primary surfaces (no
   * prompt decoration there). Returns the counts applied on this surface.
   */
  apply(
    editor: vscode.TextEditor,
    hits: readonly SearchHit[],
    labeled: readonly LabeledHit[],
    promptText: string | null,
    placement: LabelPlacement
  ): DecorationCounts {
    const matchRanges = hits.map((hit) => {
      const endLine = (hit as RangedHit).endLine ?? hit.line;
      return new vscode.Range(hit.line, hit.start, endLine, hit.end);
    });

    // Exactly one badge per labeled hit, before the start or after the end.
    const labelRanges: vscode.DecorationOptions[] = labeled.map((hit) => {
      const position =
        placement === 'after'
          ? new vscode.Position((hit as RangedHit).endLine ?? hit.line, hit.end)
          : new vscode.Position(hit.line, hit.start);
      return {
        range: new vscode.Range(position, position),
        renderOptions:
          placement === 'after'
            ? { after: { contentText: hit.label } }
            : { before: { contentText: hit.label } },
      };
    });

    const promptOptions: vscode.DecorationOptions[] = [];
    if (promptText !== null) {
      const activeLine = editor.selection.active.line;
      const lineText = editor.document.lineAt(activeLine).text;
      // End-of-line position: an `after` decoration here must not split the
      // last character of the line (it rendered as `flas⟨…⟩h` at len-1).
      const promptCharacter = lineText.length;
      promptOptions.push({
        range: new vscode.Range(activeLine, promptCharacter, activeLine, promptCharacter),
        renderOptions: { after: { contentText: ` ${promptText} ` } },
      });
    }

    editor.setDecorations(this.matchType, matchRanges);
    editor.setDecorations(
      placement === 'after' ? this.labelBeforeType : this.labelAfterType,
      []
    );
    editor.setDecorations(
      placement === 'after' ? this.labelAfterType : this.labelBeforeType,
      labelRanges
    );
    editor.setDecorations(this.promptType, promptOptions);

    return {
      match: matchRanges.length,
      label: labelRanges.length,
      prompt: promptOptions.length,
    };
  }

  clear(editor: vscode.TextEditor): void {
    editor.setDecorations(this.matchType, []);
    editor.setDecorations(this.labelBeforeType, []);
    editor.setDecorations(this.labelAfterType, []);
    editor.setDecorations(this.promptType, []);
  }

  dispose(): void {
    this.matchType.dispose();
    this.labelBeforeType.dispose();
    this.labelAfterType.dispose();
    this.promptType.dispose();
  }
}
