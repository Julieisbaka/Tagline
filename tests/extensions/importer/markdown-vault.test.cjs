const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');

test('bundled Importer imports a vault in a worker-like realm without Node or app globals', async () => {
  const { buildExtensions } = require('../../../scripts/build-extensions.cjs');
  await buildExtensions();
  const source = await fs.readFile(
    path.join(__dirname, '..', '..', '..', 'extensions', 'importer', 'bundle.js'),
    'utf8'
  );
  const commands = new Map();
  let submitted;
  let onMessage;
  let selected = { name: 'Note.md', bytes: new TextEncoder().encode('# Original\n') };
  const messages = [];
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
        postMessage: async (_id, message) => {
          messages.push(message);
        },
      },
      files: { choose: async () => selected },
      commands: { register: async (id, handler) => commands.set(id, handler) },
      vault: {
        stagedSnapshot: async () => ({
          token: 'snapshot',
          files: [{ path: 'Note.md', base64: Buffer.from('# Original\n').toString('base64') }],
        }),
        applyStagedChanges: async (request) => {
          submitted = request;
          return { canceled: false };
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
  assert.equal(submitted.token, 'snapshot');
  const converted = submitted.changes.find((item) => item.path === 'Note.tagdoc');
  assert.equal(JSON.parse(Buffer.from(converted.base64, 'base64')).type, 'tagline-document');
  assert.equal(submitted.changes.find((item) => item.path === 'Note.md').base64, null);
  assert.ok(submitted.changes.some((item) => item.path.endsWith('/markdown-to-json.json')));
  await onMessage({ action: 'choose' });
  assert.equal(messages.at(-1).type, 'preview');
  assert.equal(JSON.parse(messages.at(-1).content).type, 'tagline-document');
  selected = { name: 'Bad.md', bytes: Uint8Array.of(0xff) };
  await onMessage({ action: 'choose' });
  assert.equal(messages.at(-1).type, 'error');
});
