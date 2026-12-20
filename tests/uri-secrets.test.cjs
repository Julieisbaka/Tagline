const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  parseTaglineUri,
  uriArguments,
  noteUri,
  settingsUri,
  uiUri,
} = require('../electron/uri.cjs');
const { registerExtensions } = require('../electron/extensions.cjs');

test('tagline:// links open notes and app pages and reject unsafe targets', () => {
  assert.deepEqual(parseTaglineUri('tagline://note/Cases/Round%201.tagdoc#Plan%20A'), {
    action: 'open',
    path: 'Cases/Round 1.tagdoc',
    heading: 'Plan A',
  });
  assert.equal(
    noteUri('Cases/Round 1.tagdoc', 'Plan A'),
    'tagline://note/Cases/Round%201.tagdoc#Plan%20A'
  );
  assert.deepEqual(parseTaglineUri('tagline://settings'), {
    action: 'settings',
    section: '',
  });
  assert.deepEqual(parseTaglineUri('tagline://settings/extensions'), {
    action: 'settings',
    section: 'extensions',
  });
  assert.equal(settingsUri('extensions'), 'tagline://settings/extensions');
  assert.deepEqual(parseTaglineUri('tagline://ui/search'), { action: 'ui', page: 'search' });
  assert.equal(uiUri('search'), 'tagline://ui/search');
  for (const bad of [
    'tagline://note/a%2F..%2Fb.tagdoc',
    'tagline://note/.hidden/a.tagdoc',
    'tagline://note/C:/Windows/x.tagdoc',
    'tagline://note/a%5Cb.tagdoc',
    'tagline://note/',
    'tagline://settings/x',
    'tagline://settings/workspace/extra',
    'tagline://settings/%00',
    'tagline://ui/note',
    'tagline://ui/',
    'tagline://ui/search/extra',
    'tagline://ui/%ZZ',
    'https://note/a.tagdoc',
    'tagline://user@note/a.tagdoc',
    'tagline://ui/search:80',
    'not a url',
  ]) {
    assert.equal(parseTaglineUri(bad), null, bad);
  }
  assert.deepEqual(uriArguments(['app', '--x', 'TAGLINE://note/a.tagdoc', 'file.flow']), [
    'TAGLINE://note/a.tagdoc',
  ]);
});

test('platform: extension secrets are encrypted, permission-gated and per extension', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-secrets-'));
  try {
    const folder = path.join(root, 'extensions', 'vault-key');
    await fs.mkdir(folder, { recursive: true });
    const write = (permissions) =>
      fs.writeFile(
        path.join(folder, 'manifest.json'),
        JSON.stringify({
          manifestVersion: 1,
          id: 'vault-key',
          name: 'Vault key',
          version: '1.0.0',
          main: 'main.js',
          permissions,
        })
      );
    await fs.writeFile(path.join(folder, 'main.js'), 'void 0;');
    await write(['secrets']);
    let config = {};
    const handlers = {};
    const safeStorage = {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (text) => Buffer.from(`enc:${Buffer.from(text).toString('hex')}`),
      decryptStringAsync: async (buffer) => ({
        result: Buffer.from(buffer.toString().slice(4), 'hex').toString(),
      }),
    };
    registerExtensions({
      assertMainFrameSender: () => {},
      app: { getPath: () => root },
      shell: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      readConfig: () => config,
      writeConfig: (patch) => (config = { ...config, ...patch }),
      dialog: {},
      getWindow: () => null,
      safeStorage,
    });
    const call = (...args) => handlers['extensions:secret'](null, 'vault-key', ...args);
    await assert.rejects(call('get', 'token'), /no longer enabled/);

    const [item] = await handlers['extensions:list']();
    assert.ok(item.reviewToken);
    await handlers['extensions:setEnabled'](null, 'vault-key', true, item.reviewToken);

    assert.equal(await call('get', 'token'), null);
    await call('set', 'token', 'hunter2');
    assert.equal(await call('get', 'token'), 'hunter2');
    assert.equal(await call('has', 'token'), true);
    const stored = await fs.readFile(path.join(root, 'extension-secrets', 'vault-key.bin'));
    assert.ok(!stored.toString().includes('hunter2'));
    await assert.rejects(call('set', 'token', 42), /strings/);
    await assert.rejects(call('set', 'x'.repeat(201), 'v'), /Key must be/);
    await call('set', 'token', null);
    assert.equal(await call('has', 'token'), false);
    await assert.rejects(fs.access(path.join(root, 'extension-secrets', 'vault-key.bin')));

    await call('set', 'token', 'again');
    await handlers['extensions:clearSecrets'](null, 'vault-key');
    assert.equal(await call('get', 'token'), null);

    const [enabledItem] = await handlers['extensions:list']();
    await handlers['extensions:setPermissions'](null, 'vault-key', [], enabledItem.reviewToken);
    await assert.rejects(call('get', 'token'), /Secrets permission is required/);
    await handlers['extensions:setPermissions'](
      null,
      'vault-key',
      ['secrets'],
      enabledItem.reviewToken
    );

    await handlers['extensions:storage'](null, 'vault-key', 'set', 'token', 'private token');
    const storedStorage = await fs.readFile(path.join(root, 'extension-storage', 'vault-key.bin'));
    assert.ok(!storedStorage.toString().includes('private token'));
    assert.deepEqual(await handlers['extensions:storage'](null, 'vault-key', 'get'), {
      token: 'private token',
    });
    await write([]);
    await assert.rejects(call('get', 'token'), /no longer enabled|Secrets permission/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
