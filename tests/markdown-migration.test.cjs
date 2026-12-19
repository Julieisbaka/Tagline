const { test } = require('node:test');
const assert = require('node:assert/strict');

test('Markdown conversion preserves formatting and properties without guessing citations', async () => {
  const { migrateMarkdown } = await import('../extensions/importer/documentMigration.js');
  const { serializeTagDocument, parseTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const source =
    '---\ntags: [policy, neg]\nauthor: Smith\nscore: 0.1\n---\n' +
    '<!-- card:start -->\n\n#### Claim\n\n**Smith 2024**\n\nEvidence\n\n<!-- card:end -->\n';
  const { document, warnings } = migrateMarkdown(source);
  assert.deepEqual(document.metadata, { tags: ['policy', 'neg'], author: 'Smith', score: 0.1 });
  const [card] = document.content.content;
  assert.equal(card.type, 'card');
  assert.equal(card.content[0].type, 'heading');
  assert.equal(card.content[1].type, 'paragraph');
  assert.equal(card.content[1].content[0].marks[0].type, 'bold');
  assert.match(warnings[0], /citations.*kept unchanged/);
  assert.deepEqual(parseTagDocument(serializeTagDocument(document)), document);
});

test('unmarked and malformed card boundaries remain unchanged with warnings', async () => {
  const { migrateMarkdown } = await import('../extensions/importer/documentMigration.js');
  const unmarked = migrateMarkdown('#### Possible claim\n\nText');
  assert.equal(unmarked.document.content.content[0].type, 'heading');
  assert.match(unmarked.warnings[0], /may be a card/);
  const nested = migrateMarkdown(
    '<!-- card:start -->\n\n<!-- card:start -->\n\nText\n\n<!-- card:end -->\n\n<!-- card:end -->'
  );
  assert.deepEqual(
    nested.document.content.content.map((node) => node.type),
    ['cardMarker', 'cardMarker', 'paragraph', 'cardMarker', 'cardMarker']
  );
  assert.match(nested.warnings[0], /Ambiguous/);
  const empty = migrateMarkdown('<!-- card:start -->\n\n<!-- card:end -->');
  assert.equal(empty.document.content.content[0].type, 'cardMarker');
  assert.match(empty.warnings[0], /empty/);
});

test('conversion rejects Markdown and YAML that cannot be preserved safely', async () => {
  const { migrateMarkdown } = await import('../extensions/importer/documentMigration.js');
  for (const source of [
    '![Diagram](image.png)',
    '[Label][source]\n\n[source]: https://example.com',
    '---\ntitle: value # keep this comment\n---\nText',
    '---\na: &anchor text\nb: *anchor\n---\nText',
    '---\nid: 9007199254740993\n---\nText',
    '---\nscore: 0.1234567890123456789\n---\nText',
    '---\nscore: 1.000000000000000001\n---\nText',
    '---\nscore: 1e-9999\n---\nText',
    '---\ntitle: [unterminated\n---\nText',
  ]) {
    assert.throws(() => migrateMarkdown(source), /manual migration|required|frontmatter/i, source);
  }
});

test('empty Markdown becomes a valid empty Tiptap document', async () => {
  const { migrateMarkdown } = await import('../extensions/importer/documentMigration.js');
  assert.deepEqual(migrateMarkdown('').document.content, {
    type: 'doc',
    content: [{ type: 'paragraph' }],
  });
});

test('Importer preserves custom links, underline, and evidence-review annotations', async () => {
  const { migrateMarkdown } = await import('../extensions/importer/documentMigration.js');
  const [link] = migrateMarkdown('[[Note#Heading|Alias]]').document.content.content;
  assert.deepEqual(link.content[0], {
    type: 'wikiLink',
    attrs: { target: 'Note', heading: 'Heading', alias: 'Alias', embed: false },
  });
  const [paragraph] = migrateMarkdown('++underline++').document.content.content;
  assert.deepEqual(paragraph.content[0].marks, [{ type: 'underline' }]);
  const [comment] = migrateMarkdown('<!-- Evidence checkup (link): review -->').document.content
    .content;
  assert.deepEqual(comment, {
    type: 'evidenceCheckupComment',
    attrs: { category: 'link', text: 'review' },
  });
});
