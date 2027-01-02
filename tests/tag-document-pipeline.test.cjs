const { test } = require('node:test');
const assert = require('node:assert/strict');

function buildRichDocument(createTagDocument) {
  const doc = createTagDocument({
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 1 },
        content: [
          { type: 'text', text: 'Overview ' },
          { type: 'text', marks: [{ type: 'highlight' }], text: 'highlighted heading' },
        ],
      },
      {
        type: 'card',
        content: [
          {
            type: 'heading',
            attrs: { level: 4 },
            content: [{ type: 'text', text: 'Climate cooperation reduces escalation' }],
          },
          {
            type: 'citation',
            attrs: { author: 'Smith', year: '2024', publication: 'Policy Review' },
            content: [
              { type: 'text', marks: [{ type: 'bold' }], text: 'Smith 2024' },
              { type: 'text', text: ' — Policy Review.' },
            ],
          },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Context ' },
              { type: 'text', marks: [{ type: 'highlight' }], text: 'international agreement' },
              { type: 'text', text: ' see ' },
              { type: 'wikiLink', attrs: { target: 'Notes/Grid', alias: 'power grid' } },
              { type: 'hardBreak' },
              { type: 'text', marks: [{ type: 'highlight' }], text: 'stabilizes markets.' },
            ],
          },
          {
            type: 'evidenceCheckupComment',
            attrs: { category: 'citation', text: 'not counted or spoken' },
          },
          {
            type: 'cardMarker',
            attrs: { kind: 'start' },
          },
        ],
      },
      {
        type: 'card',
        content: [
          {
            type: 'citation',
            content: [{ type: 'text', text: 'Fallback Citation 2025' }],
          },
          {
            type: 'paragraph',
            content: [
              { type: 'text', marks: [{ type: 'highlight' }], text: 'Second card evidence.' },
              { type: 'wikiLink', attrs: { target: 'SourceNote' } },
            ],
          },
          {
            type: 'codeBlock',
            content: [{ type: 'text', text: 'const rate = 42;' }],
          },
        ],
      },
    ],
  });
  doc.metadata = { tags: ['policy', 'aff'], topic: 'energy' };
  return doc;
}

test('serializeTagDocument preserves all validation errors without calling JSON.parse', async () => {
  const { createTagDocument, parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');

  const valid = buildRichDocument(createTagDocument);
  const originalParse = JSON.parse;
  let parseCalls = 0;
  JSON.parse = (...args) => {
    parseCalls++;
    return originalParse(...args);
  };
  try {
    const serialized = serializeTagDocument(valid);
    assert.equal(parseCalls, 0, 'serializeTagDocument should not call JSON.parse');
    assert.equal(serialized, `${JSON.stringify(valid, null, 2)}\n`);
    assert.deepEqual(originalParse(serialized), valid);

    assert.throws(() => serializeTagDocument(null), /Invalid document type/);
    assert.throws(
      () => serializeTagDocument({ ...createTagDocument(), type: 'other' }),
      /Invalid document type/
    );
    assert.throws(
      () => serializeTagDocument({ ...createTagDocument(), version: 2 }),
      /Unsupported document version: 2\./
    );
    assert.throws(
      () => serializeTagDocument({ ...createTagDocument(), extra: true }),
      /Unknown document field: extra\./
    );
    assert.throws(
      () => serializeTagDocument({ ...createTagDocument(), metadata: null }),
      /Document metadata must be an object\./
    );
    assert.throws(
      () =>
        serializeTagDocument({
          ...createTagDocument(),
          content: { type: 'paragraph' },
        }),
      /Document content must be a Tiptap doc\./
    );
    assert.throws(
      () => serializeTagDocument({ ...createTagDocument(), metadata: { bad: -0 } }),
      /JSON cannot preserve/
    );
    assert.throws(
      () => serializeTagDocument({ ...createTagDocument(), metadata: { bad: Infinity } }),
      /JSON cannot preserve/
    );
    assert.throws(
      () => serializeTagDocument({ ...createTagDocument(), metadata: { bad: new Date() } }),
      /JSON cannot preserve/
    );
    assert.throws(
      () =>
        serializeTagDocument({
          ...createTagDocument(),
          metadata: { bad: { [Symbol('s')]: 1 } },
        }),
      /JSON cannot preserve/
    );
    const withGetter = {};
    Object.defineProperty(withGetter, 'x', { enumerable: true, get: () => 1 });
    assert.throws(
      () => serializeTagDocument({ ...createTagDocument(), metadata: withGetter }),
      /JSON cannot preserve/
    );
    const sparse = [];
    sparse[2] = 'a';
    assert.throws(
      () => serializeTagDocument({ ...createTagDocument(), metadata: { sparse } }),
      /sparse array/
    );
    const circular = createTagDocument();
    circular.metadata.self = circular;
    assert.throws(() => serializeTagDocument(circular), /circular reference/);
    assert.throws(
      () =>
        serializeTagDocument(
          createTagDocument({
            type: 'doc',
            content: [{ type: 'citation', attrs: { year: 2024 } }],
          })
        ),
      /Citation year must be a string\./
    );
    assert.throws(
      () =>
        serializeTagDocument(
          createTagDocument({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'x', marks: [{ type: 'bold', attrs: { bad: 1 } }] },
                ],
              },
            ],
          })
        ),
      /Unknown bold attributes field: bad\./
    );
    assert.equal(
      parseCalls,
      0,
      'validation failures in serializeTagDocument should not call JSON.parse'
    );
  } finally {
    JSON.parse = originalParse;
  }

  const parsed = parseTagDocument(serializeTagDocument(valid));
  assert.deepEqual(parsed, valid);
});

test('tagDocumentStats and tagDocumentSpeechText parse once and match document helpers', async () => {
  const { createTagDocument, parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const {
    tagDocumentSpeechText,
    tagDocumentSpeechTextFromDocument,
    tagDocumentStats,
    tagDocumentStatsFromDocument,
  } = await import('../src/lib/speech/tagDocumentSpeech.js');

  const doc = buildRichDocument(createTagDocument);
  const source = serializeTagDocument(doc);

  const originalParse = JSON.parse;
  let parseCalls = 0;
  JSON.parse = (...args) => {
    parseCalls++;
    return originalParse(...args);
  };
  try {
    const statsFromSource = tagDocumentStats(source);
    assert.equal(parseCalls, 1, 'tagDocumentStats should parse JSON at most once');

    parseCalls = 0;
    const statsFromDoc = tagDocumentStatsFromDocument(doc);
    assert.equal(parseCalls, 0, 'tagDocumentStatsFromDocument should not parse JSON');
    assert.deepEqual(statsFromSource, statsFromDoc);

    parseCalls = 0;
    const evidenceFromSource = tagDocumentSpeechText(source, 'evidence');
    assert.equal(parseCalls, 1, 'tagDocumentSpeechText(evidence) should parse JSON once');

    parseCalls = 0;
    const evidenceFromDoc = tagDocumentSpeechTextFromDocument(doc, 'evidence');
    assert.equal(
      parseCalls,
      0,
      'tagDocumentSpeechTextFromDocument(evidence) should not parse JSON'
    );
    assert.equal(evidenceFromSource, evidenceFromDoc);

    parseCalls = 0;
    const fullFromSource = tagDocumentSpeechText(source, 'full');
    assert.equal(parseCalls, 1, 'tagDocumentSpeechText(full) should parse JSON once');

    parseCalls = 0;
    const fullFromDoc = tagDocumentSpeechTextFromDocument(doc, 'full');
    assert.equal(parseCalls, 0, 'tagDocumentSpeechTextFromDocument(full) should not parse JSON');
    assert.equal(fullFromSource, fullFromDoc);

    assert.equal(statsFromSource.cards, 2);
    assert.equal(statsFromSource.words, 22);
    assert.equal(statsFromSource.highlighted, 7);
    assert.equal(
      evidenceFromSource,
      'highlighted heading\n\n\n\nSmith 2024\n\ninternational agreement\nstabilizes markets.\n\nFallback Citation 2025\n\nSecond card evidence.'
    );
    assert.doesNotMatch(fullFromSource, /not counted or spoken/);
    assert.match(fullFromSource, /power grid/);
    assert.match(fullFromSource, /SourceNote/);
  } finally {
    JSON.parse = originalParse;
  }

  assert.throws(() => tagDocumentSpeechText(source, 'unknown'), /Unknown reading scope/);
  assert.throws(
    () => tagDocumentSpeechTextFromDocument(parseTagDocument(source), 'unknown'),
    /Unknown reading scope/
  );
});

test('createStatusStatsStore notifies only subscribers, deduplicates identical values, and resets to null', async () => {
  const { createStatusStatsStore } = await import('../src/lib/ui/statusStatsStore.js');

  const store = createStatusStatsStore(null);
  assert.equal(store.getSnapshot(), null);

  let notifications = 0;
  const unsubscribe = store.subscribe(() => {
    notifications++;
  });

  store.set(null);
  assert.equal(notifications, 0, 'setting identical value should not notify subscribers');

  const first = { cards: '2 cards', words: '42 words', section: '“Claim”: 5 hl / ~2s' };
  store.set(first);
  assert.equal(notifications, 1);
  assert.equal(store.getSnapshot(), first);

  store.set(first);
  assert.equal(notifications, 1, 'setting same object reference should not notify subscribers');

  const second = { ...first, section: '“Other”: 8 hl / ~4s' };
  store.set(second);
  assert.equal(notifications, 2);
  assert.equal(store.getSnapshot(), second);

  store.set(null);
  assert.equal(notifications, 3);
  assert.equal(store.getSnapshot(), null);

  unsubscribe();
  store.set(first);
  assert.equal(notifications, 3, 'unsubscribed listener should not be notified');
});

test('statusStatsStore integrates with React useSyncExternalStore to render latest status parts', async () => {
  const { createElement, useSyncExternalStore } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createStatusStatsStore } = await import('../src/lib/ui/statusStatsStore.js');

  const store = createStatusStatsStore(null);
  function StatusPreview() {
    const stats = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    return createElement(
      'div',
      { className: 'status-bar' },
      stats ? `${stats.cards} | ${stats.section || ''}` : 'empty'
    );
  }

  assert.equal(
    renderToStaticMarkup(createElement(StatusPreview)),
    '<div class="status-bar">empty</div>'
  );
  store.set({ cards: '25 cards', section: '“Claim”: 10 hl / ~0:03' });
  assert.equal(
    renderToStaticMarkup(createElement(StatusPreview)),
    '<div class="status-bar">25 cards | “Claim”: 10 hl / ~0:03</div>'
  );
  store.set(null);
  assert.equal(
    renderToStaticMarkup(createElement(StatusPreview)),
    '<div class="status-bar">empty</div>'
  );
});
