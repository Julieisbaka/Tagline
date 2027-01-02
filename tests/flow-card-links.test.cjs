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

test('rewriteFlowLinksBatch matches rewriteFlowLinks and preserves extensions and malformed input', async () => {
  const { createLinkResolver, rewriteFlowLinks, rewriteFlowLinksBatch } =
    await import('../src/lib/vault/vault.js');
  const paths = [
    'Card.tagdoc',
    'Evidence/Card.tagdoc',
    'Evidence/Other.tagdoc',
    'Evidence/Sub.flow',
    'Round.flow',
  ];
  const resolve = createLinkResolver(paths);
  const flow = JSON.stringify({
    version: 1,
    metadata: 'keep',
    sheets: [
      {
        name: 'Case',
        columns: ['1AC', '1NC'],
        rows: [
          [
            'Arg\n[[Evidence/Card.tagdoc#Tag|Card]] and [[Other|Second]]',
            'See [[Sub.flow|Flow]] and [[Card.tagdoc]]',
          ],
        ],
      },
    ],
  });
  const moves = [
    ['Evidence/Card.tagdoc', 'Moved/Card.tagdoc'],
    ['Evidence/Other.tagdoc', 'Moved/Other.tagdoc'],
    ['Evidence/Sub.flow', 'Moved/Sub.flow'],
  ];
  let sequential = flow;
  for (const [oldPath, newPath] of moves) {
    sequential = rewriteFlowLinks(sequential, oldPath, newPath, paths);
  }
  // Even when replacements specify keepExtension: false for .tagdoc, flow cells keep extensions.
  const replacements = new Map(
    moves.map(([oldPath, newPath]) => [
      oldPath,
      { newPath, keepExtension: oldPath.endsWith('.flow') },
    ])
  );
  const batched = rewriteFlowLinksBatch(flow, replacements, resolve);
  assert.equal(batched, sequential);
  const parsed = JSON.parse(batched);
  assert.equal(parsed.metadata, 'keep');
  assert.equal(
    parsed.sheets[0].rows[0][0],
    'Arg\n[[Moved/Card.tagdoc#Tag|Card]] and [[Moved/Other.tagdoc|Second]]'
  );
  assert.equal(parsed.sheets[0].rows[0][1], 'See [[Moved/Sub.flow|Flow]] and [[Card.tagdoc]]');
  assert.equal(rewriteFlowLinksBatch('invalid JSON', replacements, resolve), 'invalid JSON');
  assert.equal(rewriteFlowLinksBatch(flow, new Map(), resolve), flow);
});
