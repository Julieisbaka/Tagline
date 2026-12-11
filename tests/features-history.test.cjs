const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fsAsync = require('node:fs/promises');
const os = require('node:os');

test('platform: case-only revision history rename preserves revisions', async (t) => {
  const { createRevisionHistory } = require('../electron/revisionHistory.cjs');
  const root = await fsAsync.mkdtemp(path.join(os.tmpdir(), 'tagline-case-history-'));
  t.after(() => fsAsync.rm(root, { recursive: true, force: true }));
  const resolveInVault = (rel) => path.join(root, rel);
  const history = createRevisionHistory({ getVaultRoot: () => root, resolveInVault });
  await fsAsync.writeFile(path.join(root, 'Note.md'), 'one');
  await history.snapshot('Note.md', 'two', 2);
  await fsAsync.writeFile(path.join(root, 'Note.md'), 'two');
  await history.snapshot('Note.md', 'three', 2);
  const revisions = await history.list('Note.md');
  assert.equal(revisions.length, 2);
  await history.rename('Note.md', 'note.md');
  assert.deepEqual(await history.list('note.md'), revisions);
  assert.equal(await history.read('note.md', revisions[1].id), 'one');
});

test('Tagline document revision history stores and restores source JSON verbatim', async (t) => {
  const { createRevisionHistory } = require('../electron/revisionHistory.cjs');
  const root = await fsAsync.mkdtemp(path.join(os.tmpdir(), 'tagline-tagdoc-history-'));
  t.after(() => fsAsync.rm(root, { recursive: true, force: true }));
  const history = createRevisionHistory({
    getVaultRoot: () => root,
    resolveInVault: (rel) => path.join(root, rel),
  });
  const original = '{"type":"tagline-document","version":1,"incomplete":';
  await fsAsync.writeFile(path.join(root, 'Draft.tagdoc'), original);
  const next = '{"type":"tagline-document","version":1,"metadata":{},"content":{}}';
  await history.snapshot('Draft.tagdoc', next, 10);
  const revisions = await history.list('Draft.tagdoc');
  assert.equal(revisions.length, 1);
  assert.equal(await history.read('Draft.tagdoc', revisions[0].id), original);
});

test('platform: revision history rejects symlinks in document directories and Canvas temporary files', async (t) => {
  const { createRevisionHistory } = require('../electron/revisionHistory.cjs');
  const root = await fsAsync.mkdtemp(path.join(os.tmpdir(), 'tagline-history-links-'));
  const outside = await fsAsync.mkdtemp(path.join(os.tmpdir(), 'tagline-history-outside-'));
  t.after(() => fsAsync.rm(root, { recursive: true, force: true }));
  t.after(() => fsAsync.rm(outside, { recursive: true, force: true }));
  const history = createRevisionHistory({
    getVaultRoot: () => root,
    resolveInVault: (rel) => path.join(root, rel),
  });

  await fsAsync.writeFile(path.join(root, 'Note.md'), 'old');
  await fsAsync.mkdir(path.join(root, '.tagline', 'history'), { recursive: true });
  try {
    await fsAsync.symlink(outside, path.join(root, '.tagline', 'history', 'Note.md'), 'dir');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.skip('creating symlinks needs elevated Windows privileges');
      return;
    }
    throw error;
  }
  await assert.rejects(history.snapshot('Note.md', 'new'), /symbolic links/);

  await fsAsync.unlink(path.join(root, '.tagline', 'history', 'Note.md'));
  await fsAsync.mkdir(path.join(root, '.tagline', 'history', 'Map.canvas'), { recursive: true });
  await fsAsync.writeFile(
    path.join(root, '.tagline', 'history', 'Map.canvas', 'layout.json'),
    '{}'
  );
  const outsideFile = path.join(outside, 'layout.json.tmp');
  await fsAsync.writeFile(outsideFile, 'unrelated');
  await fsAsync.symlink(
    outsideFile,
    path.join(root, '.tagline', 'history', 'Map.canvas', 'layout.json.tmp')
  );
  await fsAsync.writeFile(
    path.join(root, 'Map.canvas'),
    JSON.stringify({
      nodes: [{ id: 'n', type: 'text', x: 0, y: 0, width: 100, height: 100, text: 'old' }],
      edges: [],
    })
  );
  await history.snapshot(
    'Map.canvas',
    JSON.stringify({
      nodes: [{ id: 'n', type: 'text', x: 1, y: 0, width: 100, height: 100, text: 'new' }],
      edges: [],
    }),
    50,
    'complete'
  );
  assert.equal(await fsAsync.readFile(outsideFile, 'utf8'), 'unrelated');
});

test('platform: revision history snapshots changed documents, enforces retention, and follows renames', async (t) => {
  const { createRevisionHistory } = require('../electron/revisionHistory.cjs');
  const root = await fsAsync.mkdtemp(path.join(os.tmpdir(), 'tagline-history-'));
  t.after(() => fsAsync.rm(root, { recursive: true, force: true }));
  const resolveInVault = (rel) => {
    const full = path.resolve(root, rel);
    const relative = path.relative(root, full);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('Path escapes vault');
    }
    return full;
  };
  const history = createRevisionHistory({ getVaultRoot: () => root, resolveInVault });
  const note = path.join(root, 'Evidence.md');
  await fsAsync.writeFile(note, 'Version one');

  const save = async (content) => {
    await history.snapshot('Evidence.md', content, 2);
    await fsAsync.writeFile(note, content);
  };
  await save('Version one');
  assert.deepEqual(await history.list('Evidence.md'), []);
  await save('Version two');
  await save('Version three');
  await save('Version four');
  let revisions = await history.list('Evidence.md');
  assert.equal(revisions.length, 2);
  assert.deepEqual(await Promise.all(revisions.map(({ id }) => history.read('Evidence.md', id))), [
    'Version three',
    'Version two',
  ]);

  await fsAsync.rename(note, path.join(root, 'Renamed.md'));
  await history.rename('Evidence.md', 'Renamed.md');
  revisions = await history.list('Renamed.md');
  assert.equal(revisions.length, 2);
  assert.equal(await history.read('Renamed.md', revisions[0].id), 'Version three');
  await assert.rejects(history.list('../outside.md'), /Path escapes vault/);
  await assert.rejects(
    history.snapshot('Evidence.md', 'next version', 0),
    /retention must be between/
  );
});
