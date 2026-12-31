const { test } = require('node:test');
const assert = require('node:assert/strict');

const remote = (text, revisionId = 'r1') => ({
  documentId: 'google-1',
  title: 'Evidence',
  revisionId,
  body: {
    content: [{ paragraph: { elements: [{ textRun: { content: `${text}\n` } }] } }],
  },
});

test('linked documents preserve local metadata and use the latest remote as the next merge base', async () => {
  const {
    createLinkedGoogleDocument,
    prepareLinkedGoogleDocument,
    applyLinkedGoogleDocument,
    GOOGLE_DOCS_LINK,
  } = await import('../src/lib/editor/googleDocsLinked.js');
  const { parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  let source = createLinkedGoogleDocument({
    remote: remote('base'),
    connectionId: 'connection-1',
    account: { email: 'account@example.com' },
  }).source;
  const local = parseTagDocument(source);
  local.metadata.tags = ['debate'];
  local.content.content[0].content[0].text = 'local';
  source = serializeTagDocument(local);
  const readLocal = async () => source;
  const readRemote = async () => remote('remote', 'r2');
  const result = await prepareLinkedGoogleDocument({ readLocal, readRemote });
  assert.equal(result.prepared.merge.conflicts.length, 1);
  const outcome = await applyLinkedGoogleDocument({
    result,
    choices: ['local'],
    readLocal,
    readRemote,
    save: async (next, expected) => {
      assert.equal(expected, source);
      source = next;
    },
  });
  assert.equal(outcome.localOnly, true);
  const saved = parseTagDocument(source);
  assert.deepEqual(saved.metadata.tags, ['debate']);
  assert.equal(saved.content.content[0].content[0].text, 'local');
  assert.equal(saved.metadata[GOOGLE_DOCS_LINK].base.content.content[0].content[0].text, 'remote');
  assert.equal(saved.metadata[GOOGLE_DOCS_LINK].revisionId, 'r2');
  const again = await prepareLinkedGoogleDocument({ readLocal, readRemote });
  assert.equal(again.prepared.merge.conflicts.length, 0);
  assert.equal(again.prepared.merge.document.content.content[0].content[0].text, 'local');
});

test('linked refresh refuses stale local or remote revisions and propagates save failures', async () => {
  const { createLinkedGoogleDocument, prepareLinkedGoogleDocument, applyLinkedGoogleDocument } =
    await import('../src/lib/editor/googleDocsLinked.js');
  const original = createLinkedGoogleDocument({
    remote: remote('base'),
    connectionId: 'connection-1',
    account: { email: 'account@example.com' },
  }).source;
  const prepared = await prepareLinkedGoogleDocument({
    readLocal: async () => original,
    readRemote: async () => remote('remote', 'r2'),
  });
  let saved = false;
  const options = {
    result: prepared,
    choices: [],
    readLocal: async () => original,
    readRemote: async () => remote('remote', 'r2'),
    save: async () => {
      saved = true;
    },
  };
  await assert.rejects(
    applyLinkedGoogleDocument({ ...options, readLocal: async () => `${original} ` }),
    /local document changed/
  );
  await assert.rejects(
    applyLinkedGoogleDocument({ ...options, readRemote: async () => remote('newer', 'r3') }),
    /Google document changed/
  );
  let reads = 0;
  await assert.rejects(
    applyLinkedGoogleDocument({
      ...options,
      readLocal: async () => (++reads === 1 ? original : `${original} `),
    }),
    /local document changed/
  );
  assert.equal(saved, false);
  await assert.rejects(
    applyLinkedGoogleDocument({
      ...options,
      save: async () => {
        throw new Error('disk full');
      },
    }),
    /disk full/
  );
});

test('linked documents reject invalid links, wrong document identities and oversized local files', async () => {
  const { createLinkedGoogleDocument, prepareLinkedGoogleDocument } =
    await import('../src/lib/editor/googleDocsLinked.js');
  const input = {
    remote: remote('base'),
    connectionId: 'connection-1',
    account: { email: 'account@example.com' },
  };
  assert.throws(
    () => createLinkedGoogleDocument({ ...input, connectionId: '../other' }),
    /link metadata/
  );
  assert.throws(
    () => createLinkedGoogleDocument({ ...input, remote: remote('x'.repeat(3 * 1024 * 1024)) }),
    /size limit/
  );
  const source = createLinkedGoogleDocument(input).source;
  await assert.rejects(
    prepareLinkedGoogleDocument({
      readLocal: async () => source,
      readRemote: async () => ({ ...remote('other'), documentId: 'other' }),
    }),
    /expected document/
  );
});
