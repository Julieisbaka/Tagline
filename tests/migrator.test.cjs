const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { temporaryDirectory } = require('./helpers/temporary.cjs');
const { createStagedChanges } = require('../electron/extensions/stagedChanges.cjs');

const encode = (value) => Buffer.from(value).toString('base64');
const flow = (version) =>
  `{"version":${version},"sheets":[{"name":"Case","columns":["1AC"],"rows":[["Evidence"]]}]}`;

test('flow migration preserves source bytes apart from the top-level version', async () => {
  const { migrateFlows } = await import('../extensions/migrator/flows.js');
  const original =
    '\uFEFF{\r\n  "metadata": {"version":1,"large":9007199254740993},\r\n  "ver\\u0073ion": 1e0,\r\n  "sheets":[{"name":"Case","columns":["1AC"],"rows":[["v1: \\"version\\": 1"]]}]\r\n}\r\n';
  const changes = migrateFlows({
    files: [
      { path: 'Folder/Round.FLOW', base64: encode(original) },
      { path: 'Current.flow', base64: encode(flow(2)) },
      { path: 'Other.txt', base64: encode('not JSON') },
    ],
  });
  assert.equal(changes.length, 1);
  assert.equal(changes[0].path, 'Folder/Round.FLOW');
  assert.equal(
    Buffer.from(changes[0].base64, 'base64').toString(),
    original.replace('"ver\\u0073ion": 1e0', '"ver\\u0073ion": 2')
  );
  assert.throws(
    () =>
      migrateFlows({
        files: [
          { path: 'Good.flow', base64: encode(flow(1)) },
          { path: 'Bad.flow', base64: encode('{"version":1,"sheets":[]}') },
        ],
      }),
    /Cannot migrate Bad\.flow: Invalid flow structure/
  );
  assert.throws(
    () => migrateFlows({ files: [{ path: 'Bad.flow', base64: encode('{') }] }),
    /Cannot migrate Bad\.flow/
  );
  assert.throws(
    () =>
      migrateFlows({
        files: [{ path: 'Duplicate.flow', base64: encode(flow(1).replace('{', '{"version":1,')) }],
      }),
    /exactly one top-level version/
  );
});

test('Migrator confirms staged flow upgrades, preserves a backup, and handles cancellation', async (t) => {
  const root = await temporaryDirectory(t, 'tagline-flow-migration-');
  const vault = path.join(root, 'vault');
  await fs.mkdir(vault);
  await fs.writeFile(path.join(vault, 'Old.flow'), flow(1));
  await fs.writeFile(path.join(vault, 'Current.flow'), flow(2));
  let accept = false;
  const staged = createStagedChanges({
    getVaultRoot: () => vault,
    authorize: async () => ({ name: 'Migrator' }),
    confirm: async (options) => ({
      response: options.title === 'Staged vault changes' && !accept ? 1 : 0,
    }),
  });
  let handler;
  let html;
  let backup;
  let flushes = 0;
  const messages = [];
  global.tagline = {
    commands: { register: async (_id, callback) => callback() },
    dialogs: {
      onMessage: async (_id, callback) => {
        handler = callback;
      },
      setHtml: async (_id, value) => {
        html = value;
      },
      show: async () => {},
      postMessage: async (_id, message) => messages.push(message),
    },
    vault: {
      flush: async () => flushes++,
      stagedSnapshot: () => staged.snapshot('migrator'),
      applyStagedChanges: async (request) => {
        const result = await staged.apply('migrator', request);
        backup = result.backup;
        return result;
      },
    },
  };
  t.after(() => delete global.tagline);
  await import('../extensions/migrator/main.js');
  assert.match(html, /Upgrade flows to version 2/);

  await handler({ action: 'migrate-flows' });
  assert.match(messages.at(-1).message, /canceled/i);
  assert.equal(await fs.readFile(path.join(vault, 'Old.flow'), 'utf8'), flow(1));

  await fs.writeFile(path.join(vault, 'Bad.flow'), '{"version":1,"sheets":[]}');
  await handler({ action: 'migrate-flows' });
  assert.match(messages.at(-1).message, /Migration failed: Cannot migrate Bad\.flow/);
  assert.equal(await fs.readFile(path.join(vault, 'Old.flow'), 'utf8'), flow(1));
  await fs.unlink(path.join(vault, 'Bad.flow'));

  accept = true;
  await handler({ action: 'migrate-flows' });
  assert.equal(await fs.readFile(path.join(vault, 'Old.flow'), 'utf8'), flow(2));
  assert.equal(await fs.readFile(path.join(vault, 'Current.flow'), 'utf8'), flow(2));
  assert.equal(await fs.readFile(path.join(backup, 'Old.flow'), 'utf8'), flow(1));

  await handler({ action: 'migrate-flows' });
  assert.match(messages.at(-1).message, /No version 1 flows/);
  assert.equal(flushes, 4);
});
