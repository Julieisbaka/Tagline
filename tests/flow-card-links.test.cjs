const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tagdoc, paragraph, wikiLink } = require('./helpers/tagdoc.cjs');

test('card links preserve cell text and resolve to the selected duplicate filename', async () => {
  const { linkCardInCell, flowsUsingCard } = await import('../src/lib/flow/flowCardLinks.js');
  const { buildIndex, rewriteFlowLinks } = await import('../src/lib/vault/vault.js');
  const cell = linkCardInCell('Argument', 'Evidence/Card.tagdoc');
  assert.equal(cell, 'Argument\n[[Evidence/Card.tagdoc|Card]]');
  assert.equal(linkCardInCell('Argument\n', 'Evidence/Card.tagdoc'), cell);
  assert.equal(linkCardInCell('', 'Evidence/Card.tagdoc'), '[[Evidence/Card.tagdoc|Card]]');
  assert.throws(() => linkCardInCell('', 'Bad#name.tagdoc'), /cannot be represented/);
  const flow = JSON.stringify({
    version: 1,
    metadata: 'keep',
    sheets: [{ name: 'Case', columns: ['1AC'], rows: [[cell]] }],
  });
  const contents = {
    'Card.tagdoc': tagdoc('Another card'),
    'Evidence/Card.tagdoc': tagdoc('Selected card'),
    'Round.flow': flow,
    'Note.tagdoc': tagdoc([paragraph([wikiLink('Evidence/Card.tagdoc')])]),
  };
  const index = buildIndex(contents);
  assert.deepEqual(index.links['Round.flow'], ['Evidence/Card.tagdoc']);
  assert.deepEqual(flowsUsingCard(index, 'Evidence/Card.tagdoc'), ['Round.flow']);
  assert.deepEqual(flowsUsingCard(index, 'Card.tagdoc'), []);
  const renamed = JSON.parse(
    rewriteFlowLinks(flow, 'Evidence/Card.tagdoc', 'Evidence/New.tagdoc', Object.keys(contents))
  );
  assert.equal(renamed.version, 1);
  assert.equal(renamed.metadata, 'keep');
  assert.equal(renamed.sheets[0].rows[0][0], 'Argument\n[[Evidence/New.tagdoc|Card]]');
  const updatedIndex = buildIndex({
    'Evidence/New.flow': '',
    'Evidence/New.tagdoc': tagdoc('Renamed card'),
    'Round.flow': JSON.stringify(renamed),
  });
  assert.deepEqual(flowsUsingCard(updatedIndex, 'Evidence/New.tagdoc'), ['Round.flow']);
  assert.equal(
    rewriteFlowLinks('invalid JSON', 'Card.tagdoc', 'New.tagdoc', Object.keys(contents)),
    'invalid JSON'
  );
  assert.equal(rewriteFlowLinks(flow, 'Card.tagdoc', 'New.tagdoc', Object.keys(contents)), flow);
});

test('legacy Markdown wikilinks are extracted as plain heading text', async () => {
  const { headingText } = await import('../src/lib/legacyMarkdown/markdown.js');
  assert.equal(headingText('[[Card#Evidence|Alias]]'), 'Alias');
  assert.equal(headingText('[[Missing]]'), 'Missing');
});
