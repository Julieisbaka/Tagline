const { test } = require('node:test');
const assert = require('node:assert/strict');

test('structured evidence nodes preserve editable text and marks in Tiptap JSON', async () => {
  const { getSchema } = await import('@tiptap/core');
  const { visualExtensions } = await import('../src/lib/editor/visualExtensions.js');
  const { Card, Citation } = await import('../src/lib/editor/debateNodes.js');
  const schema = getSchema([...visualExtensions(), Card, Citation]);
  const original = {
    type: 'doc',
    content: [
      {
        type: 'card',
        content: [
          { type: 'heading', attrs: { level: 4 }, content: [{ type: 'text', text: 'Claim' }] },
          {
            type: 'citation',
            content: [
              { type: 'text', marks: [{ type: 'bold' }], text: 'Author 2024' },
              { type: 'text', text: ' — Source' },
            ],
          },
          {
            type: 'paragraph',
            content: [{ type: 'text', marks: [{ type: 'highlight' }], text: 'Evidence' }],
          },
        ],
      },
    ],
  };
  const doc = schema.nodeFromJSON(original);
  doc.check();
  const reloaded = schema.nodeFromJSON(doc.toJSON());
  reloaded.check();
  assert.deepEqual(reloaded.toJSON(), doc.toJSON());
  assert.equal(reloaded.textContent, 'ClaimAuthor 2024 — SourceEvidence');
  assert.equal(reloaded.firstChild.child(1).firstChild.marks[0].type.name, 'bold');
  assert.equal(reloaded.firstChild.child(2).firstChild.marks[0].type.name, 'highlight');
});

test('structured evidence rejects empty cards and block content inside citations', async () => {
  const { getSchema } = await import('@tiptap/core');
  const { visualExtensions } = await import('../src/lib/editor/visualExtensions.js');
  const { Card, Citation } = await import('../src/lib/editor/debateNodes.js');
  const schema = getSchema([...visualExtensions(), Card, Citation]);
  for (const invalid of [
    { type: 'doc', content: [{ type: 'card' }] },
    {
      type: 'doc',
      content: [{ type: 'citation', content: [{ type: 'paragraph' }] }],
    },
  ]) {
    assert.throws(() => schema.nodeFromJSON(invalid).check(), /Invalid content/);
  }
});
