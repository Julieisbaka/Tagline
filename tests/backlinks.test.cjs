const test = require('node:test');
const assert = require('node:assert/strict');
const { tagdoc, paragraph, text, wikiLink } = require('./helpers/tagdoc.cjs');

test('JSON document backlinks resolve aliases, headings and relative paths', async () => {
  const { buildIndex, backlinkSnippets } = await import('../src/lib/vault/vault.js');
  const target = 'Notes/Target.tagdoc';
  const source = 'Notes/Source.tagdoc';
  const other = 'Other.tagdoc';
  const alias = paragraph([
    text('See '),
    wikiLink(target, { alias: 'alias text' }),
    text(' here.'),
  ]);
  const heading = paragraph([
    text('See '),
    wikiLink('Target', { heading: 'Heading' }),
    text(' here.'),
  ]);
  const relative = paragraph([text('See '), wikiLink('./Notes/Target'), text(' here.')]);
  const contents = {
    [target]: tagdoc('Target'),
    [source]: tagdoc([alias, heading]),
    [other]: tagdoc([relative]),
  };
  const index = buildIndex(contents);
  assert.deepEqual(index.backlinks[target].sort(), [source, other]);
  assert.deepEqual(backlinkSnippets(contents[source], source, target, Object.keys(contents)), [
    'See alias text here.',
    'See Target here.',
  ]);
  assert.deepEqual(backlinkSnippets(contents[other], other, target, Object.keys(contents)), [
    'See ./Notes/Target here.',
  ]);
});

test('Markdown files do not participate in vault indexing or link resolution', async () => {
  const { buildIndex, isDocument, resolveLink } = await import('../src/lib/vault/vault.js');
  const contents = {
    'Target.md': '# Target',
    'Source.md': 'See [[Target]] and [Target](Target.md).',
    'Note.tagdoc': tagdoc([paragraph([wikiLink('Target')])]),
  };
  const index = buildIndex(contents);
  assert.deepEqual(index.paths, ['Note.tagdoc']);
  assert.equal(isDocument('Target.md'), false);
  assert.equal(resolveLink('Target', Object.keys(contents)), null);
});
