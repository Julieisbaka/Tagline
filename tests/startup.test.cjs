const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { listVault, readVaultSnapshot } = require('../electron/vaultFiles.cjs');
const { temporaryDirectory } = require('./helpers/temporary.cjs');
const { tagdoc } = require('./helpers/tagdoc.cjs');

const fixture = (t) => temporaryDirectory(t, 'tagline-vault-files-');

test('platform: vault snapshots preserve document types, sorting, paths, timestamps and hidden-file rules', async (t) => {
  const dir = await fixture(t);
  for (const folder of ['Z folder', 'Empty', '.hidden']) {
    await fs.mkdir(path.join(dir, folder));
  }
  const documents = {
    'b.tagdoc': tagdoc('Beta'),
    'A.CANVAS': '{"nodes":[],"edges":[]}',
    'C.tagdoc': tagdoc(),
    'Z folder/Flow.flow': '{"sheets":[]}',
    'Z folder/a.tagdoc': tagdoc('Nested'),
  };
  for (const [name, text] of Object.entries({
    ...documents,
    '.secret.tagdoc': tagdoc('Hidden'),
    '.hidden/Note.tagdoc': tagdoc('Hidden'),
    'legacy.md': '# Not a vault document',
    'ignore.txt': 'Not a note',
  })) {
    await fs.writeFile(path.join(dir, name), text);
  }
  const snapshot = await readVaultSnapshot(dir);
  assert.deepEqual(snapshot.contents, documents);
  assert.equal(snapshot.contents['legacy.md'], undefined);
  assert.deepEqual(snapshot.tree, await listVault(dir));
  assert.deepEqual(
    snapshot.tree.map((node) => node.name),
    ['Empty', 'Z folder', 'A.CANVAS', 'b.tagdoc', 'C.tagdoc']
  );
  assert.deepEqual(
    snapshot.tree[1].children.map((node) => node.path),
    ['Z folder/a.tagdoc', 'Z folder/Flow.flow']
  );
  assert.deepEqual(Object.keys(snapshot.contents), [
    'Z folder/a.tagdoc',
    'Z folder/Flow.flow',
    'A.CANVAS',
    'b.tagdoc',
    'C.tagdoc',
  ]);
  assert.equal(snapshot.tree[2].mtime, (await fs.stat(path.join(dir, 'A.CANVAS'))).mtimeMs);
  assert.equal((await listVault(path.join(dir, 'Z folder'), 'Moved'))[0].path, 'Moved/a.tagdoc');
});

test('platform: snapshot scans once, reads each file once, and bounds parallel filesystem operations', async (t) => {
  const dir = await fixture(t);
  await fs.mkdir(path.join(dir, 'Folder'));
  for (let i = 0; i < 65; i++) {
    await fs.writeFile(path.join(dir, 'Folder', `${i}.tagdoc`), tagdoc(`Note ${i}`));
  }
  let directories = 0,
    reads = 0,
    stats = 0,
    active = 0,
    peak = 0;
  for (const name of ['readdir', 'readFile', 'lstat']) {
    const original = fs[name];
    t.mock.method(fs, name, async (...args) => {
      if (name === 'readdir') {
        directories++;
      }
      if (name === 'readFile') {
        reads++;
      }
      if (name === 'lstat') {
        stats++;
      }
      peak = Math.max(peak, ++active);
      try {
        return await original(...args);
      } finally {
        active--;
      }
    });
  }
  assert.equal(Object.keys((await readVaultSnapshot(dir)).contents).length, 65);
  assert.equal(directories, 2);
  assert.equal(reads, 65);
  assert.equal(stats, 65);
  assert.ok(peak > 1 && peak <= 16, `Expected 2–16 concurrent operations, got ${peak}`);
  await readVaultSnapshot(dir);
  assert.equal(reads, 65, 'Unchanged note contents are reused from the snapshot cache');
  await listVault(dir);
  assert.equal(reads, 65, 'Listing files never reads their content');
});

test('snapshot reserves its byte budget before concurrent reads', async (t) => {
  const dir = await fixture(t);
  for (let i = 0; i < 30; i++) {
    await fs.writeFile(path.join(dir, `${i}.tagdoc`), tagdoc('x'));
  }

  // Report the largest allowed file size: only 25 of these fit in 128 MiB.
  const size = 5 * 1024 * 1024;
  const open = fs.open;
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await open(...args);
    const stat = handle.stat;
    t.mock.method(handle, 'stat', async (...statArgs) => {
      const actual = await stat.call(handle, ...statArgs);
      return Object.assign(Object.create(Object.getPrototypeOf(actual)), actual, { size });
    });
    return handle;
  });

  let reads = 0;
  const readFile = fs.readFile;
  t.mock.method(fs, 'readFile', async (file, ...args) => {
    reads++;
    // Yield so every worker reaches the budget check before the first read
    // finishes. Without an atomic reservation they all pass it and read.
    await new Promise((resolve) => setImmediate(resolve));
    return readFile(file, ...args);
  });

  const snapshot = await readVaultSnapshot(dir);
  assert.equal(reads, 25, 'concurrent workers do not read past the snapshot budget');
  assert.equal(Object.keys(snapshot.contents).length, 25);
});

test('snapshot content cache invalidates on mtime or size changes', async (t) => {
  const dir = await fixture(t);
  const file = path.join(dir, 'Note.tagdoc');
  await fs.writeFile(file, tagdoc('initial'));
  await readVaultSnapshot(dir);
  const originalReadFile = fs.readFile;
  let reads = 0;
  t.mock.method(fs, 'readFile', async (...args) => {
    reads++;
    return originalReadFile(...args);
  });

  await readVaultSnapshot(dir);
  assert.equal(reads, 0);

  const changed = tagdoc('changed');
  await fs.writeFile(file, changed);
  const changedMtime = new Date(Date.now() + 5000);
  await fs.utimes(file, changedMtime, changedMtime);
  assert.equal((await readVaultSnapshot(dir)).contents['Note.tagdoc'], changed);
  assert.equal(reads, 1);

  const mtime = (await fs.stat(file)).mtime;
  const resized = tagdoc('different size, same mtime');
  await fs.writeFile(file, resized);
  await fs.utimes(file, mtime, mtime);
  assert.equal((await readVaultSnapshot(dir)).contents['Note.tagdoc'], resized);
  assert.equal(reads, 2);
});

test('warm snapshot avoids fs.open and scales fs.realpath with directory count', async (t) => {
  const dir = await fixture(t);
  await fs.mkdir(path.join(dir, 'Alpha'));
  await fs.mkdir(path.join(dir, 'Alpha', 'Nested'));
  await fs.mkdir(path.join(dir, 'Beta'));
  for (let i = 0; i < 20; i++) {
    const folder = i % 3 === 0 ? 'Alpha' : i % 3 === 1 ? path.join('Alpha', 'Nested') : 'Beta';
    await fs.writeFile(path.join(dir, folder, `note-${i}.tagdoc`), tagdoc(`Note ${i}`));
  }

  // Prime the snapshot cache.
  await readVaultSnapshot(dir);

  let opens = 0;
  let realpaths = 0;
  const originalOpen = fs.open;
  const originalRealpath = fs.realpath;
  t.mock.method(fs, 'open', async (...args) => {
    opens++;
    return originalOpen(...args);
  });
  t.mock.method(fs, 'realpath', async (...args) => {
    realpaths++;
    return originalRealpath(...args);
  });

  const snapshot = await readVaultSnapshot(dir);
  assert.equal(Object.keys(snapshot.contents).length, 20);
  assert.equal(opens, 0, 'warm snapshot should not open unchanged cached files');
  // 4 directories (root, Alpha, Alpha/Nested, Beta) + 1 root realpath check.
  assert.equal(
    realpaths,
    5,
    'fs.realpath should scale with directory count rather than file count'
  );

  realpaths = 0;
  await listVault(dir);
  assert.equal(opens, 0);
  assert.equal(realpaths, 5, 'listVault fs.realpath should also scale with directory count');
});

test('snapshot content cache invalidates when a file is replaced by a new inode with identical mtime and size', async (t) => {
  const dir = await fixture(t);
  const file = path.join(dir, 'Note.tagdoc');
  const replacement = path.join(dir, '.Note.tmp');
  const initial = tagdoc('AAAA');
  const updated = tagdoc('BBBB');
  assert.equal(Buffer.byteLength(initial, 'utf8'), Buffer.byteLength(updated, 'utf8'));

  const fixedTime = new Date(Math.floor(Date.now() / 1000) * 1000);
  await fs.writeFile(file, initial);
  await fs.utimes(file, fixedTime, fixedTime);
  const initialStat = await fs.stat(file);
  assert.equal((await readVaultSnapshot(dir)).contents['Note.tagdoc'], initial);

  let reads = 0;
  const originalReadFile = fs.readFile;
  t.mock.method(fs, 'readFile', async (...args) => {
    reads++;
    return originalReadFile(...args);
  });

  // Replace the file atomically via a new inode while preserving mtime and size.
  await fs.writeFile(replacement, updated);
  await fs.utimes(replacement, fixedTime, fixedTime);
  await fs.rename(replacement, file);
  const replacedStat = await fs.stat(file);
  assert.equal(replacedStat.size, initialStat.size);
  assert.equal(replacedStat.mtimeMs, initialStat.mtimeMs);
  assert.notEqual(replacedStat.ino, initialStat.ino);

  const snapshot = await readVaultSnapshot(dir);
  assert.equal(snapshot.contents['Note.tagdoc'], updated);
  assert.equal(reads, 1);
});

test('vault lists JSON files and includes their contents in snapshots', async (t) => {
  const dir = await fixture(t);
  const content = JSON.stringify({ id: 123, name: 'Tournament' });
  await fs.writeFile(path.join(dir, 'Tournament.JSON'), content);
  const snapshot = await readVaultSnapshot(dir);
  assert.deepEqual(
    snapshot.tree.map(({ path: file }) => file),
    ['Tournament.JSON']
  );
  assert.equal(snapshot.contents['Tournament.JSON'], content);
});

test('platform: snapshot rejects symlinks and never reads targets outside the vault', async (t) => {
  const dir = await fixture(t);
  const outsideDir = await temporaryDirectory(t, 'tagline-outside-');
  const outside = path.join(outsideDir, 'Private.tagdoc');
  await fs.writeFile(outside, tagdoc('TOP SECRET OUTSIDE CONTENT'));
  await fs.writeFile(path.join(dir, 'Public.tagdoc'), tagdoc('Public content'));

  let link;
  try {
    link = path.join(dir, 'Leak.tagdoc');
    await fs.symlink(outside, link);
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') {
      throw error;
    }
    // Windows may require developer mode or elevated privileges to create symlinks.
    return;
  }

  const snapshot = await readVaultSnapshot(dir);
  assert.deepEqual(Object.keys(snapshot.contents), ['Public.tagdoc']);
  assert.ok(!snapshot.tree.some((node) => node.name === 'Leak.tagdoc'));
  assert.ok(!JSON.stringify(snapshot).includes('TOP SECRET'));
  assert.deepEqual(
    (await listVault(dir)).map((node) => node.name),
    ['Public.tagdoc']
  );
});

test('snapshot does not read a file replaced by a symlink after validation', async (t) => {
  const dir = await fixture(t);
  const outsideDir = await temporaryDirectory(t, 'tagline-outside-');
  const file = path.join(dir, 'Note.tagdoc');
  const outside = path.join(outsideDir, 'Private.tagdoc');
  await fs.writeFile(file, tagdoc('Original content'));
  await fs.writeFile(outside, tagdoc('TOP SECRET OUTSIDE CONTENT'));
  const probe = path.join(dir, 'Probe.tagdoc');
  try {
    await fs.symlink(outside, probe);
    await fs.unlink(probe);
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      return;
    }
    throw error;
  }

  const open = fs.open;
  t.mock.method(fs, 'open', async (target, ...args) => {
    if (target === file) {
      await fs.unlink(file);
      await fs.symlink(outside, file);
    }
    return open(target, ...args);
  });
  let reads = 0;
  const readFile = fs.readFile;
  t.mock.method(fs, 'readFile', async (...args) => {
    reads++;
    return readFile(...args);
  });

  let snapshot;
  try {
    snapshot = await readVaultSnapshot(dir);
  } catch (error) {
    assert.ok(['ELOOP', 'EMLINK'].includes(error.code), `Unexpected error: ${error}`);
  }
  assert.equal(reads, 0);
  assert.ok(!snapshot || !JSON.stringify(snapshot).includes('TOP SECRET'));
});

test('platform: snapshot propagates filesystem errors instead of returning a partial vault', async (t) => {
  const dir = await fixture(t);
  await assert.rejects(readVaultSnapshot(path.join(dir, 'missing')), { code: 'ENOENT' });
  await fs.writeFile(path.join(dir, 'Note.tagdoc'), tagdoc('Note'));
  const open = fs.open;
  t.mock.method(fs, 'open', async (file, ...args) => {
    if (file === path.join(dir, 'Note.tagdoc')) {
      throw new Error('Cannot read note');
    }
    return open(file, ...args);
  });
  await assert.rejects(readVaultSnapshot(dir), /Cannot read note/);
});

test('first-run language matches supported OS locales and respects saved choices', async () => {
  const { registerLanguages, systemLanguage, initialLanguage } =
    await import('../src/lib/i18n/localization.js');
  const manifest = JSON.parse(
    await fs.readFile(path.join(__dirname, '../extensions/tagline-spanish/manifest.json'), 'utf8')
  );
  registerLanguages(manifest.contributes.languages);
  try {
    for (const [locales, expected] of [
      [['es-MX'], 'es'],
      [['EN-us'], 'en'],
      [['ja-JP', 'es-ES'], 'es'],
      [['ja-JP'], 'en'],
      [[], 'en'],
      [[null, 12], 'en'],
    ]) {
      assert.equal(systemLanguage(locales), expected, `OS locales ${JSON.stringify(locales)}`);
    }
    assert.equal(initialLanguage('en', ['es-ES']), 'en', 'explicit English remains English');
    assert.equal(initialLanguage('es', ['en-US']), 'es');
    assert.equal(initialLanguage(undefined, ['es-ES']), 'es');
    assert.equal(initialLanguage('unsupported', ['es-MX']), 'es');
  } finally {
    registerLanguages([]);
  }
});

test('duplicate evidence detection compares plain document text and ignores whitespace', async () => {
  const { containsEvidence } = await import('../src/lib/evidence/card.js');
  const doc = 'Speech\n\nSome   evidence\ntext.\n';
  assert.equal(containsEvidence(doc, 'Some evidence text.'), true);
  assert.equal(containsEvidence(doc, 'Speech'), true);
  assert.equal(containsEvidence(doc, 'Other card'), false);
  assert.equal(containsEvidence(doc, '  '), false);
});

test('wiki-link discovery reads literal text without metadata or code filtering', async () => {
  const { extractLinks } = await import('../src/lib/vault/vault.js');
  assert.deepEqual(extractLinks('Text [[First]]\n`[[Second]]`'), ['First', 'Second']);
});

test('release packaging keeps application identity and user data independent of version', () => {
  const { build } = require('../package.json');
  assert.equal(build.appId, 'app.tagline');
  assert.equal(build.productName, 'Tagline');
  assert.equal(build.nsis.deleteAppDataOnUninstall, false);
  assert.equal(build.nsis.perMachine, false);
  assert.equal(build.win.target, 'nsis');
  assert.equal(build.mac.target, 'dmg');
  assert.equal(build.artifactName, 'Tagline-${version}-${os}-${arch}.${ext}');
  assert.ok(!build.publish, 'Publishing is controlled by the manual release workflow');
});

test('platform: installation information uses packaged versions and the current profile without mutating them', () => {
  const { installationInfo } = require('../electron/installation.cjs');
  const app = {
    isPackaged: true,
    getVersion: () => '2.3.4',
    getPath: (name) => `/current/${name}`,
  };
  assert.equal(installationInfo(app).version, '2.3.4');
  assert.equal(installationInfo(app).profile, '/current/userData');
  assert.equal(installationInfo(app).executable, '/current/exe');
  assert.equal(installationInfo(app).arch, process.arch);
  assert.equal(
    installationInfo({ ...app, isPackaged: false }).version,
    require('../package.json').version
  );
});
