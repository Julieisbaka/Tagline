const { test } = require('node:test');
const assert = require('node:assert/strict');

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
  const contents = { 'Energy.tagdoc': json, 'Other.md': 'Other evidence.' };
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

test('search finds and displays normalized heading titles without changing source documents', async () => {
  const { searchVault, filterSearchDocuments } = await import('../src/lib/search/search.js');
  const source = '# **Clean** [[Target|energy]] &amp; <em>grid</em>\n\nEvidence.';
  const contents = { 'Case.md': source };
  const index = { tags: {} };
  const results = searchVault(contents, index, '"clean energy"');
  assert.equal(results[0].matches[0].text, 'Clean energy & grid');
  assert.equal(results[0].matches[0].line, 0);
  assert.deepEqual(filterSearchDocuments(contents, index, '"clean energy"'), contents);
  assert.equal(searchVault(contents, index, 'target')[0].path, 'Case.md');
  const reference = { 'Reference.md': '# [Clean][ref] **energy**\n\n[ref]: https://example.com' };
  assert.equal(searchVault(reference, index, '"clean energy"')[0].matches[0].text, 'Clean energy');
  const nested = { 'Nested.md': '> ## **Nested** [[Target|energy]]\n> Evidence.' };
  assert.equal(searchVault(nested, index, '"nested energy"')[0].matches[0].text, 'Nested energy');
  assert.equal(searchVault(nested, index, '"nested energy"')[0].matches[0].line, 0);
});

test('passage proximity ranks a focused warrant above scattered term mentions', async () => {
  const { searchVault } = await import('../src/lib/search/search.js');
  const contents = {
    'A scattered.md': `Grid evidence.\n${'Unrelated text. '.repeat(60)}\nTransmission evidence.`,
    'Z focused.md': 'Grid upgrades improve transmission.',
  };
  const results = searchVault(contents, { tags: {} }, 'grid transmission');
  assert.equal(results[0].path, 'Z focused.md');
  assert.equal(results[0].matches[0].line, 0);
  const padding = 'Other evidence. '.repeat(20);
  const equallyLong = {
    'A scattered.md': `Grid ${padding}upgrades transmission.`,
    'Z focused.md': `Grid upgrades transmission. ${padding}`,
  };
  assert.equal(
    searchVault(equallyLong, { tags: {} }, 'grid transmission')[0].path,
    'Z focused.md',
    'Proximity must break ties between passages with the same words and no exact query phrase'
  );
});

test('single-edit typo recovery is explicit, conservative and never relaxes constraints', async () => {
  const { searchVault } = await import('../src/lib/search/search.js');
  const contents = {
    'Neg.md': '#neg\nTransmission infrastructure improves resilience.',
    'Aff.md': '#aff\nTransmission infrastructure improves resilience.',
  };
  const index = { tags: { neg: ['Neg.md'], aff: ['Aff.md'] } };
  for (const typo of ['transmision', 'transmisssion', 'transmissiom', 'transmisison']) {
    const results = searchVault(contents, index, `tag:neg ${typo}`);
    assert.deepEqual(
      results.map((result) => result.path),
      ['Neg.md'],
      typo
    );
    assert.equal(results[0].approximate, true);
    assert.deepEqual(results[0].matchedTerms, ['transmission']);
  }
  assert.deepEqual(searchVault(contents, index, 'tag:missing transmision'), []);
  assert.deepEqual(searchVault(contents, index, '"transmision"'), []);
  assert.deepEqual(searchVault(contents, index, 'transmision nonexistent'), []);
  assert.deepEqual(searchVault({ 'Test.md': 'grid' }, { tags: {} }, 'gird'), []);
  const exact = searchVault({ ...contents, 'Exact.md': 'transmision' }, index, 'transmision');
  assert.deepEqual(
    exact.map((result) => result.path),
    ['Exact.md']
  );
  assert.equal(exact[0].approximate, undefined);
});

test('prepared engines keep a content snapshot and new engines reflect edits and removals', async () => {
  const { createSearchEngine, searchVault } = await import('../src/lib/search/search.js');
  const contents = { 'Grid.md': '# Grid\nTransmission infrastructure.' };
  const index = { tags: {} };
  const search = createSearchEngine(contents, index);
  for (const query of ['grid', 'transmission', 'transmision', '"transmission infrastructure"']) {
    assert.deepEqual(search(query), searchVault(contents, index, query));
  }
  contents['Grid.md'] = 'New evidence about agriculture.';
  assert.equal(search('transmission').length, 1);
  assert.equal(createSearchEngine(contents, index)('transmission').length, 0);
  delete contents['Grid.md'];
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
    'Grid.md': '# Grid\nTransmission infrastructure.',
    'Solar.md': 'Solar electricity improves energy supply.',
    'Food.md': 'Chocolate and butter.',
  };
  const index = { tags: {} };
  assert.deepEqual(searchVault(contents, index, 'grid solar'), []);
  assert.deepEqual(
    new Set(
      searchVault(contents, index, 'grid solar', 10, { matchAll: false }).map((item) => item.path)
    ),
    new Set(['Grid.md', 'Solar.md'])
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
    'Exact.md': '#neg\nPolitical capital and électricité.',
    'Split.md': '#neg\nPolitical unrelated capital and electricity.',
    'Other.md': '#aff\nPolitical capital.',
    'Round.flow': 'Political capital.',
  };
  const index = { tags: { neg: ['Exact.md', 'Split.md'], aff: ['Other.md'] } };
  assert.deepEqual(filterSearchDocuments(contents, index, 'tag:neg "political capital" energy'), {
    'Exact.md': contents['Exact.md'],
  });
  assert.deepEqual(
    searchVault(contents, index, 'tag:neg "political capital" energy', 10, { matchAll: false }).map(
      (item) => item.path
    ),
    ['Exact.md']
  );
  assert.deepEqual(Object.keys(filterSearchDocuments(contents, index, '"ELECTRICITE"')), [
    'Exact.md',
  ]);
  assert.deepEqual(filterSearchDocuments(contents, index, 'tag:missing'), {});
  assert.deepEqual(Object.keys(filterSearchDocuments(contents, index, 'tag:neg')), [
    'Exact.md',
    'Split.md',
  ]);
});

test('rank fusion promotes agreement, retrieves semantic-only matches and limits after fusion', async () => {
  const { mergeHybridResults } = await import('../src/lib/search/search.js');
  const keywords = [
    { path: 'Exact.md', rank: 1000, matches: [{ line: 4, text: 'Exact keyword phrase' }] },
    { path: 'Both.md', rank: 50, matches: [{ line: 2, text: 'Related evidence' }] },
  ];
  const semantic = [
    { path: 'Meaning.md', score: 0.95, line: 8, text: 'A relevant paraphrase' },
    { path: 'Both.md', score: 0.9, line: 5, text: 'Best matching passage' },
  ];
  const results = mergeHybridResults(keywords, semantic, 3);
  assert.equal(results.length, 3);
  assert.equal(results[0].path, 'Both.md', 'Agreement across independent rankings should win');
  assert.deepEqual(results[0].sources, ['keyword', 'semantic']);
  assert.equal(results[0].score, 0.9);
  assert.deepEqual(
    results[0].matches.map((match) => match.line),
    [2, 5]
  );
  assert.deepEqual(mergeHybridResults(keywords, semantic, 1), [results[0]]);
  assert.ok(results.some((item) => item.path === 'Meaning.md'));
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
    path: 'Card.md',
    matches: [
      { line: 0, text: 'zero' },
      { line: 1, text: 'one' },
      { line: 2, text: 'two' },
      { line: 3, text: 'three' },
      { line: 4, text: 'four' },
    ],
  };
  const semantic = { path: 'Card.md', score: 0.7, line: 0, text: 'zero' };
  const [result] = mergeHybridResults([keyword, keyword], [semantic, semantic]);
  assert.deepEqual(result.sources, ['keyword', 'semantic']);
  assert.equal(result.rank, 2 / 61);
  assert.equal(result.matches.length, 4);
  assert.equal(new Set(result.matches.map((item) => item.line)).size, 4);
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
    { path: 'Z.md', matches: [] },
    { path: 'A.md', matches: [] },
  ];
  const semantic = [{ path: 'B.md', score: 0.9, line: 0, text: 'evidence' }];
  assert.deepEqual(
    mergeHybridResults(keywords, []).map((item) => item.path),
    ['Z.md', 'A.md']
  );
  assert.deepEqual(mergeHybridResults([], semantic)[0].sources, ['semantic']);
  assert.deepEqual(
    mergeHybridResults([keywords[0]], semantic).map((item) => item.path),
    ['B.md', 'Z.md']
  );
  assert.deepEqual(mergeHybridResults([], []), []);
  for (const limit of [0, -1, 1.5, 1001, NaN]) {
    assert.throws(() => mergeHybridResults([], [], limit), /Maximum search results/);
  }
});

test('search opens produce a jump with a numeric line for markdown and a cell map for flows', async () => {
  const { makeJump } = await import('../src/lib/search/jump.js');

  // SearchModal always passes the object payload. For a note there is no
  // cellMap, so the editor only receives a plain line number to scroll to.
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
