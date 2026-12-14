const { test } = require('node:test');
const assert = require('node:assert/strict');

test('editor modes honor explicit per-type values and fall back to visual', async () => {
  const { defaultEditorMode } = await import('../src/lib/editor/editorModes.js');
  const settings = {
    editorMode: 'edit',
    flowEditorMode: 'visual',
    canvasEditorMode: 'invalid',
  };
  assert.equal(defaultEditorMode(settings, 'case.tagdoc'), 'edit');
  assert.equal(defaultEditorMode(settings, 'debate.FLOW'), 'visual');
  assert.equal(defaultEditorMode(settings, 'map.CANVAS'), 'visual');
  assert.equal(defaultEditorMode(settings, null), 'edit');
  assert.equal(defaultEditorMode({ editorMode: 'read' }, 'case.tagdoc'), 'visual');
});
