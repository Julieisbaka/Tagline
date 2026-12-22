const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tagdoc, paragraph, text, wikiLink } = require('./helpers/tagdoc.cjs');

const flowFile = (sheets) => JSON.stringify({ version: 1, sheets });

test('flow documents expose sheet and column headings plus cell text', async () => {
  const { flowDocument } = await import('../src/lib/flow/flowText.js');
  const content = flowFile([
    {
      name: 'Case',
      columns: ['1AC', '1NC'],
      rows: [
        ['Aff plan text', ''],
        ['', 'Neg block text'],
      ],
    },
  ]);
  const { text, cells, headingLines } = flowDocument(content);
  assert.ok(text.includes('Sheet: Case'));
  assert.ok(text.includes('Column: 1AC'));
  assert.ok(text.includes('Column: 1NC'));
  assert.ok(!text.includes('# Case'));
  assert.deepEqual([...headingLines], [0, 1, 3]);
  assert.ok(text.includes('Aff plan text'));
  assert.ok(text.includes('Neg block text'));
  assert.ok(!text.includes('"version"'));
  assert.equal(cells, 'Aff plan text\nNeg block text');
  assert.deepEqual(flowDocument('not json'), {
    text: 'not json',
    cells: 'not json',
    cellMap: [],
    headingLines: new Set(),
  });
});

test('keyword search finds flow cells and treats sheet and column names as headings', async () => {
  const { searchVault, filterSearchDocuments } = await import('../src/lib/search/search.js');
  const contents = {
    'Round.flow': flowFile([
      {
        name: 'Case',
        columns: ['1AC', '1NC'],
        rows: [
          ['Aff plan text', ''],
          ['', 'Neg block text'],
        ],
      },
    ]),
    'Notes.tagdoc': tagdoc('Political capital.', { tags: ['neg'] }),
  };
  const index = { tags: { neg: ['Notes.tagdoc'] } };
  const found = searchVault(contents, index, 'Aff plan text');
  assert.equal(found[0].path, 'Round.flow');
  assert.ok(found[0].matches.some((match) => match.text.includes('Aff plan text')));
  assert.ok(
    searchVault(contents, index, 'Case 1AC').some((result) => result.path === 'Round.flow')
  );
  const filtered = filterSearchDocuments(contents, index, '"Neg block"');
  assert.deepEqual(Object.keys(filtered), ['Round.flow']);
  assert.ok(filtered['Round.flow'].includes('Neg block text'));
});

test('flow cells contribute links and backlinks without indexing inline tags', async () => {
  const { buildIndex } = await import('../src/lib/vault/vault.js');
  const { searchVault } = await import('../src/lib/search/search.js');
  const contents = {
    'Round.flow': flowFile([
      { name: 'Case', columns: ['1AC'], rows: [['See [[Notes]] and #neg']] },
    ]),
    'Notes.tagdoc': tagdoc(
      [paragraph([text('Links to '), wikiLink('Round.flow', { heading: 'Case' }), text('.')])],
      { tags: ['neg'] }
    ),
  };
  const index = buildIndex(contents);
  assert.deepEqual(index.links['Round.flow'], ['Notes.tagdoc']);
  assert.deepEqual(index.backlinks['Round.flow'], ['Notes.tagdoc']);
  assert.ok(index.backlinks['Notes.tagdoc'].includes('Round.flow'));
  assert.deepEqual(index.tags.neg, ['Notes.tagdoc']);
  assert.deepEqual(
    searchVault(contents, index, '"#neg"').map((result) => result.path),
    ['Round.flow']
  );
  assert.deepEqual(
    searchVault(contents, index, 'tag:neg').map((result) => result.path),
    ['Notes.tagdoc']
  );
});

test('flowDocument maps synthetic cell lines back to sheet, row and column', async () => {
  const { flowDocument } = await import('../src/lib/flow/flowText.js');
  const content = flowFile([
    {
      name: 'Case',
      columns: ['1AC', '1NC'],
      rows: [
        ['Aff plan text', ''],
        ['', 'Neg block text'],
      ],
    },
  ]);
  const { text, cellMap } = flowDocument(content);
  // Lines: 0 'Sheet: Case', 1 'Column: 1AC', 2 'Aff plan text', 3 'Column: 1NC', 4 'Neg block text'
  assert.equal(cellMap[0], undefined);
  assert.equal(cellMap[1], undefined);
  assert.deepEqual(cellMap[2], { sheetIndex: 0, row: 0, column: 0 });
  assert.equal(cellMap[3], undefined);
  assert.deepEqual(cellMap[4], { sheetIndex: 0, row: 1, column: 1 });
  assert.ok(text.includes('Sheet: Case'));
  assert.ok(text.includes('Aff plan text'));
});

test('multiline cells map every physical line to the same cell', async () => {
  const { flowDocument } = await import('../src/lib/flow/flowText.js');
  const { searchVault } = await import('../src/lib/search/search.js');
  const content = flowFile([
    {
      name: 'Case',
      columns: ['1AC', '1NC'],
      rows: [['line one\nline two', 'FIRST\nSECOND']],
    },
  ]);
  const { text, cellMap } = flowDocument(content);
  const lines = text.split('\n');
  assert.deepEqual(lines, [
    'Sheet: Case',
    'Column: 1AC',
    'line one',
    'line two',
    'Column: 1NC',
    'FIRST',
    'SECOND',
  ]);
  assert.equal(cellMap.length, lines.length, 'one map entry per synthetic search line');
  assert.deepEqual(cellMap[2], { sheetIndex: 0, row: 0, column: 0 });
  assert.deepEqual(cellMap[3], { sheetIndex: 0, row: 0, column: 0 });
  assert.equal(cellMap[4], undefined);
  assert.deepEqual(cellMap[5], { sheetIndex: 0, row: 0, column: 1 });
  assert.deepEqual(cellMap[6], { sheetIndex: 0, row: 0, column: 1 });

  const [result] = searchVault({ 'Round.flow': content }, { tags: {} }, 'SECOND');
  assert.equal(result.matches[0].line, 6);
  assert.deepEqual(cellMap[result.matches[0].line], { sheetIndex: 0, row: 0, column: 1 });
});
