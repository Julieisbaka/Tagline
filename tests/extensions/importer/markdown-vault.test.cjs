const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');

test('bundled Importer previews and imports vault documents without changing sources', async () => {
  const { buildExtensions } = require('../../../scripts/build-extensions.cjs');
  await buildExtensions();
  const source = await fs.readFile(
    path.join(__dirname, '..', '..', '..', 'extensions', 'importer', 'bundle.js'),
    'utf8'
  );
  const commands = new Map();
  let onMessage;
  const messages = [];
  const created = [];
  let onVaultChanged;
  const originals = [
    { path: 'Folder/Note.md', base64: Buffer.from('# Original\n').toString('base64') },
    { path: 'Folder/Other.md', base64: Buffer.from('# Other\n').toString('base64') },
    { path: 'Bad.md', base64: Buffer.from([0xff]).toString('base64') },
    { path: 'Other.flow', base64: Buffer.from('unchanged').toString('base64') },
    {
      path: '.tagline/extensions/importer/old.md',
      base64: Buffer.from('# Old\n').toString('base64'),
    },
  ];
  const context = vm.createContext({
    TextEncoder,
    TextDecoder,
    URL,
    Uint8Array,
    Blob,
    Response,
    DOMException,
    crypto: require('node:crypto').webcrypto,
    atob,
    btoa,
    setTimeout,
    clearTimeout,
    console,
    tagline: {
      dialogs: {
        onMessage: async (_id, handler) => {
          onMessage = handler;
        },
        postMessage: async (_id, message) => messages.push(message),
        setHtml: async () => {},
        show: async () => {},
      },
      commands: { register: async (id, handler) => commands.set(id, handler) },
      events: {
        on: async (_name, handler) => {
          onVaultChanged = handler;
        },
      },
      vault: {
        stagedSnapshot: async () => ({ files: originals }),
        create: async (name, content) => {
          if (name === 'Folder/Other.tagdoc') {
            throw new Error('disk full');
          }
          created.push({ name, content });
          return name;
        },
      },
    },
  });
  assert.equal(
    vm.runInContext('typeof process + ":" + typeof require + ":" + typeof document', context),
    'undefined:undefined:undefined'
  );
  await vm.runInContext(`(async () => { ${source}\n })()`, context);
  await commands.get('import-markdown-vault')();
  await onMessage({ action: 'choose-vault' });
  const preview = messages.at(-1);
  assert.equal(preview.type, 'preview');
  assert.equal(preview.multiple, true);
  assert.match(preview.warnings[0], /Bad\.md/);
  assert.deepEqual(created, []);
  await onMessage({ action: 'save', content: preview.content });
  assert.equal(created.length, 1);
  assert.equal(created[0].name, 'Folder/Note.tagdoc');
  assert.equal(JSON.parse(created[0].content).type, 'tagline-document');
  assert.equal(Buffer.from(originals[0].base64, 'base64').toString(), '# Original\n');
  assert.match(messages.at(-1).message, /Added 1 document/);
  assert.match(messages.at(-1).message, /Folder\/Other\.tagdoc: disk full/);
  await onMessage({ action: 'save', content: preview.content });
  assert.match(messages.at(-1).message, /preview is no longer current/);
  assert.equal(created.length, 1);
  await onMessage({ action: 'choose-vault' });
  const secondPreview = messages.at(-1);
  await onVaultChanged({ open: true });
  await onMessage({ action: 'save', content: secondPreview.content });
  assert.match(messages.at(-1).message, /active vault changed/);
  assert.equal(created.length, 1);
});

test('batch import prepares documents in nested paths and accepts uppercase extensions', async () => {
  const { importMarkdownVault } = await import('../../../extensions/importer/vaultImport.js');
  const result = importMarkdownVault({
    files: [
      { path: 'A.md', base64: Buffer.from('# A\n').toString('base64') },
      { path: 'B.MD', base64: Buffer.from('# B\n').toString('base64') },
    ],
  });
  assert.deepEqual(
    result.documents.map((document) => document.path),
    ['A.tagdoc', 'B.tagdoc']
  );
  assert.deepEqual(result.warnings, []);
});
