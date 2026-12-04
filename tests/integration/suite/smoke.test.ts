import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { describe, itSmoke } from './harness';
import { EXTENSION_ID, openFixture, tick } from './helpers';

describe('smoke', () => {
  itSmoke('extension is installed and activates', async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} is not installed`);
    await extension.activate();
    assert.equal(extension.isActive, true);
  });

  itSmoke('fixture opens with 10 lines', async () => {
    const editor = await openFixture();
    const contentLines = editor.document.getText().replace(/\n$/, '').split('\n');
    assert.equal(contentLines.length, 10);
    // VS Code counts the trailing newline as an extra empty line.
    assert.equal(editor.document.lineCount, 11);
    assert.ok(editor.document.lineAt(0).text.startsWith('// flash fixture'));
  });

  itSmoke('built-in typing still works in a scratch document', async () => {
    const document = await vscode.workspace.openTextDocument({
      content: '',
      language: 'plaintext',
    });
    await vscode.window.showTextDocument(document, { preview: false });
    await tick();

    await vscode.commands.executeCommand('type', { text: 'x' });
    await tick();
    assert.equal(document.getText(), 'x');

    // Revert the scratch buffer so closing it needs no save dialog.
    await vscode.commands.executeCommand('undo');
    await tick();
    assert.equal(document.getText(), '');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await tick();
  });
});
