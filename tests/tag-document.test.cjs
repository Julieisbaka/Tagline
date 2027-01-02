const { test } = require('node:test');
const assert = require('node:assert/strict');

test('published TagDoc example is a valid structured document', async () => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const { parseTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const page = await fs.readFile(path.join(__dirname, '../docs/tagdoc-format.mdx'), 'utf8');
  const example = /```json\s*\n([\s\S]*?)\n```/.exec(page);
  assert.ok(example, 'TagDoc reference must include a JSON example');
  const document = parseTagDocument(example[1]);
  assert.equal(document.content.content[0].type, 'card');
});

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

test('explicitly loading a newer TagDoc ignores unknown fields, nodes and marks', async () => {
  const { parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const future = {
    type: 'tagline-document',
    version: 2,
    metadata: { topic: 'debate' },
    futureField: true,
    content: {
      type: 'doc',
      content: [
        { type: 'futureNode', content: [{ type: 'text', text: 'unknown' }] },
        {
          type: 'paragraph',
          attrs: { future: true },
          content: [
            { type: 'text', text: 'Known', marks: [{ type: 'futureMark' }, { type: 'bold' }] },
          ],
        },
      ],
    },
  };
  const source = JSON.stringify(future);
  assert.throws(() => parseTagDocument(source), /Unsupported document version/);
  const loaded = parseTagDocument(source, { allowUnsupported: true });
  assert.equal(loaded.version, 1);
  assert.deepEqual(loaded.metadata, future.metadata);
  assert.deepEqual(loaded.content.content, [
    {
      type: 'paragraph',
      attrs: {},
      content: [{ type: 'text', text: 'Known', marks: [{ type: 'bold' }] }],
    },
  ]);
  assert.deepEqual(parseTagDocument(serializeTagDocument(loaded)), loaded);
  assert.throws(() => parseTagDocument('{', { allowUnsupported: true }), /Invalid document JSON/);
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
  const { buildIndex } = await import('../src/lib/vault/vault.js');
  const index = buildIndex(SAMPLE_VAULT);
  assert.deepEqual(index.unresolved, {}, 'sample links resolve to the shipped documents');
  assert.ok(
    documents.some((document) => document.content.content.some((node) => node.type === 'card'))
  );
});

test('document template cursor placement preserves escaped strings and structured source insertion', async () => {
  const { createTagDocument, serializeTagDocument, parseTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const { fillDocumentTemplate } = await import('../src/lib/editor/documentTemplate.js');
  const { resolveDocumentTemplateCursor, insertDocumentTemplateSource } =
    await import('../src/lib/editor/documentTemplateCursor.js');
  const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const source = serializeTagDocument(
    createTagDocument({
      type: 'doc',
      content: [paragraph('Before'), paragraph('After')],
    })
  );
  const template = serializeTagDocument(
    createTagDocument({
      type: 'doc',
      content: [paragraph('Quote " and newline\n{{cursor}}here {{cursor}}')],
    })
  );
  const filled = fillDocumentTemplate(template, 'Case', { cursor: true });
  const resolved = resolveDocumentTemplateCursor(filled);
  assert.equal(resolved.source.slice(resolved.cursor, resolved.cursor + 4), 'here');
  assert.equal(resolved.source.includes('{{cursor}}'), false);
  assert.equal(
    parseTagDocument(resolved.source).content.content[0].content[0].text,
    'Quote " and newline\nhere '
  );
  const inserted = insertDocumentTemplateSource(source, filled, source.indexOf('Before'));
  assert.deepEqual(
    parseTagDocument(inserted.source).content.content.map((node) => node.content[0].text),
    ['Before', 'Quote " and newline\nhere ', 'After']
  );
  assert.equal(inserted.source.slice(inserted.cursor, inserted.cursor + 4), 'here');
  const empty = resolveDocumentTemplateCursor(
    fillDocumentTemplate(
      serializeTagDocument(createTagDocument({ type: 'doc', content: [paragraph('{{cursor}}')] })),
      '',
      { cursor: true }
    )
  );
  assert.deepEqual(parseTagDocument(empty.source).content.content[0].content, []);
  assert.equal(empty.source[empty.cursor], '{');
  const metadata = resolveDocumentTemplateCursor({
    ...filled,
    metadata: { entries: [{ type: 'text', text: '' }] },
  });
  assert.deepEqual(parseTagDocument(metadata.source).metadata.entries, [
    { type: 'text', text: '' },
  ]);
  assert.throws(
    () => insertDocumentTemplateSource(source, filled, source.indexOf('"metadata"')),
    /body content array/
  );
  assert.throws(() => insertDocumentTemplateSource('invalid JSON', filled, 0));
  const literal = serializeTagDocument(
    createTagDocument({
      type: 'doc',
      content: [paragraph('Literal {{cursor}}')],
    })
  );
  const preserved = insertDocumentTemplateSource(literal, filled, literal.indexOf('Literal'));
  assert.equal(
    parseTagDocument(preserved.source).content.content[0].content[0].text,
    'Literal {{cursor}}'
  );
  assert.equal(preserved.source.slice(preserved.cursor, preserved.cursor + 4), 'here');
});

test('structured templates preserve document content and merge metadata without overwriting', async () => {
  const { createTagDocument, serializeTagDocument, parseTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const { fillDocumentTemplate, applyDocumentTemplate } =
    await import('../src/lib/editor/documentTemplate.js');
  const current = createTagDocument({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Original', marks: [{ type: 'bold' }] }],
      },
    ],
  });

  await test('template commands create, insert, apply and reject a changed vault', async () => {
    const { createTagDocument, serializeTagDocument, parseTagDocument } =
      await import('../src/lib/editor/tagDocument.js');
    const { documentTemplateCommands } = await import('../src/App/documentTemplates.js');
    const source = serializeTagDocument({
      ...createTagDocument({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello {{title}}' }] }],
      }),
      metadata: { topic: '{{title}}' },
    });
    let content = serializeTagDocument(createTagDocument());
    let modal;
    let inserted;
    let created;
    const messages = [];
    const current = { current: { root: 'vault', activePath: 'Note.tagdoc', mode: 'visual' } };
    const commands = documentTemplateCommands({
      settings: {},
      ext: { templates: [] },
      paths: ['Templates/Case.tagdoc'],
      v: {
        vault: { root: 'vault' },
        contents: { 'Templates/Case.tagdoc': source },
        tree: [],
        getContent: () => content,
        updateContent: (_path, next) => {
          content = next;
        },
      },
      activePath: 'Note.tagdoc',
      mode: 'visual',
      visualRef: {
        current: {
          chain: () => ({
            focus() {
              return this;
            },
            insertContent(value) {
              inserted = value;
              return this;
            },
            run() {
              return true;
            },
          }),
        },
      },
      createAndOpen: async (path, value) => {
        created = { path, value };
        return path;
      },
      setModal: (next) => {
        modal = next;
      },
      notify: (message) => messages.push(message),
      t: (message, vars = {}) => message.replace(/{(\w+)}/g, (_match, key) => vars[key] ?? ''),
      templateContext: current,
    });
    const tick = () => new Promise((resolve) => setImmediate(resolve));
    commands.insertTemplate();
    await tick();
    modal.onSelect(modal.items[0]);
    await tick();
    assert.equal(inserted[0].content[0].text, 'Hello Note');
    commands.applyTemplate();
    await tick();
    modal.onSelect(modal.items[0]);
    modal.onSelect(modal.items.find((item) => item.id === 'append'));
    await tick();
    assert.equal(parseTagDocument(content).metadata.topic, 'Note');
    assert.equal(parseTagDocument(content).content.content.at(-1).content[0].text, 'Hello Note');
    commands.newFromTemplate();
    modal.onSelect(modal.items[0]);
    modal.onSubmit('Fresh');
    await tick();
    assert.equal(created.path, 'Fresh.tagdoc');
    assert.equal(parseTagDocument(created.value).metadata.topic, 'Fresh');
    current.current.root = 'other-vault';
    commands.applyTemplate();
    await tick();
    assert.match(messages.at(-1), /active vault changed/i);
  });
  current.metadata = { status: 'current' };
  const template = createTagDocument({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '{{title}}' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '{{content}}' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '{{path}} {{custom}}' }] },
    ],
  });
  template.metadata = {
    status: 'template',
    topic: '{{title}}',
    data: [
      { type: 'text', text: '' },
      { type: 'paragraph', content: [{ type: 'text', text: '{{content}}' }] },
    ],
  };
  const currentSource = serializeTagDocument(current);
  const filled = fillDocumentTemplate(serializeTagDocument(template), 'Case', {
    path: 'Folder/Case.tagdoc',
    content: currentSource,
    vars: { custom: 'quoted "value"' },
  });
  assert.deepEqual(filled.content.content[1], current.content.content[0]);
  assert.equal(filled.content.content[2].content[0].text, 'Folder/Case.tagdoc quoted "value"');
  const keep = parseTagDocument(applyDocumentTemplate(currentSource, filled, 'keep'));
  assert.deepEqual(keep.metadata, {
    status: 'current',
    topic: 'Case',
    data: [
      { type: 'text', text: '' },
      { type: 'paragraph', content: [{ type: 'text', text: 'Original' }] },
    ],
  });
  assert.deepEqual(keep.content, current.content);
  assert.equal(
    parseTagDocument(applyDocumentTemplate(currentSource, filled, 'append')).content.content.length,
    4
  );
  assert.deepEqual(
    parseTagDocument(applyDocumentTemplate(currentSource, filled, 'replace')).content,
    filled.content
  );
  assert.throws(() => applyDocumentTemplate(currentSource, filled, 'invalid'), /Unknown/);
});

test('createLinkResolver matches resolveLink precedence and batch rewriters preserve formatting', async () => {
  const { createTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const {
    createLinkResolver,
    resolveLink,
    rewriteLinks,
    rewriteLinksBatch,
    rewriteTagDocumentLinks,
    rewriteTagDocumentLinksBatch,
  } = await import('../src/lib/vault/vault.js');

  const paths = [
    'Ignore.json',
    'Notes/Alpha.tagdoc',
    'Archive/Sub/Dup.tagdoc',
    'Sub/Dup.tagdoc',
    'Other/Sub/Dup.tagdoc',
    'Folder/Shared.flow',
    'Folder/Shared.tagdoc',
    'Deep/Nested/Target.canvas',
  ];
  const resolve = createLinkResolver(paths);
  const probes = [
    'Notes/Alpha.tagdoc',
    'notes/alpha.tagdoc',
    '  Notes/Alpha  ',
    'Alpha',
    'Dup',
    'Sub/Dup',
    'Sub/Dup.tagdoc',
    'Archive/Sub/Dup',
    'Other/Sub/Dup',
    'Shared',
    'Folder/Shared',
    'Folder/Shared.tagdoc',
    'Folder/Shared.flow',
    'Nested/Target',
    'Target.canvas',
    'Ignore.json',
    'Ignore',
    'Missing',
    '',
    '   ',
    '.tagdoc',
  ];
  for (const probe of probes) {
    assert.equal(resolve(probe), resolveLink(probe, paths), `resolver parity for "${probe}"`);
  }

  const text =
    'See [[Dup#Section|Alias]], ![[Folder/Shared.flow|Flow]], [[Archive/Sub/Dup#H2]], and [[Missing]].';
  const moved = [
    { oldPath: 'Sub/Dup.tagdoc', newPath: 'Renamed/Dup.tagdoc', keepExtension: false },
    { oldPath: 'Archive/Sub/Dup.tagdoc', newPath: 'Archive/New/Dup.tagdoc', keepExtension: false },
    { oldPath: 'Folder/Shared.flow', newPath: 'Moved/Shared.flow', keepExtension: true },
  ];
  const replacements = new Map(
    moved.map(({ oldPath, newPath, keepExtension }) => [oldPath, { newPath, keepExtension }])
  );
  let sequentialText = text;
  for (const { oldPath, newPath, keepExtension } of moved) {
    sequentialText = rewriteLinks(sequentialText, oldPath, newPath, paths, keepExtension);
  }
  assert.equal(rewriteLinksBatch(text, replacements, resolve), sequentialText);
  assert.equal(
    rewriteLinksBatch(text, replacements, resolve),
    'See [[Archive/New/Dup#Section|Alias]], ![[Moved/Shared.flow|Flow]], [[Archive/New/Dup#H2]], and [[Missing]].'
  );

  const sourceDoc = serializeTagDocument(
    createTagDocument({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'wikiLink', attrs: { target: 'Sub/Dup', alias: 'dup' } },
            { type: 'text', text: ' and ' },
            { type: 'wikiLink', attrs: { target: 'Folder/Shared.flow', alias: 'flow' } },
            { type: 'text', text: ' and ' },
            { type: 'wikiLink', attrs: { target: 'Missing' } },
          ],
        },
      ],
    })
  );
  let sequentialDoc = sourceDoc;
  for (const { oldPath, newPath, keepExtension } of moved) {
    sequentialDoc = rewriteTagDocumentLinks(sequentialDoc, oldPath, newPath, paths, keepExtension);
  }
  const batchDoc = rewriteTagDocumentLinksBatch(sourceDoc, replacements, resolve);
  assert.equal(batchDoc, sequentialDoc);
  assert.equal(batchDoc.endsWith('\n'), true);

  // Malformed or unsupported documents are returned untouched.
  assert.equal(rewriteTagDocumentLinksBatch('{invalid', replacements, resolve), '{invalid');
  const unsupported = JSON.stringify({ type: 'other', version: 1, content: { type: 'doc' } });
  assert.equal(rewriteTagDocumentLinksBatch(unsupported, replacements, resolve), unsupported);
});
