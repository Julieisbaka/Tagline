const { test } = require('node:test');
const assert = require('node:assert/strict');

test('TagDocument heading slugs normalize text and remain stable for punctuation-only headings', async () => {
  const { tagDocumentHeadingSlug } = await import('../src/lib/editor/tagDocument.js');
  assert.equal(tagDocumentHeadingSlug('Clean energy'), 'clean-energy');
  assert.equal(tagDocumentHeadingSlug('日本語'), '日本語');
  assert.equal(tagDocumentHeadingSlug('!!!'), tagDocumentHeadingSlug('!!!'));
  assert.notEqual(tagDocumentHeadingSlug('!!!'), tagDocumentHeadingSlug('???'));
});
