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

test('citation fields round-trip with the schema and reject non-text values', async () => {
  const { getSchema } = await import('@tiptap/core');
  const { visualExtensions } = await import('../src/lib/editor/visualExtensions.js');
  const { Card, Citation } = await import('../src/lib/editor/debateNodes.js');
  const { createTagDocument, parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const citation = {
    type: 'citation',
    attrs: { author: 'Smith', year: '2021', url: 'https://example.com' },
    content: [{ type: 'text', text: 'Original citation' }],
  };
  const schema = getSchema([...visualExtensions(), Card, Citation]);
  const doc = createTagDocument({ type: 'doc', content: [schema.nodeFromJSON(citation).toJSON()] });
  assert.equal(
    parseTagDocument(serializeTagDocument(doc)).content.content[0].attrs.author,
    'Smith'
  );
  assert.equal(doc.content.content[0].content[0].text, 'Original citation');
  assert.throws(
    () =>
      serializeTagDocument(
        createTagDocument({
          type: 'doc',
          content: [{ ...citation, attrs: { year: 2021 } }],
        })
      ),
    /Citation year must be a string/
  );
});

test('JSON document serializes Tiptap attribute objects without losing structured links', async () => {
  const { getSchema } = await import('@tiptap/core');
  const { visualExtensions } = await import('../src/lib/editor/visualExtensions.js');
  const { Card, Citation } = await import('../src/lib/editor/debateNodes.js');
  const { createTagDocument, parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const schema = getSchema([...visualExtensions(), Card, Citation]);
  const tiptap = schema
    .nodeFromJSON({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'wikiLink', attrs: { target: 'Other', alias: 'Source' } }],
        },
      ],
    })
    .toJSON();
  const parsed = parseTagDocument(serializeTagDocument(createTagDocument(tiptap)));
  assert.equal(parsed.content.content[0].content[0].attrs.target, 'Other');
  assert.equal(parsed.content.content[0].content[0].attrs.alias, 'Source');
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

test('JSON outlines include nested structured headings with editor positions', async () => {
  const { createTagDocument, serializeTagDocument, tagDocumentOutline } =
    await import('../src/lib/editor/tagDocument.js');
  const source = serializeTagDocument(
    createTagDocument({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan' }] },
        {
          type: 'card',
          content: [
            {
              type: 'heading',
              attrs: { level: 4 },
              content: [
                { type: 'text', text: 'See ' },
                { type: 'wikiLink', attrs: { target: 'Evidence', alias: 'source' } },
              ],
            },
          ],
        },
      ],
    })
  );
  assert.deepEqual(tagDocumentOutline(source), [
    { level: 2, text: 'Plan', position: 0 },
    { level: 4, text: 'See source', position: 7 },
  ]);
  assert.throws(() => tagDocumentOutline('{'), /Invalid document JSON/);
});

test('structured card and selection text use document nodes rather than Markdown serialization', async () => {
  const { getSchema } = await import('@tiptap/core');
  const { TextSelection, NodeSelection } = await import('@tiptap/pm/state');
  const { visualExtensions } = await import('../src/lib/editor/visualExtensions.js');
  const { Card, Citation, selectedCard } = await import('../src/lib/editor/debateNodes.js');
  const { tagDocumentNodeText } = await import('../src/lib/editor/tagDocument.js');
  const schema = getSchema([...visualExtensions(), Card, Citation]);
  const doc = schema.nodeFromJSON({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Outside' }] },
      {
        type: 'card',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'A *literal* ' },
              { type: 'wikiLink', attrs: { target: 'Evidence', alias: 'source' } },
            ],
          },
        ],
      },
    ],
  });
  let cardPosition;
  doc.descendants((node, pos) => {
    if (node.type.name === 'card') {
      cardPosition = pos;
    }
  });
  const selection = TextSelection.create(doc, cardPosition + 3, cardPosition + 12);
  assert.equal(tagDocumentNodeText(doc, selection.from, selection.to), ' *literal');
  assert.equal(tagDocumentNodeText(selectedCard(selection)), 'A *literal* source');
  assert.equal(selectedCard(NodeSelection.create(doc, cardPosition)).type.name, 'card');
  assert.equal(selectedCard(TextSelection.create(doc, 1)), null);
});

test('Tagline documents participate in vault indexing and preserve structured links on rename', async () => {
  const { createTagDocument, parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const {
    backlinkSnippets,
    buildIndex,
    displayName,
    isDocument,
    resolveLink,
    rewriteLinks,
    rewriteTagDocumentLinks,
  } = await import('../src/lib/vault/vault.js');
  const source = serializeTagDocument(
    Object.assign(
      createTagDocument({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'wikiLink', attrs: { target: 'Other', alias: 'another file' } }],
          },
        ],
      }),
      { metadata: { tags: ['policy'] } }
    )
  );
  const paths = ['Folder/Source.tagdoc', 'Folder/Other.tagdoc'];
  const index = buildIndex({
    'Folder/Source.tagdoc': source,
    'Folder/Other.tagdoc': serializeTagDocument(createTagDocument()),
  });
  assert.equal(isDocument(paths[0]), true);
  assert.equal(displayName(paths[0]), 'Source');
  assert.equal(resolveLink('Other', paths), 'Folder/Other.tagdoc');
  assert.deepEqual(index.links['Folder/Source.tagdoc'], ['Folder/Other.tagdoc']);
  assert.deepEqual(backlinkSnippets(source, paths[0], paths[1], paths), ['another file']);
  assert.deepEqual(backlinkSnippets(source, paths[0], paths[0], paths), []);
  assert.deepEqual(index.tags.policy, ['Folder/Source.tagdoc']);

  const rewritten = rewriteTagDocumentLinks(
    source,
    'Folder/Other.tagdoc',
    'Folder/Renamed.tagdoc',
    paths
  );
  assert.equal(
    parseTagDocument(rewritten).content.content[0].content[0].attrs.target,
    'Folder/Renamed'
  );
  assert.equal(
    rewriteLinks('[[Other.tagdoc]]', 'Folder/Other.tagdoc', 'Folder/Renamed.tagdoc', paths),
    '[[Folder/Renamed]]'
  );
});
test('sample vault contains editable JSON notes with structured debate evidence', async () => {
  const { SAMPLE_VAULT } = require('../electron/sampleVault.cjs');
  const { parseTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const notes = Object.entries(SAMPLE_VAULT).filter(([file]) => file.endsWith('.tagdoc'));
  assert.ok(notes.length > 0);
  assert.equal(
    Object.keys(SAMPLE_VAULT).some((file) => file.endsWith('.md')),
    false
  );
  const documents = notes.map(([, source]) => parseTagDocument(source));
  assert.ok(
    documents.some((document) => document.content.content.some((node) => node.type === 'card'))
  );
});
