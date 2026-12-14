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

test('legacy Markdown backlink snippets resolve aliases, headings, relative paths, and markdown links', async () => {
  const { buildIndex, backlinkSnippets } = await import('../src/lib/vault/vault.js');
  const target = 'Notes/Target.md';
  const paths = [target, 'Notes/Source.md', 'Other.md'];

  const aliasContent = 'See [[Notes/Target|alias text]] here.';
  const headingContent = 'See [[Target#Heading]] here.';
  const relativeContent = 'See [[../Notes/Target]] here.';
  const markdownContent = 'See [Label](./Notes/Target.md) here.';

  const contents = {
    [target]: '# Target',
    'Notes/Source.md': [aliasContent, headingContent].join('\n'),
    'Other.md': [relativeContent, markdownContent].join('\n'),
  };

  const index = buildIndex(contents);
  assert.deepEqual(index.backlinks[target].sort(), ['Notes/Source.md', 'Other.md']);

  assert.deepEqual(backlinkSnippets(aliasContent, 'Notes/Source.md', target, paths), [
    aliasContent,
  ]);
  assert.deepEqual(backlinkSnippets(headingContent, 'Notes/Source.md', target, paths), [
    headingContent,
  ]);
  assert.deepEqual(backlinkSnippets(relativeContent, 'Other.md', target, paths), [relativeContent]);
  assert.deepEqual(backlinkSnippets(markdownContent, 'Other.md', target, paths), [markdownContent]);
});
