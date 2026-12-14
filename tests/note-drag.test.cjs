const { test } = require('node:test');
const assert = require('node:assert/strict');

test('note drags accept existing notes and use exact vault paths', async () => {
  const { draggedNotePath, draggedNoteLink, hasNoteDrag, VAULT_PATH_TYPE, NOTE_LINK_TYPE } =
    await import('../src/lib/vault/noteDrag.js');
  const transfer = (type, value) => ({
    types: [type],
    getData: (key) => (key === type ? value : ''),
  });
  const paths = ['Beta.tagdoc', 'Nested/Beta.tagdoc', 'Round.flow'];
  assert.equal(
    draggedNotePath(transfer(VAULT_PATH_TYPE, 'Nested/Beta.tagdoc'), paths),
    'Nested/Beta.tagdoc'
  );
  assert.equal(draggedNotePath(transfer(NOTE_LINK_TYPE, 'Beta.tagdoc'), paths), 'Beta.tagdoc');
  assert.equal(
    draggedNotePath(transfer(NOTE_LINK_TYPE, 'Nested/Beta.tagdoc'), paths),
    'Nested/Beta.tagdoc'
  );
  assert.equal(draggedNotePath(transfer(VAULT_PATH_TYPE, 'Round.flow'), paths), null);
  assert.equal(draggedNotePath(transfer(VAULT_PATH_TYPE, 'Nested'), paths), null);
  assert.equal(draggedNotePath(transfer(VAULT_PATH_TYPE, 'Other.tagdoc'), paths), null);
  assert.equal(hasNoteDrag(transfer('text/plain', 'Beta.tagdoc')), false);
  assert.equal(draggedNoteLink('Nested/Beta.tagdoc'), '[[Nested/Beta.tagdoc]]');
  assert.throws(() => draggedNoteLink('a#b.tagdoc'), /Cannot link/);
  assert.throws(() => draggedNoteLink('a|b.tagdoc'), /Cannot link/);
  assert.throws(() => draggedNoteLink('a]b.tagdoc'), /Cannot link/);
});
