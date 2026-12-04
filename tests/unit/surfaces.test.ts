import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveSurfaceEditor } from '../../src/surfaces.ts';

function editor(path: string) {
  const uri = { scheme: 'file', path, toString: () => `file://${path}` };
  return { document: { uri } };
}

const left = editor('/left.txt');
const right = editor('/right.txt');
const other = editor('/other.txt');

test('surfaces: the active editor wins', () => {
  assert.equal(
    resolveSurfaceEditor(right, left, [left, right], { uri: left.document.uri }),
    right
  );
});

test('surfaces: last focused editor is used when active is null and it is visible', () => {
  assert.equal(resolveSurfaceEditor(null, left, [left, right], undefined), left);
});

test('surfaces: a non-visible last focused editor is ignored', () => {
  assert.equal(
    resolveSurfaceEditor(null, other, [left, right], { uri: right.document.uri }),
    right
  );
});

test('surfaces: a text tab resolves the visible editor with that uri', () => {
  assert.equal(
    resolveSurfaceEditor(null, null, [left, right], { uri: right.document.uri }),
    right
  );
});

test('surfaces: a diff tab prefers the modified side, then the original', () => {
  assert.equal(
    resolveSurfaceEditor(null, null, [left, right], {
      original: left.document.uri,
      modified: right.document.uri,
    }),
    right
  );
  assert.equal(
    resolveSurfaceEditor(null, null, [left], {
      original: left.document.uri,
      modified: right.document.uri,
    }),
    left
  );
});

test('surfaces: a multi-diff tab prefers the last focused modified side', () => {
  const input = {
    textDiffs: [
      { original: other.document.uri, modified: left.document.uri },
      { original: other.document.uri, modified: right.document.uri },
    ],
  };
  assert.equal(resolveSurfaceEditor(null, right, [left, right], input), right);
  assert.equal(resolveSurfaceEditor(null, null, [left, right], input), left);
});

test('surfaces: a multi-diff tab falls back to the original when modified is hidden', () => {
  const input = {
    textDiffs: [{ original: left.document.uri, modified: right.document.uri }],
  };
  assert.equal(resolveSurfaceEditor(null, null, [left], input), left);
});

test('surfaces: webview and notebook inputs resolve to null', () => {
  assert.equal(resolveSurfaceEditor(null, null, [right], { viewType: 'mainThreadWebview' }), null);
  assert.equal(
    resolveSurfaceEditor(null, null, [right], {
      uri: right.document.uri,
      notebookType: 'jupyter-notebook',
    }),
    null
  );
});

test('surfaces: a custom editor uses a visible TextEditor for its uri, else refuses', () => {
  assert.equal(
    resolveSurfaceEditor(null, null, [right], {
      uri: right.document.uri,
      viewType: 'custom.editor',
    }),
    right
  );
  assert.equal(
    resolveSurfaceEditor(null, null, [other], {
      uri: right.document.uri,
      viewType: 'custom.editor',
    }),
    null
  );
});

test('surfaces: a single visible editor is the fallback', () => {
  assert.equal(resolveSurfaceEditor(null, null, [left], undefined), left);
});

test('surfaces: no active surface and several visible editors resolve to null', () => {
  assert.equal(resolveSurfaceEditor(null, null, [left, right], undefined), null);
});
