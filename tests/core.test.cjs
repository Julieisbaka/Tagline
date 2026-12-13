const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chunksFor, cosine, digest } = require('../electron/embeddingMath.cjs');

test('chunks preserve all words, overlap, and source line locations', () => {
  const text = Array.from({ length: 500 }, (_, i) => `word${i}`).join('\n');
  const chunks = chunksFor(text);
  assert.equal(chunks.length, 4);
  assert.equal(chunks[1].line, 130);
  assert.equal(chunks[0].text.split(' ').length, 160);
  const recovered = new Set(chunks.flatMap((c) => c.text.split(' ')));
  assert.equal(recovered.size, 500);
  assert.deepEqual(chunksFor(''), []);
});

test('cosine scores and cache fingerprints are deterministic', () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.equal(cosine([0, 0], [1, 1]), 0);
  assert.throws(() => cosine([1], [1, 2]));
  assert.equal(digest('note'), digest('note'));
  assert.notEqual(digest('note'), digest('changed'));
});
