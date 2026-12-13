const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');

test('bundled Migrator converts and imports in a worker-like realm without Node or app globals', async () => {
  const { buildExtensions } = require('../scripts/build-extensions.cjs');
  await buildExtensions();
  const source = await fs.readFile(
    path.join(__dirname, '..', 'extensions', 'migrator', 'bundle.js'),
    'utf8'
  );
  const commands = new Map();
  const importers = new Map();
  let submitted;
  const context = vm.createContext({
    TextEncoder,
    TextDecoder,
    URL,
    Uint8Array,
    atob,
    btoa,
    setTimeout,
    clearTimeout,
    console,
    tagline: {
      documents: { registerImporter: async (format, handler) => importers.set(format, handler) },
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
  const imported = await importers.get('markdown')('# Imported\n');
  assert.equal(imported.document.type, 'tagline-document');
  await commands.get('convert-documents')();
  assert.equal(submitted.token, 'snapshot');
  const converted = submitted.changes.find((item) => item.path === 'Note.tagdoc');
  assert.equal(JSON.parse(Buffer.from(converted.base64, 'base64')).type, 'tagline-document');
  assert.equal(submitted.changes.find((item) => item.path === 'Note.md').base64, null);
  assert.ok(submitted.changes.some((item) => item.path.endsWith('/markdown-to-json.json')));
});
