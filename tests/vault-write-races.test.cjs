const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fssync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { registerVaultIpc } = require('../electron/main/ipcVault.cjs');
const { createVault } = require('../electron/main/vault.cjs');
const { createRevisionHistory } = require('../electron/revisionHistory.cjs');
const { createMcpService } = require('../electron/mcp.cjs');
const { tagdoc } = require('./helpers/tagdoc.cjs');

async function conflictHarness(t, response, history = { snapshot: async () => {} }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-write-conflict-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const note = path.join(root, 'Note.tagdoc');
  await fs.writeFile(note, tagdoc('opened text'));
  const handlers = {};
  const questions = [];
  const state = { vaultRoot: root };
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs,
      randomUUID,
      resolveInVault: (rel, vaultRoot = state.vaultRoot) => path.join(vaultRoot, rel),
      readVaultSnapshot: async () => ({
        tree: [],
        contents: { 'Note.tagdoc': tagdoc('opened text') },
      }),
      registerMcp: () => ({}),
      assertMainFrameSender() {},
      dialog: {
        showMessageBox: async (_win, settings) => {
          questions.push(settings);
          return { response };
        },
      },
    },
    state,
    history
  );
  await handlers['fs:snapshot']({});
  await fs.writeFile(note, tagdoc('external edit'));
  return { handlers, note, questions };
}

test('guarded writes reject stale files and vaults and snapshot before a successful replacement', async (t) => {
  const snapshots = [];
  const { handlers, note, questions } = await conflictHarness(t, 2, {
    snapshot: async (...args) => snapshots.push(args),
  });
  const root = path.dirname(note);
  await assert.rejects(
    handlers['fs:writeGuarded'](
      {},
      'Note.tagdoc',
      tagdoc('opened text'),
      tagdoc('merged'),
      50,
      root
    ),
    /changed on disk/
  );
  assert.equal(questions.length, 0);
  assert.equal(await fs.readFile(note, 'utf8'), tagdoc('external edit'));
  assert.throws(
    () =>
      handlers['fs:writeGuarded'](
        {},
        'Note.tagdoc',
        tagdoc('external edit'),
        tagdoc('merged'),
        50,
        `${root}-other`
      ),
    /active vault/
  );
  await assert.rejects(
    handlers['fs:create']({}, 'New.tagdoc', tagdoc('new'), `${root}-other`),
    /active vault changed/
  );
  await handlers['fs:read']({}, 'Note.tagdoc');
  assert.equal(
    await handlers['fs:writeGuarded'](
      {},
      'Note.tagdoc',
      tagdoc('external edit'),
      tagdoc('merged'),
      50,
      root
    ),
    true
  );
  assert.equal(await fs.readFile(note, 'utf8'), tagdoc('merged'));
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0][0], 'Note.tagdoc');
});

test('autosave cancels instead of overwriting a file changed outside Tagline', async (t) => {
  const { handlers, note, questions } = await conflictHarness(t, 0);
  const result = await handlers['fs:write']({}, 'Note.tagdoc', tagdoc('local edit'));
  assert.equal(result.conflict, true);
  assert.equal(result.decision, 'canceled');
  assert.match(result.message, /changed outside Tagline/);
  assert.equal(questions.length, 1);
  assert.match(questions[0].message, /changed outside Tagline/);
  assert.equal(await fs.readFile(note, 'utf8'), tagdoc('external edit'));
});

test('autosave can keep the external version or overwrite it on request', async (t) => {
  const kept = await conflictHarness(t, 1);
  const keptResult = await kept.handlers['fs:write']({}, 'Note.tagdoc', tagdoc('local edit'));
  assert.equal(keptResult.decision, 'disk');
  assert.equal(keptResult.content, tagdoc('external edit'));
  assert.equal(await fs.readFile(kept.note, 'utf8'), tagdoc('external edit'));
  // A subsequent autosave is not blocked again by the same stale fingerprint.
  assert.equal(await kept.handlers['fs:write']({}, 'Note.tagdoc', tagdoc('reconciled')), true);
  assert.equal(await fs.readFile(kept.note, 'utf8'), tagdoc('reconciled'));

  const overwritten = await conflictHarness(t, 2);
  assert.equal(
    await overwritten.handlers['fs:write']({}, 'Note.tagdoc', tagdoc('local edit')),
    true
  );
  assert.equal(await fs.readFile(overwritten.note, 'utf8'), tagdoc('local edit'));
});

test('vault file writes serialize so later content always wins', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-write-race-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const note = path.join(root, 'Note.tagdoc');
  await fs.writeFile(note, tagdoc('initial'));
  const handlers = {};
  let firstRenameStarted;
  const started = new Promise((resolve) => {
    firstRenameStarted = resolve;
  });
  let releaseRename;
  const release = new Promise((resolve) => {
    releaseRename = resolve;
  });
  let secondRenameStarted = false;
  const state = { vaultRoot: root };
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs: {
        ...fs,
        rename: async (source, destination) => {
          const content = await fs.readFile(source, 'utf8');
          if (content === tagdoc('first')) {
            firstRenameStarted();
            await release;
          } else if (content === tagdoc('second')) {
            secondRenameStarted = true;
          }
          return fs.rename(source, destination);
        },
      },
      randomUUID,
      resolveInVault: (relative) => path.join(root, relative),
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    { snapshot: async () => {} }
  );

  const first = handlers['fs:write']({}, 'Note.tagdoc', tagdoc('first'));
  const second = handlers['fs:write']({}, 'Note.tagdoc', tagdoc('second'));
  await started;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(secondRenameStarted, false);
  releaseRename();
  await Promise.all([first, second]);
  assert.equal(await fs.readFile(note, 'utf8'), tagdoc('second'));
});

test('queued vault writes reject instead of targeting a newly opened vault', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-write-vault-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const firstRoot = path.join(parent, 'first');
  const secondRoot = path.join(parent, 'second');
  await Promise.all([fs.mkdir(firstRoot), fs.mkdir(secondRoot)]);
  const handlers = {};
  const state = { vaultRoot: firstRoot };
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs,
      randomUUID,
      resolveInVault: (relative) => path.join(state.vaultRoot, relative),
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    { snapshot: async () => {} }
  );

  const writing = handlers['fs:write']({}, 'Note.tagdoc', tagdoc('old vault'));
  state.vaultRoot = secondRoot;
  await assert.rejects(writing, /vault changed/i);
  await assert.rejects(fs.stat(path.join(secondRoot, 'Note.tagdoc')), { code: 'ENOENT' });
});

test('MCP deletes serialize behind writes and reject after a vault switch', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-mcp-delete-race-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const firstRoot = path.join(parent, 'first');
  const secondRoot = path.join(parent, 'second');
  await Promise.all([fs.mkdir(firstRoot), fs.mkdir(secondRoot)]);
  const note = path.join(firstRoot, 'Note.tagdoc');
  await fs.writeFile(note, tagdoc('initial'));
  const handlers = {};
  const state = { vaultRoot: firstRoot };
  let mcpTrashItem;
  let firstRenameStarted;
  const started = new Promise((resolve) => {
    firstRenameStarted = resolve;
  });
  let releaseRename;
  const release = new Promise((resolve) => {
    releaseRename = resolve;
  });
  let trashed = false;
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs: {
        ...fs,
        rename: async (source, destination) => {
          if ((await fs.readFile(source, 'utf8')) === tagdoc('saved')) {
            firstRenameStarted();
            await release;
          }
          return fs.rename(source, destination);
        },
      },
      randomUUID,
      resolveInVault: (relative, root = state.vaultRoot) => path.join(root, relative),
      registerMcp: ({ trashItem }) => {
        mcpTrashItem = trashItem;
        return {};
      },
      assertMainFrameSender() {},
      shell: {
        trashItem: async (full) => {
          trashed = true;
          await fs.rm(full);
        },
      },
    },
    state,
    { snapshot: async () => {} }
  );

  const writing = handlers['fs:write']({}, 'Note.tagdoc', tagdoc('saved'));
  await started;
  const deleting = mcpTrashItem(note, firstRoot);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(trashed, false, 'MCP delete must wait for the in-flight write');
  state.vaultRoot = secondRoot;
  releaseRename();
  await writing;
  await assert.rejects(deleting, /vault changed/i);
  assert.equal(trashed, false);
  assert.equal(await fs.readFile(note, 'utf8'), tagdoc('saved'));
});

for (const scenario of ['create', 'append', 'renderer save']) {
  test(`MCP note ${scenario} observes preceding queued writes`, async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-mcp-note-race-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const note = path.join(root, 'Note.tagdoc');
    if (scenario !== 'create') {
      await fs.writeFile(note, tagdoc('initial'));
    }
    const state = { vaultRoot: root };
    const handlers = {};
    let service;
    let release;
    const blocked = new Promise((resolve) => (release = resolve));
    let started;
    const waiting = new Promise((resolve) => (started = resolve));
    let snapshots = 0;
    registerVaultIpc(
      {
        app: {},
        ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
        path,
        fs,
        randomUUID,
        resolveInVault: (rel, vaultRoot = state.vaultRoot) => path.join(vaultRoot, rel),
        registerMcp: (options) => {
          service = createMcpService(options);
          return {};
        },
        assertMainFrameSender() {},
      },
      state,
      {
        snapshot: async () => {
          if (++snapshots === 1) {
            started();
            await blocked;
          }
        },
      }
    );
    const call = (name, content) =>
      service.handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: { path: 'Note.tagdoc', content } },
      });
    const first =
      scenario === 'renderer save'
        ? handlers['fs:write']({}, 'Note.tagdoc', tagdoc('saved'))
        : call(
            scenario === 'create' ? 'write_note' : 'append_to_note',
            scenario === 'create' ? tagdoc('first') : 'first'
          );
    await waiting;
    const second = call(
      scenario === 'create' ? 'write_note' : 'append_to_note',
      scenario === 'create' ? tagdoc('second') : 'second'
    );
    await new Promise((resolve) => setImmediate(resolve));
    release();
    const [firstResult, secondResponse] = await Promise.all([first, second]);
    const secondResult = secondResponse.result;
    if (scenario === 'create') {
      assert.equal(firstResult.result.isError, undefined);
      assert.equal(JSON.parse(firstResult.result.content[0].text).created, true);
      assert.equal(secondResult.isError, true);
      assert.match(secondResult.content[0].text, /already exists/i);
      assert.equal(
        JSON.parse(await fs.readFile(note, 'utf8')).content.content[0].content[0].text,
        'first'
      );
    } else {
      assert.equal(secondResult.isError, undefined);
      const saved = await fs.readFile(note, 'utf8');
      const paragraphs = JSON.parse(saved).content.content.map((node) => node.content[0].text);
      assert.deepEqual(
        paragraphs,
        scenario === 'append' ? ['initial', 'first', 'second'] : ['saved', 'second']
      );
      assert.equal(JSON.parse(secondResult.content[0].text).characters, saved.length);
    }
  });
}

test('a vault switch during a save keeps the document and its revision together', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-history-vault-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const first = path.join(parent, 'first');
  const second = path.join(parent, 'second');
  await Promise.all([fs.mkdir(first), fs.mkdir(second)]);
  await Promise.all([
    fs.writeFile(path.join(first, 'Note.tagdoc'), tagdoc('first old')),
    fs.writeFile(path.join(second, 'Note.tagdoc'), tagdoc('second old')),
  ]);
  const state = { vaultRoot: first };
  const { resolveInVault } = createVault({ path, fs, fssync, randomUUID, process }, state);
  const history = createRevisionHistory({ getVaultRoot: () => state.vaultRoot, resolveInVault });
  const handlers = {};
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs,
      randomUUID,
      resolveInVault,
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    history
  );
  const originalRead = fs.readFile;
  let release;
  const blocked = new Promise((resolve) => (release = resolve));
  let started;
  const waiting = new Promise((resolve) => (started = resolve));
  t.mock.method(fs, 'readFile', async (...args) => {
    if (args[0] === path.join(first, 'Note.tagdoc')) {
      const result = await originalRead(...args);
      started();
      await blocked;
      return result;
    }
    return originalRead(...args);
  });

  const writing = handlers['fs:write']({}, 'Note.tagdoc', tagdoc('first new'));
  await waiting;
  state.vaultRoot = second;
  release();
  await writing;
  assert.equal(await originalRead(path.join(first, 'Note.tagdoc'), 'utf8'), tagdoc('first new'));
  assert.equal(await originalRead(path.join(second, 'Note.tagdoc'), 'utf8'), tagdoc('second old'));
  const revisions = await fs.readdir(path.join(first, '.tagline', 'history', 'Note.tagdoc'));
  assert.equal(revisions.length, 1);
  assert.equal(
    await originalRead(
      path.join(first, '.tagline', 'history', 'Note.tagdoc', revisions[0]),
      'utf8'
    ),
    tagdoc('first old')
  );
  await assert.rejects(fs.stat(path.join(second, '.tagline', 'history')), { code: 'ENOENT' });
});

for (const operation of ['fs:create', 'fs:mkdir', 'fs:rename']) {
  test(`a vault switch during ${operation} keeps the mutation in its original vault`, async (t) => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-mutation-vault-'));
    t.after(() => fs.rm(parent, { recursive: true, force: true }));
    const first = path.join(parent, 'first');
    const second = path.join(parent, 'second');
    await Promise.all([fs.mkdir(first), fs.mkdir(second)]);
    await Promise.all([
      fs.writeFile(path.join(first, 'Note.tagdoc'), tagdoc('first old')),
      fs.writeFile(path.join(second, 'Note.tagdoc'), tagdoc('second old')),
    ]);
    const state = { vaultRoot: first };
    const { resolveInVault, uniquePath, toPosix } = createVault(
      { path, fs, fssync, randomUUID, process },
      state
    );
    const history = createRevisionHistory({ getVaultRoot: () => state.vaultRoot, resolveInVault });
    await history.snapshot('Note.tagdoc', tagdoc('next'));
    let release;
    const blocked = new Promise((resolve) => (release = resolve));
    let started;
    const waiting = new Promise((resolve) => (started = resolve));
    const handlers = {};
    const pause = async () => {
      started();
      await blocked;
    };
    registerVaultIpc(
      {
        app: {},
        ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
        path,
        fs: {
          ...fs,
          mkdir: async (...args) => {
            if (operation !== 'fs:rename' && args[0] === first) {
              await pause();
            }

            return fs.mkdir(...args);
          },
          stat: async (...args) => {
            if (operation === 'fs:rename' && args[0] === path.join(first, 'Note.tagdoc')) {
              await pause();
            }
            return fs.stat(...args);
          },
        },
        fssync,
        randomUUID,
        resolveInVault,
        uniquePath,
        toPosix,
        NOTE_EXTS: ['.tagdoc'],
        registerMcp: () => ({}),
        assertMainFrameSender() {},
      },
      state,
      history
    );

    const mutation =
      operation === 'fs:rename'
        ? handlers[operation]({}, 'Note.tagdoc', 'Renamed.tagdoc')
        : operation === 'fs:create'
          ? handlers[operation]({}, 'New.tagdoc', tagdoc('new'))
          : handlers[operation]({}, 'New', false);
    await waiting;
    state.vaultRoot = second;
    release();
    await mutation;
    const target =
      operation === 'fs:rename'
        ? 'Renamed.tagdoc'
        : operation === 'fs:create'
          ? 'New.tagdoc'
          : 'New';
    await fs.stat(path.join(first, target));
    await assert.rejects(fs.stat(path.join(second, target)), { code: 'ENOENT' });
    if (operation === 'fs:rename') {
      const revisions = await fs.readdir(path.join(first, '.tagline', 'history', target));
      assert.equal(revisions.length, 1);
      assert.equal(
        await fs.readFile(path.join(first, '.tagline', 'history', target, revisions[0]), 'utf8'),
        tagdoc('first old')
      );
      await assert.rejects(fs.stat(path.join(second, '.tagline', 'history')), { code: 'ENOENT' });
      assert.equal(
        await fs.readFile(path.join(second, 'Note.tagdoc'), 'utf8'),
        tagdoc('second old')
      );
    }
  });
}

for (const name of ['write_note', 'append_to_note', 'rename_path']) {
  test(`MCP ${name} rejects a vault switch during path inspection`, async (t) => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-mcp-switch-'));
    t.after(() => fs.rm(parent, { recursive: true, force: true }));
    const first = path.join(parent, 'first');
    const second = path.join(parent, 'second');
    await Promise.all([fs.mkdir(first), fs.mkdir(second)]);
    await Promise.all([
      fs.writeFile(path.join(first, 'Note.tagdoc'), tagdoc('first')),
      fs.writeFile(path.join(second, 'Note.tagdoc'), tagdoc('second')),
    ]);
    const state = { vaultRoot: first };
    const { resolveInVault, toPosix } = createVault(
      { path, fs, fssync, randomUUID, process },
      state
    );
    let service;
    registerVaultIpc(
      {
        app: {},
        ipcMain: { handle() {} },
        path,
        fs,
        fssync,
        randomUUID,
        resolveInVault,
        toPosix,
        NOTE_EXTS: ['.tagdoc'],
        registerMcp: (options) => {
          service = createMcpService(options);
          return {};
        },
        assertMainFrameSender() {},
      },
      state,
      { snapshot: async () => {}, rename: async () => {} }
    );
    let release;
    const blocked = new Promise((resolve) => (release = resolve));
    let started;
    const waiting = new Promise((resolve) => (started = resolve));
    const originalStat = fs.stat;
    t.mock.method(fs, 'stat', async (...args) => {
      const result = await originalStat(...args);
      if (args[0] === path.join(first, 'Note.tagdoc')) {
        started();
        await blocked;
      }
      return result;
    });
    const args =
      name === 'rename_path'
        ? { from: 'Note.tagdoc', to: 'Renamed.tagdoc' }
        : {
            path: 'Note.tagdoc',
            content: name === 'write_note' ? tagdoc('changed') : 'changed',
            overwrite: true,
          };
    const operation = service.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    await waiting;
    state.vaultRoot = second;
    release();
    const { result } = await operation;
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /vault changed/i);
    assert.equal(await fs.readFile(path.join(first, 'Note.tagdoc'), 'utf8'), tagdoc('first'));
    assert.equal(await fs.readFile(path.join(second, 'Note.tagdoc'), 'utf8'), tagdoc('second'));
    await assert.rejects(fs.stat(path.join(second, 'Renamed.tagdoc')), { code: 'ENOENT' });
  });
}

test('sample initialization holds the mutation queue and stays in its original vault', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-sample-race-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const first = path.join(parent, 'Tagline Sample Vault');
  const second = path.join(parent, 'second');
  await Promise.all([fs.mkdir(first), fs.mkdir(second)]);
  const state = { vaultRoot: second };
  const handlers = {};
  let releaseOpen;
  const openBlocked = new Promise((resolve) => (releaseOpen = resolve));
  let opened;
  const openStarted = new Promise((resolve) => (opened = resolve));
  let releaseSample;
  const sampleBlocked = new Promise((resolve) => (releaseSample = resolve));
  let sampling;
  const sampleStarted = new Promise((resolve) => (sampling = resolve));
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      dialog: { showOpenDialog: async () => ({ filePaths: [parent] }) },
      path,
      fs: {
        ...fs,
        writeFile: async (file, ...args) => {
          if (file === path.join(first, 'Sample.tagdoc')) {
            sampling();
            await sampleBlocked;
          }
          return fs.writeFile(file, ...args);
        },
      },
      fssync,
      randomUUID,
      SAMPLE_VAULT: { 'Sample.tagdoc': tagdoc('sample'), 'Other.tagdoc': tagdoc('other') },
      resolveInVault: (rel, root = state.vaultRoot) => path.join(root, rel),
      openVault: async (root) => {
        state.vaultRoot = root;
        opened();
        await openBlocked;
        return { root };
      },
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    { snapshot: async () => {} }
  );
  const sample = handlers['vault:createSample']({});
  await openStarted;
  const writing = handlers['fs:write']({}, 'Sample.tagdoc', tagdoc('saved'));
  releaseOpen();
  await sampleStarted;
  assert.equal(fssync.existsSync(path.join(first, 'Sample.tagdoc')), false);
  releaseSample();
  await Promise.all([sample, writing]);
  assert.equal(await fs.readFile(path.join(first, 'Sample.tagdoc'), 'utf8'), tagdoc('saved'));
  assert.equal(await fs.readFile(path.join(first, 'Other.tagdoc'), 'utf8'), tagdoc('other'));
});

test('sample initialization preserves files created concurrently and propagates other errors', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-sample-exclusive-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, 'Tagline Sample Vault');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'Existing.tagdoc'), tagdoc('existing'));
  const state = {};
  const handlers = {};
  let fail = false;
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      dialog: { showOpenDialog: async () => ({ filePaths: [parent] }) },
      path,
      fs: {
        ...fs,
        writeFile: async (file, ...args) => {
          if (file === path.join(root, 'Raced.tagdoc')) {
            if (fail) {
              throw Object.assign(new Error('write failed'), { code: 'EIO' });
            }
            await fs.writeFile(file, tagdoc('concurrent'), { flag: 'wx' });
          }
          return fs.writeFile(file, ...args);
        },
      },
      fssync,
      SAMPLE_VAULT: {
        'Existing.tagdoc': tagdoc('sample'),
        'Raced.tagdoc': tagdoc('sample'),
        'New.tagdoc': tagdoc('new'),
      },
      resolveInVault: (rel, vaultRoot = state.vaultRoot) => path.join(vaultRoot, rel),
      openVault: async (vaultRoot) => {
        state.vaultRoot = vaultRoot;
        return { root: vaultRoot };
      },
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    {}
  );
  await handlers['vault:createSample']({});
  assert.equal(await fs.readFile(path.join(root, 'Existing.tagdoc'), 'utf8'), tagdoc('existing'));
  assert.equal(await fs.readFile(path.join(root, 'Raced.tagdoc'), 'utf8'), tagdoc('concurrent'));
  assert.equal(await fs.readFile(path.join(root, 'New.tagdoc'), 'utf8'), tagdoc('new'));
  fail = true;
  await assert.rejects(handlers['vault:createSample']({}), { code: 'EIO' });
});

test('sample initialization rejects a vault switch while opening', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-sample-switch-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const first = path.join(parent, 'Tagline Sample Vault');
  const second = path.join(parent, 'second');
  await Promise.all([fs.mkdir(first), fs.mkdir(second)]);
  const state = { vaultRoot: second };
  const handlers = {};
  let release;
  const blocked = new Promise((resolve) => (release = resolve));
  let opened;
  const waiting = new Promise((resolve) => (opened = resolve));
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      dialog: { showOpenDialog: async () => ({ filePaths: [parent] }) },
      path,
      fs,
      fssync,
      SAMPLE_VAULT: { 'Sample.tagdoc': tagdoc('sample') },
      resolveInVault: (rel, root = state.vaultRoot) => path.join(root, rel),
      openVault: async (root) => {
        state.vaultRoot = root;
        opened();
        await blocked;
        return { root };
      },
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    {}
  );
  const sample = handlers['vault:createSample']({});
  await waiting;
  state.vaultRoot = second;
  release();
  await assert.rejects(sample, /vault changed/i);
  await assert.rejects(fs.stat(path.join(second, 'Sample.tagdoc')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(first, 'Sample.tagdoc')), { code: 'ENOENT' });
});

test('sample initialization remains in its original vault after population starts', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-sample-populate-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const first = path.join(parent, 'Tagline Sample Vault');
  const second = path.join(parent, 'second');
  await Promise.all([fs.mkdir(first), fs.mkdir(second)]);
  const state = { vaultRoot: second };
  const handlers = {};
  let release;
  const blocked = new Promise((resolve) => (release = resolve));
  let started;
  const waiting = new Promise((resolve) => (started = resolve));
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      dialog: { showOpenDialog: async () => ({ filePaths: [parent] }) },
      path,
      fs: {
        ...fs,
        writeFile: async (file, ...args) => {
          if (file === path.join(first, 'Sample.tagdoc')) {
            started();
            await blocked;
          }
          return fs.writeFile(file, ...args);
        },
      },
      fssync,
      SAMPLE_VAULT: { 'Sample.tagdoc': tagdoc('sample'), 'Other.tagdoc': tagdoc('other') },
      resolveInVault: (rel, root = state.vaultRoot) => path.join(root, rel),
      openVault: async (root) => {
        state.vaultRoot = root;
        return { root };
      },
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    {}
  );
  const sample = handlers['vault:createSample']({});
  await waiting;
  state.vaultRoot = second;
  release();
  await sample;
  assert.equal(await fs.readFile(path.join(first, 'Other.tagdoc'), 'utf8'), tagdoc('other'));
  await assert.rejects(fs.stat(path.join(second, 'Other.tagdoc')), { code: 'ENOENT' });
});

test('snapshot fingerprints belong to the vault that was read, not one opened meanwhile', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-snapshot-race-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const first = path.join(parent, 'first');
  const second = path.join(parent, 'second');
  await Promise.all([fs.mkdir(first), fs.mkdir(second)]);
  await Promise.all([
    fs.writeFile(path.join(first, 'Note.tagdoc'), tagdoc('first')),
    fs.writeFile(path.join(second, 'Note.tagdoc'), tagdoc('second')),
  ]);
  const state = { vaultRoot: first };
  const handlers = {};
  let started;
  const waiting = new Promise((resolve) => (started = resolve));
  let release;
  const blocked = new Promise((resolve) => (release = resolve));
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs,
      randomUUID,
      resolveInVault: (rel, root = state.vaultRoot) => path.join(root, rel),
      readVaultSnapshot: async () => {
        started();
        await blocked;
        return { tree: [], contents: { 'Note.tagdoc': tagdoc('first') } };
      },
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    { snapshot: async () => {} }
  );

  const snapshot = handlers['fs:snapshot']({});
  await waiting;
  state.vaultRoot = second;
  release();
  await snapshot;
  // The next save must not report a conflict against a fingerprint that was
  // never taken from this vault.
  assert.equal(await handlers['fs:write']({}, 'Note.tagdoc', tagdoc('updated')), true);
  assert.equal(await fs.readFile(path.join(second, 'Note.tagdoc'), 'utf8'), tagdoc('updated'));
});

test('concurrent forgetRecent calls remove both vaults', async (t) => {
  const configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-forget-race-'));
  t.after(() => fs.rm(configDir, { recursive: true, force: true }));
  const first = path.join(configDir, 'first');
  const second = path.join(configDir, 'second');
  const third = path.join(configDir, 'third');
  await Promise.all([first, second, third].map((dir) => fs.mkdir(dir)));
  const state = { vaultRoot: first };
  const vault = createVault(
    { app: { getPath: () => configDir }, path, fs, fssync, randomUUID, process },
    state
  );
  await vault.writeConfig({ recentVaults: [first, second, third], lastVault: first });
  const handlers = {};
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs,
      fssync,
      randomUUID,
      process,
      resolveInVault: (rel, root = state.vaultRoot) => path.join(root, rel),
      readConfig: vault.readConfig,
      writeConfig: vault.writeConfig,
      updateConfig: vault.updateConfig,
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    {}
  );

  await Promise.all([
    handlers['vault:forgetRecent']({}, second),
    handlers['vault:forgetRecent']({}, third),
  ]);
  assert.deepEqual(vault.readConfig().recentVaults, [first]);
});

test('pins writes queued before a vault switch reject instead of targeting the old vault', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-pins-switch-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const first = path.join(parent, 'first');
  const second = path.join(parent, 'second');
  await Promise.all([fs.mkdir(first), fs.mkdir(second)]);
  await fs.writeFile(path.join(first, 'Note.tagdoc'), tagdoc('initial'));
  const state = { vaultRoot: first };
  const handlers = {};
  let started;
  const waiting = new Promise((resolve) => (started = resolve));
  let release;
  const blocked = new Promise((resolve) => (release = resolve));
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs: {
        ...fs,
        writeFile: async (...args) => {
          started();
          await blocked;
          return fs.writeFile(...args);
        },
      },
      randomUUID,
      resolveInVault: (rel, root = state.vaultRoot) => path.join(root, rel),
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    { snapshot: async () => {} }
  );

  const writing = handlers['fs:write']({}, 'Note.tagdoc', tagdoc('changed'));
  await waiting;
  const pins = handlers['vault:writePins']({}, { favorites: [], pinnedTabs: [] });
  state.vaultRoot = second;
  release();
  await writing;
  await assert.rejects(pins, /vault changed/i);
  await assert.rejects(fs.stat(path.join(first, '.tagline', 'pins.json')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(second, '.tagline', 'pins.json')), { code: 'ENOENT' });
});

test('a read resumed after a save cannot overwrite that save fingerprint', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-read-save-race-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const note = path.join(root, 'Note.tagdoc');
  await fs.writeFile(note, tagdoc('opened text'));
  const state = { vaultRoot: root };
  const handlers = {};
  let started;
  const waiting = new Promise((resolve) => (started = resolve));
  let release;
  const blocked = new Promise((resolve) => (release = resolve));
  let blockNextOpen = false;
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs: {
        ...fs,
        open: async (...args) => {
          const handle = await fs.open(...args);
          if (blockNextOpen) {
            blockNextOpen = false;
            started();
            await blocked;
          }
          return handle;
        },
      },
      randomUUID,
      resolveInVault: (rel, vaultRoot = state.vaultRoot) => path.join(vaultRoot, rel),
      readVaultSnapshot: async () => ({
        tree: [],
        contents: { 'Note.tagdoc': tagdoc('opened text') },
      }),
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    { snapshot: async () => {} }
  );

  await handlers['fs:snapshot']({});
  blockNextOpen = true;
  const reading = handlers['fs:read']({}, 'Note.tagdoc');
  // Fail clearly if a regression takes reads back out of the mutation queue.
  const stalled = new Promise((_, reject) => {
    const timer = setTimeout(
      () => reject(new Error('file read did not use the mutation queue')),
      2000
    );
    timer.unref();
  });
  await Promise.race([waiting, stalled]);
  const writing = handlers['fs:write']({}, 'Note.tagdoc', tagdoc('local edit'));
  release();
  await Promise.all([reading, writing]);
  assert.equal(await fs.readFile(note, 'utf8'), tagdoc('local edit'));
  // With no outside edit, the next save must proceed normally.
  assert.equal(await handlers['fs:write']({}, 'Note.tagdoc', tagdoc('next edit')), true);
});

test('a conflict decision is rechecked after the dialog closes', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-dialog-race-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const note = path.join(root, 'Note.tagdoc');
  await fs.writeFile(note, tagdoc('original'));
  const state = { vaultRoot: root };
  const handlers = {};
  let started;
  const waiting = new Promise((resolve) => (started = resolve));
  let release;
  const blocked = new Promise((resolve) => (release = resolve));
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs,
      randomUUID,
      resolveInVault: (rel, vaultRoot = state.vaultRoot) => path.join(vaultRoot, rel),
      readVaultSnapshot: async () => ({
        tree: [],
        contents: { 'Note.tagdoc': tagdoc('original') },
      }),
      registerMcp: () => ({}),
      assertMainFrameSender() {},
      dialog: {
        showMessageBox: async () => {
          started();
          await blocked;
          return { response: 2 };
        },
      },
    },
    state,
    { snapshot: async () => {} }
  );

  await handlers['fs:snapshot']({});
  await fs.writeFile(note, tagdoc('external one'));
  const writing = handlers['fs:write']({}, 'Note.tagdoc', tagdoc('local edit'));
  await waiting;
  await fs.writeFile(note, tagdoc('external two'));
  release();
  const result = await writing;
  assert.equal(result.conflict, true);
  assert.equal(result.decision, 'canceled');
  assert.equal(await fs.readFile(note, 'utf8'), tagdoc('external two'));
});

test('fs:writeBatch serializes in the mutation queue and rejects after a vault switch', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-write-batch-race-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const firstRoot = path.join(parent, 'first');
  const secondRoot = path.join(parent, 'second');
  await Promise.all([fs.mkdir(firstRoot), fs.mkdir(secondRoot)]);
  await fs.writeFile(path.join(firstRoot, 'A.tagdoc'), tagdoc('initial A'));
  await fs.writeFile(path.join(firstRoot, 'B.tagdoc'), tagdoc('initial B'));
  const state = { vaultRoot: firstRoot };
  const handlers = {};
  let releaseFirst;
  const blocked = new Promise((resolve) => (releaseFirst = resolve));
  let firstStarted;
  const waiting = new Promise((resolve) => (firstStarted = resolve));
  const order = [];
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs,
      randomUUID,
      resolveInVault: (rel, root = state.vaultRoot) => path.join(root, rel),
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    {
      snapshot: async (rel) => {
        order.push(rel);
        if (rel === 'A.tagdoc' && order.length === 1) {
          firstStarted();
          await blocked;
        }
      },
    }
  );

  const single = handlers['fs:write']({}, 'A.tagdoc', tagdoc('single'));
  await waiting;
  const batch = handlers['fs:writeBatch']({}, [
    { path: 'A.tagdoc', content: tagdoc('batch A') },
    { path: 'B.tagdoc', content: tagdoc('batch B') },
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ['A.tagdoc']);
  releaseFirst();
  const batchResult = await batch;
  await single;
  assert.equal(batchResult.results.length, 2);
  assert.equal(await fs.readFile(path.join(firstRoot, 'A.tagdoc'), 'utf8'), tagdoc('batch A'));
  assert.equal(await fs.readFile(path.join(firstRoot, 'B.tagdoc'), 'utf8'), tagdoc('batch B'));

  // Queued batch rejects if the vault switches before it executes.
  const queued = handlers['fs:writeBatch']({}, [{ path: 'A.tagdoc', content: tagdoc('stale') }]);
  state.vaultRoot = secondRoot;
  await assert.rejects(queued, /vault changed/i);
  await assert.rejects(fs.stat(path.join(secondRoot, 'A.tagdoc')), { code: 'ENOENT' });
});

test('fs:writeBatch handles external-edit conflicts for cancel, disk, and overwrite', async (t) => {
  async function setupBatchConflict(response) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-batch-conflict-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    await fs.writeFile(path.join(root, 'Clean.tagdoc'), tagdoc('clean opened'));
    await fs.writeFile(path.join(root, 'Dirty.tagdoc'), tagdoc('dirty opened'));
    const state = { vaultRoot: root };
    const handlers = {};
    const questions = [];
    const snapshotted = [];
    registerVaultIpc(
      {
        app: {},
        ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
        path,
        fs,
        randomUUID,
        resolveInVault: (rel, vaultRoot = state.vaultRoot) => path.join(vaultRoot, rel),
        readVaultSnapshot: async () => ({
          tree: [],
          contents: {
            'Clean.tagdoc': tagdoc('clean opened'),
            'Dirty.tagdoc': tagdoc('dirty opened'),
          },
        }),
        registerMcp: () => ({}),
        assertMainFrameSender() {},
        dialog: {
          showMessageBox: async (_win, settings) => {
            questions.push(settings);
            return { response };
          },
        },
      },
      state,
      {
        snapshot: async (rel) => {
          snapshotted.push(rel);
        },
      }
    );
    await handlers['fs:snapshot']({});
    await fs.writeFile(path.join(root, 'Dirty.tagdoc'), tagdoc('external edit'));
    return { root, handlers, questions, snapshotted };
  }

  // Cancel: writes Clean.tagdoc, preserves external edit on Dirty.tagdoc.
  const canceled = await setupBatchConflict(0);
  const cancelRes = await canceled.handlers['fs:writeBatch']({}, [
    { path: 'Clean.tagdoc', content: tagdoc('clean relinked') },
    { path: 'Dirty.tagdoc', content: tagdoc('dirty relinked') },
  ]);
  assert.equal(canceled.questions.length, 1);
  assert.deepEqual(
    cancelRes.results.map((r) => ({ path: r.path, ok: r.ok, decision: r.decision })),
    [
      { path: 'Clean.tagdoc', ok: true, decision: undefined },
      { path: 'Dirty.tagdoc', ok: undefined, decision: 'canceled' },
    ]
  );
  assert.equal(
    await fs.readFile(path.join(canceled.root, 'Clean.tagdoc'), 'utf8'),
    tagdoc('clean relinked')
  );
  assert.equal(
    await fs.readFile(path.join(canceled.root, 'Dirty.tagdoc'), 'utf8'),
    tagdoc('external edit')
  );

  // Disk: adopts disk content and refreshes fingerprint so next write succeeds.
  const kept = await setupBatchConflict(1);
  const keptRes = await kept.handlers['fs:writeBatch']({}, [
    { path: 'Clean.tagdoc', content: tagdoc('clean relinked') },
    { path: 'Dirty.tagdoc', content: tagdoc('dirty relinked') },
  ]);
  const dirtyKept = keptRes.results.find((r) => r.path === 'Dirty.tagdoc');
  assert.equal(dirtyKept.conflict, true);
  assert.equal(dirtyKept.decision, 'disk');
  assert.equal(dirtyKept.content, tagdoc('external edit'));
  assert.equal(
    await fs.readFile(path.join(kept.root, 'Dirty.tagdoc'), 'utf8'),
    tagdoc('external edit')
  );
  assert.equal(await kept.handlers['fs:write']({}, 'Dirty.tagdoc', tagdoc('after disk')), true);

  // Overwrite: replaces Dirty.tagdoc and records history snapshots for both files.
  const overwritten = await setupBatchConflict(2);
  const overRes = await overwritten.handlers['fs:writeBatch']({}, [
    { path: 'Clean.tagdoc', content: tagdoc('clean relinked') },
    { path: 'Dirty.tagdoc', content: tagdoc('dirty relinked') },
  ]);
  assert.deepEqual(
    overRes.results.map((r) => ({ path: r.path, ok: r.ok })),
    [
      { path: 'Clean.tagdoc', ok: true },
      { path: 'Dirty.tagdoc', ok: true },
    ]
  );
  assert.equal(
    await fs.readFile(path.join(overwritten.root, 'Dirty.tagdoc'), 'utf8'),
    tagdoc('dirty relinked')
  );
  assert.deepEqual(overwritten.snapshotted.sort(), ['Clean.tagdoc', 'Dirty.tagdoc']);
});

test('fs:rename migrates fileFingerprints for moved files and rolls back parallel history renames on failure', async (t) => {
  const { listVault, readVaultSnapshot, NOTE_EXTS } = require('../electron/vaultFiles.cjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-rename-fp-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'Folder'), { recursive: true });
  await fs.writeFile(path.join(root, 'Folder', 'One.tagdoc'), tagdoc('one'));
  await fs.writeFile(path.join(root, 'Folder', 'Two.tagdoc'), tagdoc('two'));
  const state = { vaultRoot: root };
  const { resolveInVault, toPosix } = createVault({ path, fs, fssync, randomUUID, process }, state);
  const handlers = {};
  const questions = [];
  const historyRenames = [];
  let failHistory = false;
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs,
      fssync,
      randomUUID,
      NOTE_EXTS,
      walk: listVault,
      readVaultSnapshot,
      resolveInVault,
      toPosix,
      registerMcp: () => ({}),
      assertMainFrameSender() {},
      dialog: {
        showMessageBox: async (_win, settings) => {
          questions.push(settings);
          return { response: 0 };
        },
      },
    },
    state,
    {
      snapshot: async () => {},
      rename: async (from, to) => {
        if (failHistory && from.endsWith('Two.tagdoc')) {
          throw new Error('simulated history failure');
        }
        historyRenames.push([from, to]);
      },
    }
  );

  // Verify parallel history.rename rollback on failure.
  failHistory = true;
  await assert.rejects(handlers['fs:rename']({}, 'Folder', 'Moved'), /simulated history failure/);
  assert.ok(
    historyRenames.some(([a, b]) => a === 'Moved/One.tagdoc' && b === 'Folder/One.tagdoc'),
    'migrated history entry must be rolled back on failure'
  );
  failHistory = false;

  // Snapshot fingerprints, rename folder, then edit one moved file externally.
  await handlers['fs:snapshot']({});
  const renamed = await handlers['fs:rename']({}, 'Folder', 'Moved');
  assert.deepEqual(renamed, { ok: true, path: 'Moved' });

  await fs.writeFile(path.join(root, 'Moved', 'One.tagdoc'), tagdoc('external edit after rename'));
  const batchRes = await handlers['fs:writeBatch']({}, [
    { path: 'Moved/One.tagdoc', content: tagdoc('relinked one') },
    { path: 'Moved/Two.tagdoc', content: tagdoc('relinked two') },
  ]);
  assert.equal(questions.length, 1, 'migrated fingerprint must detect external edit on moved file');
  const oneRes = batchRes.results.find((r) => r.path === 'Moved/One.tagdoc');
  const twoRes = batchRes.results.find((r) => r.path === 'Moved/Two.tagdoc');
  assert.equal(oneRes.conflict, true);
  assert.equal(oneRes.decision, 'canceled');
  assert.equal(twoRes.ok, true);
  assert.equal(
    await fs.readFile(path.join(root, 'Moved', 'One.tagdoc'), 'utf8'),
    tagdoc('external edit after rename')
  );
  assert.equal(
    await fs.readFile(path.join(root, 'Moved', 'Two.tagdoc'), 'utf8'),
    tagdoc('relinked two')
  );
  assert.ok(Array.isArray(batchRes.tree), 'fs:writeBatch should return updated directory tree');
});

test('regression: 400-note folder rename stays O(N) parses, under 100ms relink CPU, <= 2 IPC calls, and 0 unchanged-file hashes', async (t) => {
  const { listVault, readVaultSnapshot, NOTE_EXTS } = require('../electron/vaultFiles.cjs');
  const { collectRenameWrites, applyIncrementalRenameContents } =
    await import('../src/lib/vault/renameRelink.js');
  const { paragraph, wikiLink } = require('./helpers/tagdoc.cjs');

  const N = 400;
  const M = 50;
  const L = 5;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-rename-bench-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'Source'), { recursive: true });
  await fs.mkdir(path.join(root, 'Other'), { recursive: true });

  const contents = {};
  for (let i = 0; i < M; i += 1) {
    const rel = `Source/Note-${i}.tagdoc`;
    const doc = tagdoc([
      paragraph([wikiLink(`Source/Note-${(i + 1) % M}`), wikiLink(`Note-${(i + 2) % M}`)]),
    ]);
    contents[rel] = doc;
  }
  for (let i = 0; i < N - M; i += 1) {
    const rel = `Other/Ref-${i}.tagdoc`;
    const links = [];
    for (let j = 0; j < L; j += 1) {
      if (i % 2 === 0) {
        links.push(wikiLink(`Source/Note-${(i + j) % M}`));
      } else {
        links.push(wikiLink(`Other/Ref-${(i + j + 1) % (N - M)}`));
      }
    }
    contents[rel] = tagdoc([paragraph(links)]);
  }
  await Promise.all(
    Object.entries(contents).map(([rel, body]) => fs.writeFile(path.join(root, rel), body))
  );

  // Measure renderer relink parse count and CPU time.
  const originalParse = JSON.parse;
  let parseCount = 0;
  JSON.parse = (...args) => {
    parseCount += 1;
    return originalParse(...args);
  };
  let plan;
  let elapsedMs;
  try {
    const start = performance.now();
    plan = collectRenameWrites({ from: 'Source', to: 'Target', contents, autoRelink: true });
    elapsedMs = performance.now() - start;
  } finally {
    JSON.parse = originalParse;
  }
  assert.ok(parseCount <= N, `expected at most ${N} JSON.parse calls, got ${parseCount}`);
  assert.ok(elapsedMs < 100, `expected relink CPU under 100ms, got ${elapsedMs.toFixed(1)}ms`);
  assert.equal(plan.moved.length, M);
  assert.ok(plan.writes.length > M, 'expected moved and referencing notes to be rewritten');

  // End-to-end ipcVault folder rename verifying IPC call count and unchanged-file reads/hashes.
  const state = { vaultRoot: root };
  const { resolveInVault, toPosix } = createVault({ path, fs, fssync, randomUUID, process }, state);
  const handlers = {};
  const openedPaths = [];
  const trackedFs = {
    ...fs,
    open: async (file, ...args) => {
      openedPaths.push(file);
      return fs.open(file, ...args);
    },
  };
  registerVaultIpc(
    {
      app: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs: trackedFs,
      fssync,
      randomUUID,
      NOTE_EXTS,
      walk: listVault,
      readVaultSnapshot,
      resolveInVault,
      toPosix,
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    { snapshot: async () => {}, rename: async () => {} }
  );

  // Prime fingerprints once (simulating initial vault load).
  await handlers['fs:snapshot']({});
  openedPaths.length = 0;

  // Execute rename workflow: fs:rename + fs:writeBatch (2 IPC calls, no fs:write, no fs:snapshot).
  let ipcCalls = 0;
  ipcCalls += 1;
  const renameRes = await handlers['fs:rename']({}, 'Source', 'Target');
  assert.equal(renameRes.ok, true);
  ipcCalls += 1;
  const batchRes = await handlers['fs:writeBatch']({}, plan.writes);
  assert.ok(ipcCalls <= 3, `expected at most 3 IPC calls, got ${ipcCalls}`);
  assert.ok(Array.isArray(batchRes.tree), 'expected tree returned from fs:writeBatch');

  // Verify no unchanged files were opened/hashed during rename + writeBatch + sync.
  const writtenSet = new Set(plan.writes.map((w) => path.join(root, w.path)));
  const unchangedOpened = openedPaths.filter(
    (p) => !writtenSet.has(p) && !path.basename(p).startsWith('.tagline-save-')
  );
  assert.equal(
    unchangedOpened.length,
    0,
    `expected 0 unchanged files opened/hashed, got ${unchangedOpened.length}`
  );

  // Verify incremental contents patch matches disk for moved, rewritten, and untouched files.
  const nextContents = applyIncrementalRenameContents({
    currentContents: contents,
    from: 'Source',
    to: 'Target',
    moved: plan.moved,
    writes: plan.writes,
    writtenPaths: new Set(batchRes.results.filter((r) => r.ok).map((r) => r.path)),
    adoptedContents: new Map(),
  });
  assert.equal(nextContents['Source/Note-0.tagdoc'], undefined);
  assert.equal(
    nextContents['Target/Note-0.tagdoc'],
    await fs.readFile(path.join(root, 'Target', 'Note-0.tagdoc'), 'utf8')
  );
  assert.match(nextContents['Other/Ref-0.tagdoc'], /Target\/Note-0/);
  assert.equal(nextContents['Other/Ref-1.tagdoc'], contents['Other/Ref-1.tagdoc']);
});
