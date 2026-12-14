const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { registerVaultIpc } = require('../electron/main/ipcVault.cjs');
const { parsePins, serializePins, staleCorruptBackups } = require('../electron/pinsFile.cjs');

test('pins files round-trip favorites and pinned tabs', () => {
  const value = { favorites: ['Case', 'Case/Aff.tagdoc'], pinnedTabs: ['Case/Aff.tagdoc'] };
  const parsed = parsePins(serializePins(value));
  assert.deepEqual(parsed, value);
  assert.deepEqual(parsePins(JSON.stringify(['Case', 'Case/Aff.tagdoc'])), {
    favorites: ['Case', 'Case/Aff.tagdoc'],
    pinnedTabs: [],
  });
  assert.deepEqual(
    parsePins(JSON.stringify({ favorites: ['A.tagdoc', 'A.tagdoc'], tabs: ['B.tagdoc'] })),
    {
      favorites: ['A.tagdoc'],
      pinnedTabs: ['B.tagdoc'],
    }
  );
  assert.deepEqual(
    parsePins(JSON.stringify({ favorites: [' Case/Aff.tagdoc '], pinnedTabs: [] })),
    {
      favorites: ['Case/Aff.tagdoc'],
      pinnedTabs: [],
    }
  );
  assert.equal(
    JSON.parse(serializePins({ favorites: [' Case/Aff.tagdoc '], pinnedTabs: [] })).favorites[0],
    'Case/Aff.tagdoc'
  );
});

test('corrupt pins backups keep only the newest copies', () => {
  assert.deepEqual(
    staleCorruptBackups(
      [
        'pins.json',
        'pins.json.corrupt-1',
        'pins.json.corrupt-2',
        'pins.json.corrupt-3',
        'pins.json.corrupt-4',
      ],
      2
    ),
    ['pins.json.corrupt-1', 'pins.json.corrupt-2']
  );
  assert.deepEqual(staleCorruptBackups(['pins.json.corrupt-1'], 3), []);
});

test('pins files reject unsafe paths and malformed documents', () => {
  for (const raw of [
    '{',
    'null',
    '{}',
    JSON.stringify({ favorites: ['../outside.tagdoc'] }),
    JSON.stringify({ favorites: ['/outside.tagdoc'] }),
    JSON.stringify({ favorites: ['C:\\outside.tagdoc'] }),
    JSON.stringify({ favorites: ['a\\b.tagdoc'] }),
    JSON.stringify({ pinnedTabs: 'B.tagdoc' }),
  ]) {
    assert.equal(parsePins(raw), null, raw);
  }
  assert.throws(() => serializePins({ favorites: ['../outside.tagdoc'] }), /Invalid pinned items/);
});

test('pins writes retry EBUSY rename without deleting the temp file', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-pins-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const full = path.join(parent, '.tagline', 'pins.json');
  const handlers = {};
  let renameAttempts = 0;
  let tempSurvived = false;
  registerVaultIpc(
    {
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs: {
        ...fs,
        rename: async (source, target) => {
          renameAttempts++;
          if (renameAttempts === 1) {
            await fs.stat(source);
            throw Object.assign(new Error('locked'), { code: 'EBUSY' });
          }
          tempSurvived = await fs.stat(source).then(
            () => true,
            () => false
          );
          return fs.rename(source, target);
        },
      },
      randomUUID,
      resolveInVault: () => full,
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    {},
    {}
  );

  const value = { favorites: ['A.tagdoc'], pinnedTabs: [] };
  await handlers['vault:writePins']({}, value);

  assert.equal(renameAttempts, 2);
  assert.equal(tempSurvived, true, 'temp file must remain for the retry rename');
  assert.deepEqual(parsePins(await fs.readFile(full, 'utf8')), value);
});

test('pins operations keep their vault path and reads wait for queued writes', async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-pins-race-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const firstRoot = path.join(parent, 'first');
  const secondRoot = path.join(parent, 'second');
  let currentRoot = firstRoot;
  const handlers = {};
  let firstWriteStarted;
  const started = new Promise((resolve) => {
    firstWriteStarted = resolve;
  });
  let releaseWrite;
  const release = new Promise((resolve) => {
    releaseWrite = resolve;
  });
  let writes = 0;
  registerVaultIpc(
    {
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs: {
        ...fs,
        writeFile: async (...args) => {
          writes++;
          if (writes === 1) {
            firstWriteStarted();
            await release;
          }
          return fs.writeFile(...args);
        },
      },
      randomUUID,
      resolveInVault: (relative) => path.join(currentRoot, relative),
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    {},
    {}
  );

  const value = { favorites: ['First.tagdoc'], pinnedTabs: [] };
  const writing = handlers['vault:writePins']({}, value);
  await started;
  const reading = handlers['vault:readPins']({});
  currentRoot = secondRoot;
  releaseWrite();

  await writing;
  assert.deepEqual(await reading, value);
  assert.deepEqual(
    parsePins(await fs.readFile(path.join(firstRoot, '.tagline', 'pins.json'), 'utf8')),
    value
  );
  await assert.rejects(fs.stat(path.join(secondRoot, '.tagline', 'pins.json')), { code: 'ENOENT' });
});
