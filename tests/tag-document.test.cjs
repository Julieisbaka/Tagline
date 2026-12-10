const { test } = require('node:test');
const assert = require('node:assert/strict');

test('JSON document preserves metadata and structured evidence on a round trip', async () => {
  const { createTagDocument, parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const doc = createTagDocument({
    type: 'doc',
    content: [
      {
        type: 'card',
        content: [
          {
            type: 'citation',
            content: [{ type: 'text', marks: [{ type: 'bold' }], text: 'Smith 2024' }],
          },
          {
            type: 'paragraph',
            content: [{ type: 'text', marks: [{ type: 'highlight' }], text: 'Evidence' }],
          },
        ],
      },
    ],
  });
  doc.metadata = { tags: ['policy'], details: { author: 'Smith' } };
  assert.deepEqual(parseTagDocument(serializeTagDocument(doc)), doc);
});

test('JSON document rejects malformed, newer, or unrepresentable content without dropping it', async () => {
  const { createTagDocument, parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  assert.throws(() => parseTagDocument('{'), /Invalid document JSON/);
  assert.throws(
    () =>
      parseTagDocument(
        '{"type":"tagline-document","version":1,"metadata":{"number":1e1000},"content":{"type":"doc"}}'
      ),
    /JSON cannot preserve/
  );
  assert.throws(
    () => serializeTagDocument({ ...createTagDocument(), version: 2 }),
    /Unsupported document version/
  );
  assert.throws(
    () => serializeTagDocument({ ...createTagDocument(), extra: true }),
    /Unknown document field/
  );
  assert.throws(
    () => serializeTagDocument({ ...createTagDocument(), metadata: { lost: undefined } }),
    /JSON cannot preserve/
  );
  assert.throws(
    () => serializeTagDocument({ ...createTagDocument(), metadata: { invalid: NaN } }),
    /JSON cannot preserve/
  );
  const circular = createTagDocument();
  circular.metadata.self = circular;
  assert.throws(() => serializeTagDocument(circular), /circular reference/);
  assert.throws(
    () =>
      serializeTagDocument(createTagDocument({ type: 'doc', content: [{ type: 'futureNode' }] })),
    /Unknown document node/
  );
  assert.throws(
    () =>
      serializeTagDocument(
        createTagDocument({
          type: 'doc',
          content: [{ type: 'paragraph', attrs: { unsupported: 'data' } }],
        })
      ),
    /Unknown paragraph attributes field/
  );
  assert.throws(
    () =>
      serializeTagDocument(
        createTagDocument({
          type: 'doc',
          content: [{ type: 'citation', content: [{ type: 'paragraph' }] }],
        })
      ),
    /Invalid document content/
  );
});

test('JSON document search text preserves inline formatting boundaries and visible links', async () => {
  const { createTagDocument, serializeTagDocument, tagDocumentText } =
    await import('../src/lib/editor/tagDocument.js');
  const content = {
    type: 'doc',
    content: [
      {
        type: 'card',
        content: [
          {
            type: 'heading',
            attrs: { level: 4 },
            content: [
              { type: 'text', text: 'Clean ' },
              { type: 'text', marks: [{ type: 'bold' }], text: 'energy' },
            ],
          },
          {
            type: 'citation',
            content: [{ type: 'text', text: 'Smith 2024' }],
          },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'See ' },
              { type: 'wikiLink', attrs: { target: 'Grid', alias: 'power' } },
              { type: 'hardBreak' },
              { type: 'text', text: 'Evidence' },
            ],
          },
        ],
      },
    ],
  };
  assert.equal(
    tagDocumentText(serializeTagDocument(createTagDocument(content))),
    'Clean energy\nSmith 2024\nSee power\nEvidence'
  );
  assert.throws(() => tagDocumentText('{'), /Invalid document JSON/);
});
