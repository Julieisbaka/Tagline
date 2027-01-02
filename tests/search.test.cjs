const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tagdoc, heading, paragraph, text, wikiLink } = require('./helpers/tagdoc.cjs');

test('search reads JSON document text rather than serialized markup and reports invalid documents', async () => {
  const { searchVault, filterSearchDocuments } = await import('../src/lib/search/search.js');
  const { createTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const document = createTagDocument({
    type: 'doc',
    content: [
      {
        type: 'card',
        content: [
          {
            type: 'citation',
            content: [{ type: 'text', text: 'Smith 2024' }],
          },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Grid resilience improves.' }],
          },
        ],
      },
    ],
  });
  document.metadata.tags = ['#Policy', 'climate/action'];
  const json = serializeTagDocument(document);
  const contents = { 'Energy.tagdoc': json, 'Other.tagdoc': tagdoc('Other evidence.') };
  const index = { tags: {} };
  assert.equal(searchVault(contents, index, '"grid resilience"')[0].path, 'Energy.tagdoc');
  assert.equal(searchVault(contents, index, 'smith')[0].matches[0].line, undefined);
  const first = searchVault(contents, index, 'smith')[0].matches[0];
  const second = searchVault(contents, index, 'resilience')[0].matches[0];
  assert.ok(Number.isInteger(first.position));
  assert.ok(second.position > first.position);
  const { makeJump } = await import('../src/lib/search/jump.js');
  assert.equal(makeJump('Energy.tagdoc', second, 1).position, second.position);
  const { mergeHybridResults } = await import('../src/lib/search/search.js');
  const hybrid = mergeHybridResults(
    [],
    [{ path: 'Energy.tagdoc', line: 1, position: second.position, text: second.text, score: 0.8 }]
  );
  assert.equal(hybrid[0].matches[0].position, second.position);
  assert.equal(searchVault(contents, index, 'tag:policy grid')[0].path, 'Energy.tagdoc');
  assert.deepEqual(searchVault(contents, index, '-tag:policy grid'), []);
  assert.deepEqual(filterSearchDocuments(contents, index, '"grid resilience"'), {
    'Energy.tagdoc': 'Smith 2024\nGrid resilience improves.',
  });
  assert.deepEqual(Object.keys(filterSearchDocuments(contents, index, 'tag:climate/action')), [
    'Energy.tagdoc',
  ]);
  assert.deepEqual(searchVault(contents, index, 'paragraph'), []);

  const warn = console.warn;
  const warnings = [];
  console.warn = (message) => warnings.push(message);
  try {
    assert.equal(searchVault({ ...contents, 'Broken.tagdoc': '{' }, index, 'grid').length, 1);
    assert.match(warnings[0], /Broken\.tagdoc.*Invalid document JSON/);
  } finally {
    console.warn = warn;
  }
});

test('search finds structured headings and aliases without searching hidden link targets', async () => {
  const { searchVault, filterSearchDocuments } = await import('../src/lib/search/search.js');
  const source = tagdoc([
    heading([
      text('Clean', [{ type: 'bold' }]),
      text(' '),
      wikiLink('Target', { alias: 'energy' }),
      text(' & grid', [{ type: 'italic' }]),
    ]),
    paragraph('Evidence.'),
  ]);
  const contents = { 'Case.tagdoc': source };
  const results = searchVault(contents, { tags: {} }, '"clean energy"');
  assert.equal(results[0].matches[0].text, 'Clean energy & grid');
  assert.equal(results[0].matches[0].position, 1);
  assert.equal(results[0].matches[0].line, undefined);
  assert.deepEqual(filterSearchDocuments(contents, { tags: {} }, '"clean energy"'), {
    'Case.tagdoc': 'Clean energy & grid\nEvidence.',
  });
  assert.deepEqual(searchVault(contents, { tags: {} }, 'target'), []);
  assert.equal(contents['Case.tagdoc'], source);
});

test('Markdown files are excluded from vault search', async () => {
  const { searchVault, filterSearchDocuments } = await import('../src/lib/search/search.js');
  const contents = { 'Case.md': '# Clean energy\n\nEvidence.' };
  const index = { tags: {} };
  assert.deepEqual(searchVault(contents, index, 'clean'), []);
  assert.deepEqual(filterSearchDocuments(contents, index, 'clean'), {});
});

test('passage proximity ranks a focused warrant above scattered term mentions', async () => {
  const { searchVault } = await import('../src/lib/search/search.js');
  const contents = {
    'A scattered.tagdoc': tagdoc(
      `Grid evidence.\n${'Unrelated text. '.repeat(60)}\nTransmission evidence.`
    ),
    'Z focused.tagdoc': tagdoc('Grid upgrades improve transmission.'),
  };
  const results = searchVault(contents, { tags: {} }, 'grid transmission');
  assert.equal(results[0].path, 'Z focused.tagdoc');
  assert.equal(results[0].matches[0].position, 1);
  const padding = 'Other evidence. '.repeat(20);
  const equallyLong = {
    'A scattered.tagdoc': tagdoc(`Grid ${padding}upgrades transmission.`),
    'Z focused.tagdoc': tagdoc(`Grid upgrades transmission. ${padding}`),
  };
  assert.equal(
    searchVault(equallyLong, { tags: {} }, 'grid transmission')[0].path,
    'Z focused.tagdoc',
    'Proximity must break ties between passages with the same words and no exact query phrase'
  );
});

test('single-edit typo recovery is explicit, conservative and never relaxes constraints', async () => {
  const { searchVault } = await import('../src/lib/search/search.js');
  const contents = {
    'Neg.tagdoc': tagdoc('Transmission infrastructure improves resilience.', { tags: ['neg'] }),
    'Aff.tagdoc': tagdoc('Transmission infrastructure improves resilience.', { tags: ['aff'] }),
  };
  const index = { tags: { neg: ['Neg.tagdoc'], aff: ['Aff.tagdoc'] } };
  for (const typo of ['transmision', 'transmisssion', 'transmissiom', 'transmisison']) {
    const results = searchVault(contents, index, `tag:neg ${typo}`);
    assert.deepEqual(
      results.map((result) => result.path),
      ['Neg.tagdoc'],
      typo
    );
    assert.equal(results[0].approximate, true);
    assert.deepEqual(results[0].matchedTerms, ['transmission']);
  }
  assert.deepEqual(searchVault(contents, index, 'tag:missing transmision'), []);
  assert.deepEqual(searchVault(contents, index, '"transmision"'), []);
  assert.deepEqual(searchVault(contents, index, 'transmision nonexistent'), []);
  assert.deepEqual(searchVault({ 'Test.tagdoc': tagdoc('grid') }, { tags: {} }, 'gird'), []);
  const exact = searchVault(
    { ...contents, 'Exact.tagdoc': tagdoc('transmision') },
    index,
    'transmision'
  );
  assert.deepEqual(
    exact.map((result) => result.path),
    ['Exact.tagdoc']
  );
  assert.equal(exact[0].approximate, undefined);
});

test('prepared engines keep a content snapshot and new engines reflect edits and removals', async () => {
  const { createSearchEngine, searchVault } = await import('../src/lib/search/search.js');
  const contents = {
    'Grid.tagdoc': tagdoc([heading('Grid'), paragraph('Transmission infrastructure.')]),
  };
  const index = { tags: {} };
  const search = createSearchEngine(contents, index);
  for (const query of ['grid', 'transmission', 'transmision', '"transmission infrastructure"']) {
    assert.deepEqual(search(query), searchVault(contents, index, query));
  }
  contents['Grid.tagdoc'] = tagdoc('New evidence about agriculture.');
  assert.equal(search('transmission').length, 1);
  assert.equal(createSearchEngine(contents, index)('transmission').length, 0);
  delete contents['Grid.tagdoc'];
  assert.deepEqual(createSearchEngine(contents, index)('agriculture'), []);
});

test('excerpts expose deep matches, fold accents and preserve original characters', async () => {
  const { searchExcerpt } = await import('../src/lib/search/search.js');
  const text = `${'Background context. '.repeat(40)}Électricité improves grid resilience.`;
  const excerpt = searchExcerpt(text, ['electricite', 'grid']);
  assert.deepEqual(
    excerpt.filter((part) => part.match).map((part) => part.text),
    ['Électricité', 'grid']
  );
  assert.ok(
    excerpt
      .map((part) => part.text)
      .join('')
      .startsWith('…')
  );
  assert.ok(excerpt.map((part) => part.text).join('').length <= 202);
  assert.deepEqual(searchExcerpt('No matching text', ['grid']), [
    { text: 'No matching text', match: false },
  ]);
  assert.equal(
    searchExcerpt('😀 Électricité', ['electricite']).filter((part) => part.match)[0].text,
    'Électricité'
  );
  const dense = `${'grid '.repeat(60)}resilience`;
  assert.ok(
    searchExcerpt(dense, ['grid', 'resilience'])
      .map((part) => part.text)
      .join('').length <= 202
  );
});

test('hybrid keywords retrieve partial terms without relaxing full-text AND matching', async () => {
  const { searchVault } = await import('../src/lib/search/search.js');
  const contents = {
    'Grid.tagdoc': tagdoc([heading('Grid'), paragraph('Transmission infrastructure.')]),
    'Solar.tagdoc': tagdoc('Solar electricity improves energy supply.'),
    'Food.tagdoc': tagdoc('Chocolate and butter.'),
  };
  const index = { tags: {} };
  assert.deepEqual(searchVault(contents, index, 'grid solar'), []);
  assert.deepEqual(
    new Set(
      searchVault(contents, index, 'grid solar', 10, { matchAll: false }).map((item) => item.path)
    ),
    new Set(['Grid.tagdoc', 'Solar.tagdoc'])
  );
  assert.ok(
    searchVault(contents, index, 'grid solar', 10, { matchAll: false }).every((item) =>
      Number.isFinite(item.rank)
    )
  );
});

test('semantic and keyword candidates share mandatory tags and accent-folded phrase filters', async () => {
  const { filterSearchDocuments, searchVault } = await import('../src/lib/search/search.js');
  const contents = {
    'Exact.tagdoc': tagdoc('Political capital and électricité.', { tags: ['neg'] }),
    'Split.tagdoc': tagdoc('Political unrelated capital and electricity.', { tags: ['neg'] }),
    'Other.tagdoc': tagdoc('Political capital.', { tags: ['aff'] }),
    'Round.flow': 'Political capital.',
  };
  const index = { tags: { neg: ['Exact.tagdoc', 'Split.tagdoc'], aff: ['Other.tagdoc'] } };
  assert.deepEqual(filterSearchDocuments(contents, index, 'tag:neg "political capital" energy'), {
    'Exact.tagdoc': 'Political capital and électricité.',
  });
  assert.deepEqual(
    searchVault(contents, index, 'tag:neg "political capital" energy', 10, { matchAll: false }).map(
      (item) => item.path
    ),
    ['Exact.tagdoc']
  );
  assert.deepEqual(Object.keys(filterSearchDocuments(contents, index, '"ELECTRICITE"')), [
    'Exact.tagdoc',
  ]);
  assert.deepEqual(filterSearchDocuments(contents, index, 'tag:missing'), {});
  assert.deepEqual(Object.keys(filterSearchDocuments(contents, index, 'tag:neg')), [
    'Exact.tagdoc',
    'Split.tagdoc',
  ]);
});

test('rank fusion promotes agreement, retrieves semantic-only matches and limits after fusion', async () => {
  const { mergeHybridResults } = await import('../src/lib/search/search.js');
  const keywords = [
    { path: 'Exact.tagdoc', rank: 1000, matches: [{ position: 4, text: 'Exact keyword phrase' }] },
    { path: 'Both.tagdoc', rank: 50, matches: [{ position: 2, text: 'Related evidence' }] },
  ];
  const semantic = [
    { path: 'Meaning.tagdoc', score: 0.95, position: 8, text: 'A relevant paraphrase' },
    { path: 'Both.tagdoc', score: 0.9, position: 5, text: 'Best matching passage' },
  ];
  const results = mergeHybridResults(keywords, semantic, 3);
  assert.equal(results.length, 3);
  assert.equal(results[0].path, 'Both.tagdoc', 'Agreement across independent rankings should win');
  assert.deepEqual(results[0].sources, ['keyword', 'semantic']);
  assert.equal(results[0].score, 0.9);
  assert.deepEqual(
    results[0].matches.map((match) => match.position),
    [2, 5]
  );
  assert.deepEqual(mergeHybridResults(keywords, semantic, 1), [results[0]]);
  assert.ok(results.some((item) => item.path === 'Meaning.tagdoc'));
  const rescaled = mergeHybridResults(
    keywords.map((item) => ({ ...item, rank: item.rank * 1e8 })),
    semantic.map((item) => ({ ...item, score: item.score / 1000 })),
    3
  );
  assert.deepEqual(
    rescaled.map((item) => item.path),
    results.map((item) => item.path),
    'Unlike score scales must not change rank fusion'
  );
});

test('fusion avoids duplicated files, sources and snippets and bounds excerpt count', async () => {
  const { mergeHybridResults } = await import('../src/lib/search/search.js');
  const keyword = {
    path: 'Card.tagdoc',
    matches: [
      { position: 1, text: 'zero' },
      { position: 7, text: 'one' },
      { position: 12, text: 'two' },
      { position: 17, text: 'three' },
      { position: 24, text: 'four' },
    ],
  };
  const semantic = { path: 'Card.tagdoc', score: 0.7, position: 1, text: 'zero' };
  const [result] = mergeHybridResults([keyword, keyword], [semantic, semantic]);
  assert.deepEqual(result.sources, ['keyword', 'semantic']);
  assert.equal(result.rank, 2 / 61);
  assert.equal(result.matches.length, 4);
  assert.equal(new Set(result.matches.map((item) => item.position)).size, 4);
});

test('hybrid JSON document snippets do not invent source lines or discard distinct passages', async () => {
  const { mergeHybridResults } = await import('../src/lib/search/search.js');
  const keyword = {
    path: 'Evidence.tagdoc',
    matches: [
      { line: undefined, text: 'First passage' },
      { line: undefined, text: 'Second passage' },
    ],
  };
  const semantic = { path: 'Evidence.tagdoc', score: 0.8, line: 42, text: 'Third passage' };
  assert.deepEqual(mergeHybridResults([keyword], [semantic])[0].matches, [
    { line: undefined, text: 'First passage' },
    { line: undefined, text: 'Second passage' },
    { line: undefined, text: 'Third passage' },
  ]);
});

test('keyword-only and semantic-only fusion preserve rankings and deterministic ties', async () => {
  const { mergeHybridResults } = await import('../src/lib/search/search.js');
  const keywords = [
    { path: 'Z.tagdoc', matches: [] },
    { path: 'A.tagdoc', matches: [] },
  ];
  const semantic = [{ path: 'B.tagdoc', score: 0.9, position: 1, text: 'evidence' }];
  assert.deepEqual(
    mergeHybridResults(keywords, []).map((item) => item.path),
    ['Z.tagdoc', 'A.tagdoc']
  );
  assert.deepEqual(mergeHybridResults([], semantic)[0].sources, ['semantic']);
  assert.deepEqual(
    mergeHybridResults([keywords[0]], semantic).map((item) => item.path),
    ['B.tagdoc', 'Z.tagdoc']
  );
  assert.deepEqual(mergeHybridResults([], []), []);
  for (const limit of [0, -1, 1.5, 1001, NaN]) {
    assert.throws(() => mergeHybridResults([], [], limit), /Maximum search results/);
  }
});

test('search jumps preserve positions for document and plain-file paths', async () => {
  const { makeJump } = await import('../src/lib/search/jump.js');

  assert.deepEqual(makeJump('Notes.tagdoc', { position: 15 }, 500), {
    path: 'Notes.tagdoc',
    line: undefined,
    cellMap: undefined,
    position: 15,
    n: 500,
  });

  const markdown = makeJump('Notes.md', { line: 5, cellMap: undefined }, 1000);
  assert.deepEqual(markdown, { path: 'Notes.md', line: 5, cellMap: undefined, n: 1000 });
  assert.equal(typeof markdown.line, 'number');

  // A flow match carries the synthetic-line-to-cell map through to FlowEditor.
  const cellMap = [undefined, { sheetIndex: 0, row: 1, column: 2 }];
  const flow = makeJump('Round.flow', { line: 1, cellMap }, 2000);
  assert.deepEqual(flow, { path: 'Round.flow', line: 1, cellMap, n: 2000 });
  assert.deepEqual(flow.cellMap[flow.line], { sheetIndex: 0, row: 1, column: 2 });

  // Other callers still open with a bare line number.
  assert.deepEqual(makeJump('Legacy.md', 3, 3000), {
    path: 'Legacy.md',
    line: 3,
    cellMap: undefined,
    n: 3000,
  });
});

test('tagDocumentSearchIndex matches standalone helpers and parses each document once', async () => {
  const { Node } = await import('@tiptap/pm/model');
  const {
    createTagDocument,
    serializeTagDocument,
    tagDocumentOutline,
    tagDocumentSearchData,
    tagDocumentSearchIndex,
    tagDocumentSearchPositions,
  } = await import('../src/lib/editor/tagDocument.js');

  const doc = createTagDocument({
    type: 'doc',
    content: [
      heading([
        text('Clean ', [{ type: 'bold' }]),
        wikiLink('Target', { alias: 'energy' }),
        text(' & grid', [{ type: 'italic' }]),
      ]),
      {
        type: 'card',
        content: [
          {
            type: 'heading',
            attrs: { level: 4 },
            content: [{ type: 'text', text: 'Nested claim' }],
          },
          {
            type: 'heading',
            attrs: { level: 3 },
          },
          {
            type: 'citation',
            attrs: { author: 'Smith', year: '2024' },
            content: [{ type: 'text', text: 'Smith 2024' }],
          },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'See ' },
              wikiLink('Grid', { alias: 'power' }),
              { type: 'hardBreak' },
              { type: 'text', text: 'Grid resilience improves.' },
            ],
          },
        ],
      },
    ],
  });
  doc.metadata.tags = ['#Policy', 'climate/action'];
  const source = serializeTagDocument(doc);

  const countParses = (fn) => {
    const originalParse = JSON.parse;
    const originalFromJSON = Node.fromJSON;
    let jsonParseCalls = 0;
    let nodeFromJsonCalls = 0;
    JSON.parse = (...args) => {
      jsonParseCalls++;
      return originalParse(...args);
    };
    Node.fromJSON = function patchedFromJSON(schema, json) {
      if (json && json.type === 'doc') {
        nodeFromJsonCalls++;
      }
      return originalFromJSON.call(this, schema, json);
    };
    try {
      const value = fn();
      return { value, jsonParseCalls, nodeFromJsonCalls };
    } finally {
      JSON.parse = originalParse;
      Node.fromJSON = originalFromJSON;
    }
  };

  const full = countParses(() => tagDocumentSearchIndex(source));
  const data = countParses(() => tagDocumentSearchData(source));
  const positions = countParses(() => tagDocumentSearchPositions(source));
  const outline = countParses(() => tagDocumentOutline(source));

  assert.equal(full.jsonParseCalls, 1);
  assert.equal(full.nodeFromJsonCalls, 1);
  assert.equal(data.jsonParseCalls, 1);
  assert.equal(data.nodeFromJsonCalls, 1);
  assert.equal(positions.jsonParseCalls, 1);
  assert.equal(positions.nodeFromJsonCalls, 1);
  assert.equal(outline.jsonParseCalls, 1);
  assert.equal(outline.nodeFromJsonCalls, 1);

  assert.equal(full.value.text, data.value.text);
  assert.deepEqual(full.value.tags, data.value.tags);
  assert.deepEqual(full.value.links, data.value.links);
  assert.deepEqual(full.value.positions, positions.value);
  assert.deepEqual(full.value.headings, outline.value);

  const textAndLinks = tagDocumentSearchIndex(source, { positions: false, headings: false });
  assert.deepEqual(textAndLinks, data.value);
  assert.equal('positions' in textAndLinks, false);
  assert.equal('headings' in textAndLinks, false);

  const textOnly = tagDocumentSearchIndex(source, {
    positions: false,
    headings: false,
    links: false,
  });
  assert.deepEqual(textOnly, { text: data.value.text, tags: data.value.tags });
  assert.throws(() => tagDocumentSearchIndex('{'), /Invalid document JSON/);
});

test('createSearchEngine and filterSearchDocuments parse each .tagdoc once and reuse snapshot helpers', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { Node } = await import('@tiptap/pm/model');
  const { createSearchEngine, filterSearchDocuments } = await import('../src/lib/search/search.js');
  const { tagDocumentSearchPositions } = await import('../src/lib/editor/tagDocument.js');

  const contents = {
    'Energy.tagdoc': tagdoc(
      [
        heading('Clean energy'),
        paragraph([
          text('Grid resilience '),
          wikiLink('Transmission', { alias: 'upgrades' }),
          { type: 'hardBreak' },
          text('Political capital matters.'),
        ]),
      ],
      { tags: ['#Policy', 'climate/action'] }
    ),
    'Other.tagdoc': tagdoc([heading('Other'), paragraph('Solar electricity evidence.')], {
      tags: ['aff'],
    }),
    'Ignored.md': '# Not indexed\n\nGrid resilience.',
  };
  const index = { tags: {} };
  const tagdocPaths = Object.keys(contents).filter((file) => file.endsWith('.tagdoc'));

  const measure = (fn) => {
    const originalParse = JSON.parse;
    const originalFromJSON = Node.fromJSON;
    let jsonParseCalls = 0;
    let nodeFromJsonCalls = 0;
    JSON.parse = (...args) => {
      jsonParseCalls++;
      return originalParse(...args);
    };
    Node.fromJSON = function patchedFromJSON(schema, json) {
      if (json && json.type === 'doc') {
        nodeFromJsonCalls++;
      }
      return originalFromJSON.call(this, schema, json);
    };
    try {
      const value = fn();
      return { value, jsonParseCalls, nodeFromJsonCalls };
    } finally {
      JSON.parse = originalParse;
      Node.fromJSON = originalFromJSON;
    }
  };

  const created = measure(() => createSearchEngine(contents, index));
  assert.equal(created.jsonParseCalls, tagdocPaths.length);
  assert.equal(created.nodeFromJsonCalls, tagdocPaths.length);

  const search = created.value;
  for (const query of ['', 'tag:policy "grid resilience"', '-tag:aff', 'tag:climate/action']) {
    const viaEngine = measure(() => search.filterDocuments(query));
    assert.equal(viaEngine.jsonParseCalls, 0);
    assert.equal(viaEngine.nodeFromJsonCalls, 0);

    const standalone = measure(() => filterSearchDocuments(contents, index, query));
    assert.equal(standalone.jsonParseCalls, tagdocPaths.length);
    assert.equal(standalone.nodeFromJsonCalls, tagdocPaths.length);
    assert.deepEqual(viaEngine.value, standalone.value);
  }

  for (const file of tagdocPaths) {
    const expectedPositions = tagDocumentSearchPositions(contents[file]);
    for (const [line, position] of expectedPositions.entries()) {
      const lookup = measure(() => search.positionFor(file, line));
      assert.equal(lookup.jsonParseCalls, 0);
      assert.equal(lookup.nodeFromJsonCalls, 0);
      assert.equal(lookup.value, position);
    }
  }
  assert.equal(search.positionFor('Missing.tagdoc', 0), undefined);
  assert.equal(search.positionFor('Energy.tagdoc', 999), undefined);

  // Mutating contents after engine creation must not alter engine snapshot helpers.
  const originalEnergy = contents['Energy.tagdoc'];
  contents['Energy.tagdoc'] = tagdoc('Replaced agriculture note.');
  assert.deepEqual(Object.keys(search.filterDocuments('tag:policy "grid resilience"')), [
    'Energy.tagdoc',
  ]);
  assert.equal(
    search.positionFor('Energy.tagdoc', 0),
    tagDocumentSearchPositions(originalEnergy).get(0)
  );

  // SearchModal hybrid search reuses the memoized engine instead of reparsing .tagdoc files.
  const modalSource = fs.readFileSync(
    path.join(__dirname, '../src/components/dialogs/SearchModal.jsx'),
    'utf8'
  );
  assert.match(modalSource, /search\.filterDocuments\(/);
  assert.match(modalSource, /search\.positionFor\(/);
  assert.doesNotMatch(modalSource, /\bfilterSearchDocuments\b/);
  assert.doesNotMatch(modalSource, /\btagDocumentSearchPositions\b/);
});
