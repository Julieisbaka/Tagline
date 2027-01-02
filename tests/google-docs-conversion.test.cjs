const { test } = require('node:test');
const assert = require('node:assert/strict');

const text = (value, textStyle = {}) => ({ textRun: { content: value, textStyle } });
const paragraph = (value, extra = {}) => ({
  paragraph: { elements: [text(`${value}\n`)], ...extra },
});
const google = (content, extra = {}) => ({ body: { content }, ...extra });

test('Google documents preserve debate formatting and inherit named styles', async () => {
  const { googleDocsToTagDocument, tagDocumentToGoogleDocs } =
    await import('../src/lib/editor/googleDocsConversion.js');
  const source = google(
    [
      {
        paragraph: {
          paragraphStyle: { namedStyleType: 'HEADING_4' },
          elements: [
            text('Claim '),
            text('evidence', {
              underline: true,
              backgroundColor: { color: { rgbColor: { red: 1, green: 1 } } },
              link: { url: 'https://example.com' },
            }),
            text('\n'),
          ],
        },
      },
    ],
    { namedStyles: { styles: [{ namedStyleType: 'HEADING_4', textStyle: { bold: true } }] } }
  );
  const imported = googleDocsToTagDocument(source);
  const heading = imported.document.content.content[0];
  assert.equal(heading.type, 'heading');
  assert.equal(heading.attrs.level, 4);
  assert.deepEqual(heading.content[1].marks, [
    { type: 'bold' },
    { type: 'underline' },
    { type: 'highlight' },
    { type: 'link', attrs: { href: 'https://example.com' } },
    {
      type: 'googleDocsColor',
      attrs: {
        foregroundColor: null,
        backgroundColor: { color: { rgbColor: { red: 1, green: 1 } } },
      },
    },
  ]);
  const exported = tagDocumentToGoogleDocs(imported.document);
  assert.deepEqual(googleDocsToTagDocument(exported.document).document, imported.document);
  assert.deepEqual(
    tagDocumentToGoogleDocs(googleDocsToTagDocument(exported.document).document).document,
    exported.document
  );
});

test('Google paragraphs, lists and tables converge and unsupported data is reported', async () => {
  const { googleDocsToTagDocument, tagDocumentToGoogleDocs } =
    await import('../src/lib/editor/googleDocsConversion.js');
  const source = google(
    [
      paragraph('first', { bullet: { listId: 'original', nestingLevel: 0 } }),
      paragraph('second', { bullet: { listId: 'original', nestingLevel: 0 } }),
      {
        table: {
          tableRows: [{ tableCells: [{ content: [paragraph('table')] }] }],
        },
      },
      { paragraph: { elements: [text('before '), { inlineObjectElement: {} }, text('after\n')] } },
    ],
    {
      lists: {
        original: { listProperties: { nestingLevels: [{ glyphType: 'DECIMAL' }] } },
      },
    }
  );
  const imported = googleDocsToTagDocument(source);
  assert.deepEqual(
    imported.document.content.content.map((block) => block.type),
    ['orderedList', 'table', 'paragraph']
  );
  assert.ok(imported.warnings.some((warning) => warning.includes('inlineObjectElement')));
  const exported = tagDocumentToGoogleDocs(imported.document);
  assert.deepEqual(googleDocsToTagDocument(exported.document).document, imported.document);
});

test('Google document tabs and missing document content are handled explicitly', async () => {
  const { googleDocsToTagDocument } = await import('../src/lib/editor/googleDocsConversion.js');
  assert.equal(
    googleDocsToTagDocument({ tabs: [{ documentTab: google([paragraph('tab')]) }] }).document
      .content.content[0].content[0].text,
    'tab'
  );
  assert.throws(() => googleDocsToTagDocument({}), /body is missing/);
  assert.throws(
    () => googleDocsToTagDocument({ tabs: [{ documentTab: {} }] }),
    /content is missing/
  );
  assert.throws(
    () => googleDocsToTagDocument({ tabs: [{ documentTab: google([]), childTabs: [{}] }] }),
    /multiple tabs/
  );
});

test('nested lists are preserved in the Google document representation', async () => {
  const { createTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const { googleDocsToTagDocument, tagDocumentToGoogleDocs, tagDocumentToGoogleDocsRequests } =
    await import('../src/lib/editor/googleDocsConversion.js');
  const source = createTagDocument({
    type: 'doc',
    content: [
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'parent' }] },
              {
                type: 'orderedList',
                content: [
                  {
                    type: 'listItem',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'child' }] }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  const exported = tagDocumentToGoogleDocs(source);
  assert.deepEqual(googleDocsToTagDocument(exported.document).document, source);
  assert.throws(() => tagDocumentToGoogleDocsRequests(source), /nested lists/);
});

test('Google Docs requests target a blank document with UTF-16 offsets and formatting', async () => {
  const { createTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const { tagDocumentToGoogleDocsRequests } =
    await import('../src/lib/editor/googleDocsConversion.js');
  const source = createTagDocument({
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'A😀', marks: [{ type: 'bold' }] }],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'quote', marks: [{ type: 'highlight' }] }],
      },
    ],
  });
  const { requests } = tagDocumentToGoogleDocsRequests(source);
  assert.deepEqual(requests[0], { insertText: { location: { index: 1 }, text: 'A😀\nquote' } });
  const styles = requests
    .filter((request) => request.updateTextStyle)
    .map((request) => request.updateTextStyle);
  assert.deepEqual(
    styles.map((style) => style.range),
    [
      { startIndex: 1, endIndex: 4 },
      { startIndex: 5, endIndex: 10 },
    ]
  );
  assert.equal(styles[0].textStyle.bold, true);
  assert.deepEqual(styles[1].textStyle.backgroundColor, {
    color: { rgbColor: { red: 1, green: 1, blue: 0 } },
  });
  assert.equal(requests[1].updateParagraphStyle.paragraphStyle.namedStyleType, 'HEADING_2');
  const control = createTagDocument({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a\u0001b' }] }],
  });
  assert.throws(() => tagDocumentToGoogleDocsRequests(control), /cannot preserve control/);
});

test('flat lists produce grouped bullet requests and list headings normalize safely', async () => {
  const { googleDocsToTagDocument, tagDocumentToGoogleDocsRequests } =
    await import('../src/lib/editor/googleDocsConversion.js');
  const imported = googleDocsToTagDocument(
    google(
      [
        paragraph('heading', {
          paragraphStyle: { namedStyleType: 'HEADING_3' },
          bullet: { listId: 'one', nestingLevel: 0 },
        }),
        paragraph('another', { bullet: { listId: 'one', nestingLevel: 0 } }),
      ],
      {
        lists: { one: { listProperties: { nestingLevels: [{ glyphSymbol: '•' }] } } },
      }
    )
  );
  assert.ok(imported.warnings.some((warning) => warning.includes('Headings in Google lists')));
  const { requests } = tagDocumentToGoogleDocsRequests(imported.document);
  const bullets = requests.filter((request) => request.createParagraphBullets);
  assert.deepEqual(bullets, [
    {
      createParagraphBullets: {
        range: { startIndex: 1, endIndex: 17 },
        bulletPreset: 'BULLET_DISC_CIRCLE_SQUARE',
      },
    },
  ]);
});

test('TagDoc-only structures are normalized with warnings and reach a fixed point', async () => {
  const { createTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const { googleDocsToTagDocument, tagDocumentToGoogleDocs } =
    await import('../src/lib/editor/googleDocsConversion.js');
  const source = createTagDocument({
    type: 'doc',
    content: [
      {
        type: 'card',
        content: [
          { type: 'citation', attrs: { author: 'Smith', year: '2024' } },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Quote' },
              { type: 'hardBreak' },
              { type: 'text', text: 'continued' },
            ],
          },
        ],
      },
    ],
  });
  source.metadata = { tags: ['debate'] };
  const first = tagDocumentToGoogleDocs(source);
  assert.ok(first.warnings.some((warning) => warning.includes('Citation fields')));
  assert.ok(first.warnings.some((warning) => warning.includes('metadata')));
  assert.ok(first.warnings.some((warning) => warning.includes('Hard line breaks')));
  const normalized = googleDocsToTagDocument(first.document).document;
  assert.deepEqual(tagDocumentToGoogleDocs(normalized).document, first.document);
});

test('default heading levels and non-yellow highlights are preserved appropriately', async () => {
  const { createTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const { googleDocsToTagDocument, tagDocumentToGoogleDocs } =
    await import('../src/lib/editor/googleDocsConversion.js');
  const heading = createTagDocument({
    type: 'doc',
    content: [{ type: 'heading', content: [{ type: 'text', text: 'heading' }] }],
  });
  assert.equal(
    tagDocumentToGoogleDocs(heading).document.body.content[0].paragraph.paragraphStyle
      .namedStyleType,
    'HEADING_1'
  );
  const imported = googleDocsToTagDocument(
    google([
      {
        paragraph: {
          elements: [
            text('quote\n', {
              backgroundColor: { color: { rgbColor: { red: 1 } } },
            }),
          ],
        },
      },
    ])
  );
  const marks = imported.document.content.content[0].content[0].marks;
  assert.ok(marks.some((mark) => mark.type === 'highlight'));
  assert.deepEqual(marks.find((mark) => mark.type === 'googleDocsColor').attrs.backgroundColor, {
    color: { rgbColor: { red: 1 } },
  });
  assert.deepEqual(
    tagDocumentToGoogleDocs(imported.document).document.body.content[0].paragraph.elements[0]
      .textRun.textStyle.backgroundColor,
    { color: { rgbColor: { red: 1 } } }
  );
});

test('Google colors survive conversion, editing and request generation without visible rendering', async () => {
  const { getSchema } = await import('@tiptap/core');
  const { EditorState } = await import('@tiptap/pm/state');
  const { history, undo, redo } = await import('@tiptap/pm/history');
  const { visualExtensions } = await import('../src/lib/editor/visualExtensions.js');
  const { Card, Citation } = await import('../src/lib/editor/debateNodes.js');
  const { parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const { exportHtml } = await import('../extensions/importer/html.js');
  const { googleDocsToTagDocument, tagDocumentToGoogleDocs, tagDocumentToGoogleDocsRequests } =
    await import('../src/lib/editor/googleDocsConversion.js');
  const foregroundColor = { color: { rgbColor: { red: 0.25, blue: 0.5 } } };
  const backgroundColor = { color: { rgbColor: { red: 1, green: 0.5 } } };
  const imported = googleDocsToTagDocument(
    google([
      {
        paragraph: {
          elements: [
            text('quote', { foregroundColor, backgroundColor }),
            text(' plain', { foregroundColor: { color: { rgbColor: { green: 1 } } } }),
            text('\n'),
          ],
        },
      },
    ])
  );
  const before = imported.document;
  const schema = getSchema([...visualExtensions(), Card, Citation]);
  const state = EditorState.create({
    schema,
    doc: schema.nodeFromJSON(before.content),
    plugins: [history()],
  });
  const edited = state.apply(state.tr.insertText('X', 3));
  let historyState = edited;
  assert.equal(
    undo(historyState, (transaction) => {
      historyState = historyState.apply(transaction);
    }),
    true
  );
  assert.equal(historyState.doc.textContent, 'quote plain');
  assert.equal(
    historyState.doc.firstChild.firstChild.marks.some(
      (mark) => mark.type.name === 'googleDocsColor'
    ),
    true
  );
  assert.equal(
    redo(historyState, (transaction) => {
      historyState = historyState.apply(transaction);
    }),
    true
  );
  assert.equal(historyState.doc.textContent, 'quXote plain');
  assert.deepEqual(
    historyState.doc.firstChild.firstChild.marks.find(
      (mark) => mark.type.name === 'googleDocsColor'
    ).attrs.foregroundColor,
    foregroundColor
  );
  const document = { ...before, content: edited.doc.toJSON() };
  const converted = tagDocumentToGoogleDocs(document);
  const run = converted.document.body.content[0].paragraph.elements[0].textRun;
  assert.equal(run.content, 'quXote');
  assert.deepEqual(run.textStyle.foregroundColor, foregroundColor);
  assert.deepEqual(run.textStyle.backgroundColor, backgroundColor);
  const requests = tagDocumentToGoogleDocsRequests(document).requests;
  const style = requests.find((request) => request.updateTextStyle)?.updateTextStyle;
  assert.deepEqual(style.textStyle.foregroundColor, foregroundColor);
  assert.deepEqual(style.textStyle.backgroundColor, backgroundColor);
  assert.match(style.fields, /foregroundColor/);
  assert.deepEqual(
    googleDocsToTagDocument(converted.document).document,
    parseTagDocument(serializeTagDocument(document))
  );

  const mark = edited.doc.firstChild.firstChild.marks.find(
    (item) => item.type.name === 'googleDocsColor'
  );
  const rendered = schema.marks.googleDocsColor.spec.toDOM(mark, true);
  assert.equal(rendered[0], 'span');
  assert.equal(rendered[1].style, undefined);
  const html = exportHtml('test', serializeTagDocument(document));
  assert.match(html, /quXote/);
  assert.doesNotMatch(html, /googleDocsColor|foregroundColor|backgroundColor|google-docs-color/);

  const withoutHighlight = edited.apply(edited.tr.removeMark(1, 7, schema.marks.highlight));
  const cleared = tagDocumentToGoogleDocs({ ...document, content: withoutHighlight.doc.toJSON() });
  const clearedStyle = cleared.document.body.content[0].paragraph.elements[0].textRun.textStyle;
  assert.equal(clearedStyle.backgroundColor, undefined);
  assert.deepEqual(clearedStyle.foregroundColor, foregroundColor);
});

test('Google color metadata is validated by TagDoc and the public schema', async () => {
  const Ajv = require('ajv');
  const schema = require('../schemas/tagdoc.schema.json');
  const { createTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const validate = new Ajv({ strict: false }).compile(schema);
  const document = createTagDocument({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'a',
            marks: [
              {
                type: 'googleDocsColor',
                attrs: { foregroundColor: { color: { rgbColor: { red: 0.5 } } } },
              },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(validate(document), true);
  assert.doesNotThrow(() => serializeTagDocument(document));
  document.content.content[0].content[0].marks[0].attrs.foregroundColor.color.rgbColor.red = 3;
  assert.equal(validate(document), false);
  assert.throws(() => serializeTagDocument(document), /Invalid Google Docs foregroundColor/);
});

test('three-way merge combines independent blocks and retains conflicts for review', async () => {
  const { createTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const { mergeGoogleDocsChanges, resolveGoogleDocsConflicts } =
    await import('../src/lib/editor/googleDocsMerge.js');
  const make = (...values) =>
    createTagDocument({
      type: 'doc',
      content: values.map((value) => ({
        type: 'paragraph',
        content: [{ type: 'text', text: value }],
      })),
    });
  const base = make('a', 'b', 'c');
  const clean = mergeGoogleDocsChanges(base, make('local', 'b', 'c'), make('a', 'b', 'remote'));
  assert.equal(clean.conflicts.length, 0);
  assert.deepEqual(clean.document, make('local', 'b', 'remote'));
  const conflict = mergeGoogleDocsChanges(base, make('local', 'b', 'c'), make('remote', 'b', 'c'));
  assert.equal(conflict.conflicts.length, 1);
  assert.deepEqual(conflict.document, make('remote', 'b', 'c'));
  assert.throws(() => resolveGoogleDocsConflicts(conflict, []), /Every merge conflict/);
  assert.deepEqual(resolveGoogleDocsConflicts(conflict, ['local']), make('local', 'b', 'c'));
  const repeated = mergeGoogleDocsChanges(make('a', 'a'), make('a'), make('a', 'remote'));
  assert.equal(repeated.conflicts.length, 1);
});

test('unwired reconciliation requires a revision and delegates guarded commit', async () => {
  const { createTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const { prepareGoogleDocsReconciliation, applyGoogleDocsReconciliation } =
    await import('../src/lib/editor/googleDocsEditing.js');
  const make = (value) =>
    createTagDocument({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
    });
  const options = {
    base: make('base'),
    readLocal: async () => make('local'),
    readRemote: async () => ({ ...google([paragraph('remote')]), revisionId: 'rev-1' }),
  };
  const prepared = await prepareGoogleDocsReconciliation(options);
  assert.equal(prepared.merge.conflicts.length, 1);
  let committed;
  await assert.rejects(
    () =>
      applyGoogleDocsReconciliation({
        prepared,
        choices: [],
        commit: async () => {
          throw new Error('must not commit');
        },
      }),
    /Every merge conflict/
  );
  await applyGoogleDocsReconciliation({
    prepared,
    choices: ['remote'],
    commit: async (value) => {
      committed = value;
    },
  });
  assert.deepEqual(committed.document, make('remote'));
  assert.deepEqual(committed.expectedLocal, make('local'));
  assert.equal(committed.expectedRemoteRevision, 'rev-1');
  assert.deepEqual(committed.remoteBase, make('remote'));
  await assert.rejects(
    () => prepareGoogleDocsReconciliation({ ...options, readRemote: async () => google([]) }),
    /revision is required/
  );
});
