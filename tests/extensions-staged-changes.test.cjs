const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { temporaryDirectory } = require('./helpers/temporary.cjs');
const { createStagedChanges } = require('../electron/extensions/stagedChanges.cjs');

async function fixture(t) {
  const parent = await temporaryDirectory(t, 'tagline-staged-');
  const root = path.join(parent, 'Vault');
  await fs.mkdir(path.join(root, '.tagline', 'extensions', 'other'), { recursive: true });
  await fs.writeFile(path.join(root, 'Note.txt'), 'original');
  await fs.writeFile(path.join(root, '.tagline', 'extensions', 'other', 'private.txt'), 'private');
  const state = { root, response: 0, allowed: true };
  const staged = createStagedChanges({
    getVaultRoot: () => state.root,
    authorize: async () => {
      if (!state.allowed) {
        throw new Error('Permission revoked');
      }
      return { name: 'Third-party extension' };
    },
    confirm: async () => ({ response: state.response }),
  });
  const snapshot = await staged.snapshot('ordinary');
  const request = {
    token: snapshot.token,
    title: 'Update',
    description: 'Update one file.',
    changes: [{ path: 'Note.txt', base64: Buffer.from('updated').toString('base64') }],
  };
  return { root, parent, state, staged, snapshot, request };
}

test('staged changes preserve the whole original and hide other extensions data', async (t) => {
  const { root, staged, snapshot, request } = await fixture(t);
  assert.deepEqual(
    snapshot.files.map((file) => file.path),
    ['Note.txt']
  );
  const result = await staged.apply('ordinary', request);
  assert.equal(result.canceled, false);
  assert.equal(await fs.readFile(path.join(root, 'Note.txt'), 'utf8'), 'updated');
  assert.equal(await fs.readFile(path.join(result.backup, 'Note.txt'), 'utf8'), 'original');
  assert.equal(
    await fs.readFile(
      path.join(result.backup, '.tagline', 'extensions', 'other', 'private.txt'),
      'utf8'
    ),
    'private'
  );
  await assert.rejects(staged.apply('ordinary', request), /expired/);
});

test('cancellation, grant revocation and vault switching never write changes', async (t) => {
  const { root, parent, staged, state, request } = await fixture(t);
  state.response = 1;
  assert.deepEqual(await staged.apply('ordinary', request), { canceled: true });
  assert.deepEqual(await fs.readdir(parent), ['Vault']);
  state.allowed = false;
  await assert.rejects(staged.apply('ordinary', request), /Permission revoked/);
  state.allowed = true;
  state.root = parent;
  await assert.rejects(staged.apply('ordinary', request), /vault changed/);
  assert.equal(await fs.readFile(path.join(root, 'Note.txt'), 'utf8'), 'original');
});

test('staged paths reject traversal, app metadata, other extension files and platform aliases', async (t) => {
  const { staged, request } = await fixture(t);
  for (const file of [
    '../outside.txt',
    'C:\\outside.txt',
    '.tagline/vault.json',
    '.tagline/extensions/other/data.json',
    '.git/config',
    'Note.txt:stream',
    'NUL.txt',
    'Note.txt.',
  ]) {
    await assert.rejects(
      staged.apply('ordinary', {
        ...request,
        changes: [{ path: file, base64: '' }],
      }),
      /relative|path|filename/i,
      file
    );
  }
});

test('stale snapshots detect external edits, additions and hidden app state changes', async (t) => {
  const { root, staged, request } = await fixture(t);
  await fs.writeFile(path.join(root, '.tagline', 'changed.json'), '{}');
  await assert.rejects(staged.apply('ordinary', request), /vault changed/);
  assert.equal(await fs.readFile(path.join(root, 'Note.txt'), 'utf8'), 'original');
});

test('staged snapshots enforce file size using the opened file', async (t) => {
  const { root, staged } = await fixture(t);
  const open = fs.open;
  let replaced = false;
  t.mock.method(fs, 'open', async (file, ...args) => {
    if (file === path.join(root, 'Note.txt') && !replaced) {
      replaced = true;
      await fs.writeFile(file, Buffer.alloc(5 * 1024 * 1024 + 1));
    }
    return open(file, ...args);
  });
  await assert.rejects(staged.snapshot('ordinary'), /regular files/);
});

test('validation failure and corrupted outputs cannot commit partial changes', async (t) => {
  const { root, parent, staged, request } = await fixture(t);
  await assert.rejects(
    staged.apply('ordinary', {
      ...request,
      changes: [
        ...request.changes,
        { path: 'Invalid.tagdoc', base64: Buffer.from('{}').toString('base64') },
      ],
    }),
    /original data is unchanged/
  );
  assert.equal(await fs.readFile(path.join(root, 'Note.txt'), 'utf8'), 'original');
  assert.deepEqual(await fs.readdir(parent), ['Vault']);
});

test('linked directories are rejected even when they point inside the vault', async (t) => {
  const { root, staged } = await fixture(t);
  await fs.mkdir(path.join(root, 'Folder'));
  await fs.symlink(
    path.join(root, 'Folder'),
    path.join(root, 'Linked'),
    process.platform === 'win32' ? 'junction' : 'dir'
  );
  await assert.rejects(staged.snapshot('ordinary'), /symbolic links/);
});

test('staged changes reject duplicate aliases, oversized files and noncanonical base64', async (t) => {
  const { root, staged, request } = await fixture(t);
  await assert.rejects(
    staged.apply('ordinary', {
      ...request,
      changes: [...request.changes, { path: 'NOTE.txt', base64: '' }],
    }),
    /Duplicate/
  );
  await assert.rejects(
    staged.apply('ordinary', {
      ...request,
      changes: [{ path: 'New.txt', base64: 'Zg' }],
    }),
    /Invalid base64/
  );
  await fs.writeFile(path.join(root, 'Too-big.bin'), Buffer.alloc(5 * 1024 * 1024 + 1));
  await assert.rejects(staged.snapshot('ordinary'), /regular files/);
});

test('edits made during staging abort the swap and keep external changes', async (t) => {
  const { root, staged, request } = await fixture(t);
  const copy = fs.cp;
  t.mock.method(fs, 'cp', async (...args) => {
    await copy(...args);
    await fs.writeFile(path.join(root, 'Note.txt'), 'external edit');
  });
  await assert.rejects(staged.apply('ordinary', request), /vault changed/);
  assert.equal(await fs.readFile(path.join(root, 'Note.txt'), 'utf8'), 'external edit');
});
