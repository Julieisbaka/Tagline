const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fssync = require('node:fs');
const path = require('node:path');
const { temporaryDirectory } = require('./helpers/temporary.cjs');
const { randomUUID } = require('node:crypto');
const {
  migrations,
  migrationPlan,
  readManifest,
  migrateVault,
  prepareVault,
  recoverMigration,
  journalPath,
} = require('../electron/vaultMigrations.cjs');
const { createVault } = require('../electron/main/vault.cjs');
const { registerVaultIpc } = require('../electron/main/ipcVault.cjs');

async function fixture(t) {
  const parent = await temporaryDirectory(t, 'tagline-migrations-');
  const root = path.join(parent, 'Vault');
  await fs.mkdir(root);
  return { root, parent };
}

async function convertFixture(root, prompts = []) {
  const { createStagedChanges } = require('../electron/extensions/stagedChanges.cjs');
  const { convertMarkdownVault } = await import('../extensions/migrator/vaultMigration.js');
  const staged = createStagedChanges({
    getVaultRoot: () => root,
    authorize: async () => ({ name: 'Migrator' }),
    confirm: async (options) => {
      prompts.push(options);
      return { response: 0 };
    },
  });
  const snapshot = await staged.snapshot('migrator');
  const result = await convertMarkdownVault(snapshot);
  const committed = await staged.apply('migrator', {
    token: snapshot.token,
    title: 'Convert legacy documents to JSON',
    description: result.summary,
    changes: result.changes,
  });
  return { ...committed, reports: [result] };
}

test('config reads return copies and refresh after stat failures', async (t) => {
  const { parent } = await fixture(t);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  const configPath = path.join(profile, 'config.json');
  await fs.writeFile(configPath, JSON.stringify({ value: 'cached' }));
  let denyStat = false;
  const injectedFssync = {
    statSync: (file) => {
      if (denyStat && file === configPath) {
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      }
      const { size } = fssync.statSync(file);
      return { mtimeMs: 1, size, ctimeMs: 1 };
    },
    readFileSync: fssync.readFileSync.bind(fssync),
  };
  const vault = createVault(
    { app: { getPath: () => profile }, path, fs, fssync: injectedFssync, randomUUID, process },
    {}
  );
  const copy = vault.readConfig();
  copy.value = 'mutated';
  assert.equal(vault.readConfig().value, 'cached');

  await fs.writeFile(configPath, JSON.stringify({ value: 'different size, same timestamp' }));
  assert.equal(vault.readConfig().value, 'different size, same timestamp');

  await fs.writeFile(configPath, JSON.stringify({ value: 'refreshed after stat failure' }));
  denyStat = true;
  assert.equal(vault.readConfig().value, 'refreshed after stat failure');
});

test('config writes are atomic, asynchronous and serialized', async (t) => {
  const { parent } = await fixture(t);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  let renameAttempts = 0;
  const injectedFs = {
    ...fs,
    rename: async (...args) => {
      renameAttempts++;
      if (renameAttempts === 1) {
        throw Object.assign(new Error('locked'), { code: 'EBUSY' });
      }
      return fs.rename(...args);
    },
  };
  const vault = createVault(
    { app: { getPath: () => profile }, path, fs: injectedFs, fssync, randomUUID, process },
    {}
  );
  let timerRan = false;
  setTimeout(() => {
    timerRan = true;
  }, 0);

  await Promise.all([vault.writeConfig({ first: true }), vault.writeConfig({ second: true })]);

  assert.equal(timerRan, true, 'the retry delay yields to the main event loop');
  assert.deepEqual(vault.readConfig(), { first: true, second: true });
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(profile, 'config.json'), 'utf8')), {
    first: true,
    second: true,
  });
  const configMode = (await fs.stat(path.join(profile, 'config.json'))).mode & 0o777;
  if (process.platform !== 'win32') {
    assert.equal(configMode, 0o600);
  }
  assert.equal(renameAttempts, 3);
});

test('config startup cleanup removes only temporary files older than one minute', async (t) => {
  const { parent } = await fixture(t);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  const oldTemp = path.join(profile, '.tagline-config-old.tmp');
  const freshTemp = path.join(profile, '.tagline-config-fresh.tmp');
  const unrelated = path.join(profile, 'config-old.tmp');
  for (const file of [oldTemp, freshTemp, unrelated]) {
    await fs.writeFile(file, 'temporary');
  }
  const oldTime = new Date(Date.now() - 120_000);
  await fs.utimes(oldTemp, oldTime, oldTime);
  await fs.utimes(unrelated, oldTime, oldTime);
  const vault = createVault(
    { app: { getPath: () => profile }, path, fs, fssync, randomUUID, process },
    {}
  );

  vault.cleanupConfigTemps();
  await assert.rejects(fs.stat(oldTemp), { code: 'ENOENT' });
  await fs.stat(freshTemp);
  await fs.stat(unrelated);
});

test('uniquePath stops after ten occupied candidates', async (t) => {
  const { root, parent } = await fixture(t);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  for (let i = 0; i < 10; i++) {
    await fs.writeFile(path.join(root, `Note${i ? ` ${i}` : ''}.md`), '');
  }
  const vault = createVault(
    { app: { getPath: () => profile }, path, fs, fssync, randomUUID, process },
    { vaultRoot: root }
  );
  assert.throws(() => vault.uniquePath('Note.md'), /after 10 attempts/);
  fssync.unlinkSync(path.join(root, 'Note 4.md'));
  assert.equal(vault.uniquePath('Note.md'), 'Note 4.md');
});

async function seed(root, version) {
  await fs.writeFile(path.join(root, 'Note.md'), '# Original\n');
  await fs.writeFile(path.join(root, 'Round.flow'), '{"version":1,"sheets":[]}');
  await fs.writeFile(path.join(root, 'Image.bin'), Buffer.from([0, 255, 17]));
  await fs.mkdir(path.join(root, '.tagline', 'history'), { recursive: true });
  await fs.writeFile(path.join(root, '.tagline', 'history', 'revision'), 'history');
  if (version !== undefined) {
    await fs.writeFile(
      path.join(root, '.tagline', 'vault.json'),
      JSON.stringify({ version, custom: 'preserve' })
    );
  }
}

function step(version, up = async () => {}, validate = async () => {}) {
  return {
    version,
    title: `Upgrade ${version}`,
    description: `Data change ${version}`,
    up,
    validate,
  };
}

function transformingStep(version) {
  return {
    ...step(version, async (stage) => {
      await fs.writeFile(path.join(stage, 'Converted.md'), '# Converted\n');
    }),
    title: 'Rewrite card format',
    description: 'Rewrite every card in the new format.',
  };
}

test('registry covers consecutive versions and refuses invalid or future versions', () => {
  assert.equal(migrationPlan(0).length, migrations.length);
  assert.deepEqual(migrationPlan(migrations.length), []);
  assert.throws(() => migrationPlan(migrations.length + 1), /newer format/);
  assert.throws(() => migrationPlan(-1), /Invalid/);
  assert.throws(() => migrationPlan(0, [step(2)]), /consecutive/);
  assert.throws(() => migrationPlan(0, [{ version: 1, up() {} }]), /validation/);
  assert.throws(
    () => migrationPlan(0, [step(1), { ...step(2), adopt: true }]),
    /adopt steps before any step that transforms data/
  );
});

test('a vault without a manifest is adopted without a wizard or a backup', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root);
  assert.equal(
    await prepareVault(root, {
      steps: migrations.slice(0, 1),
      showMessageBox: () => assert.fail('Unexpected prompt'),
    }),
    true
  );
  assert.equal((await readManifest(root)).version, 1);
  assert.deepEqual(await fs.readdir(parent), ['Vault']);
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
  assert.equal(
    await prepareVault(root, {
      steps: migrations.slice(0, 1),
      showMessageBox: () => assert.fail('Unexpected prompt'),
    }),
    true
  );
});

test('wizard cancellation leaves every file untouched and creates no backup', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root);
  const steps = [transformingStep(1)];
  let prompt;
  assert.equal(
    await prepareVault(root, {
      steps,
      showMessageBox: async (options) => {
        prompt = options;
        return { response: 1 };
      },
    }),
    false
  );
  assert.equal(prompt.cancelId, 1);
  assert.match(prompt.detail, /Rewrite card format/);
  assert.equal((await readManifest(root)).version, 0);
  assert.deepEqual(await fs.readdir(parent), ['Vault']);
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
});

test('wizard backs up the whole vault, including binary data and hidden history; current vault does not prompt again', async (t) => {
  const { root } = await fixture(t);
  await seed(root);
  const steps = [transformingStep(1), step(2)];
  const prompts = [];
  await prepareVault(root, {
    steps,
    showMessageBox: async (options) => {
      prompts.push(options);
      return { response: 0 };
    },
  });
  assert.equal(prompts.length, 2);
  const backup = prompts[1].detail.match(/Original backup: (.+)\n/)[1];
  for (const file of ['Note.md', 'Round.flow', 'Image.bin', '.tagline/history/revision']) {
    assert.deepEqual(
      await fs.readFile(path.join(root, file)),
      await fs.readFile(path.join(backup, file))
    );
  }
  assert.equal((await readManifest(root)).version, steps.length);
  assert.equal((await readManifest(backup)).version, 0);
  assert.equal(
    await prepareVault(root, {
      steps,
      showMessageBox: () => assert.fail('Unexpected prompt'),
    }),
    true
  );
});

test('empty new vault is initialized without an upgrade prompt', async (t) => {
  const { root, parent } = await fixture(t);
  await prepareVault(root);
  assert.equal((await readManifest(root)).version, migrations.length);
  assert.deepEqual(await fs.readdir(parent), ['Vault']);
});

test('vaults previously upgraded by the legacy extension remain openable', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root, 4);
  assert.equal(
    await prepareVault(root, {
      showMessageBox: () => assert.fail('Unexpected prompt'),
    }),
    true
  );
  assert.equal((await readManifest(root)).version, 4);
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
  assert.deepEqual(await fs.readdir(parent), ['Vault']);
});

test('all missing upgrades run in order, supporting edits, additions, deletion, and rename', async (t) => {
  const { root } = await fixture(t);
  await seed(root, 1);
  const order = [];
  const steps = [
    step(1, () => assert.fail('Already applied')),
    step(2, async (stage) => {
      order.push(2);
      await fs.rename(path.join(stage, 'Note.md'), path.join(stage, 'Renamed.md'));
      await fs.unlink(path.join(stage, 'Round.flow'));
      await fs.writeFile(path.join(stage, 'New.canvas'), '{"nodes":[]}');
    }),
    step(
      3,
      async (stage) => {
        order.push(3);
        await fs.appendFile(path.join(stage, 'Renamed.md'), 'Upgraded\n');
      },
      async (stage) => {
        assert.equal(
          await fs.readFile(path.join(stage, 'Renamed.md'), 'utf8'),
          '# Original\nUpgraded\n'
        );
      }
    ),
  ];
  const { backup } = await migrateVault(root, steps);
  assert.deepEqual(order, [2, 3]);
  assert.equal((await readManifest(root)).version, 3);
  assert.equal((await readManifest(root)).custom, 'preserve');
  assert.equal((await readManifest(backup)).version, 1);
  assert.equal(await fs.readFile(path.join(backup, 'Note.md'), 'utf8'), '# Original\n');
  await assert.rejects(fs.stat(path.join(root, 'Note.md')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(root, 'Round.flow')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(root, 'New.canvas'), 'utf8'), '{"nodes":[]}');
});

test('migration can evolve manifest metadata without losing unknown fields', async (t) => {
  const { root } = await fixture(t);
  await seed(root, 1);
  await migrateVault(root, [
    step(1),
    step(2, async (stage) => {
      const manifest = await readManifest(stage);
      await fs.writeFile(
        path.join(stage, '.tagline', 'vault.json'),
        JSON.stringify({ ...manifest, added: true })
      );
    }),
  ]);
  assert.deepEqual(await readManifest(root), { version: 2, custom: 'preserve', added: true });
});

test('copy failures preserve original data and leave no partial upgrade', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root);
  t.mock.method(fs, 'cp', async (_source, stage) => {
    await fs.mkdir(stage);
    await fs.writeFile(path.join(stage, 'partial'), 'partial copy');
    throw new Error('disk full');
  });
  await assert.rejects(migrateVault(root), /original data is unchanged.*disk full/);
  assert.equal((await readManifest(root)).version, 0);
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
  assert.deepEqual(await fs.readdir(parent), ['Vault']);
});

test('manifest write failure cannot commit partially upgraded documents', async (t) => {
  const { root } = await fixture(t);
  await seed(root);
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (source, destination) => {
    if (destination.endsWith('vault.json')) {
      throw new Error('metadata write denied');
    }
    return rename(source, destination);
  });
  await assert.rejects(migrateVault(root), /original data is unchanged.*metadata write denied/);
  assert.equal((await readManifest(root)).version, 0);
});

test('failed automatic rollback retains backup and journal for recovery on next open', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root);
  const originalRename = fs.rename;
  const rename = t.mock.method(fs, 'rename', async (source, destination) => {
    if (destination === root) {
      throw new Error('directory locked');
    }
    return originalRename(source, destination);
  });
  await assert.rejects(migrateVault(root), /Automatic recovery failed.*Original vault is at/);
  await assert.rejects(fs.stat(root), { code: 'ENOENT' });
  const backup = (await fs.readdir(parent)).find((name) => name.includes('.tagline-backup-'));
  assert.equal(await fs.readFile(path.join(parent, backup, 'Note.md'), 'utf8'), '# Original\n');
  rename.mock.restore();
  await recoverMigration(root);
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
});

for (const failure of ['upgrade', 'validation']) {
  test(`${failure} failure after an earlier step preserves original data and version`, async (t) => {
    const { root, parent } = await fixture(t);
    await seed(root, 1);
    const fail = async () => {
      throw new Error('injected failure');
    };
    const steps = [
      step(1),
      step(2, async (stage) => {
        await fs.writeFile(path.join(stage, 'Note.md'), 'changed');
      }),
      step(
        3,
        failure === 'upgrade' ? fail : undefined,
        failure === 'validation' ? fail : undefined
      ),
    ];
    await assert.rejects(migrateVault(root, steps), /original data is unchanged.*injected failure/);
    assert.equal((await readManifest(root)).version, 1);
    assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
    assert.deepEqual(await fs.readdir(parent), ['Vault']);
  });
}

test('commit failure restores the original directory', async (t) => {
  const { root } = await fixture(t);
  await seed(root);
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (source, destination) => {
    if (source.includes('.tagline-stage-') && destination === root) {
      throw new Error('rename denied');
    }
    return rename(source, destination);
  });
  await assert.rejects(migrateVault(root), /original data is unchanged.*rename denied/);
  assert.equal((await readManifest(root)).version, 0);
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
});

test('interrupted directory swap is recovered before opening', async (t) => {
  const { root } = await fixture(t);
  await seed(root);
  const id = randomUUID();
  await fs.writeFile(journalPath(root), JSON.stringify({ id }));
  await fs.rename(root, `${root}.tagline-backup-${id}`);
  await prepareVault(root, { showMessageBox: async () => ({ response: 1 }) });
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
  assert.equal((await readManifest(root)).version, migrations.length);
  await assert.rejects(fs.stat(journalPath(root)), { code: 'ENOENT' });
});

test('JSON wizard preserves originals, reports skipped content, and rewrites document references', async (t) => {
  const { root } = await fixture(t);
  await seed(root, 2);
  const original = '# Original\n\n[[Other.md]]\n\n[Other](Other.md#heading)\n';
  await fs.writeFile(path.join(root, 'Note.md'), original);
  await fs.writeFile(path.join(root, 'Other.md'), '# Other\n');
  await fs.mkdir(path.join(root, 'Research'));
  await fs.writeFile(path.join(root, 'Research', 'Target.md'), '# Nested target\n');
  await fs.mkdir(path.join(root, 'Another'));
  await fs.writeFile(path.join(root, 'Another', 'Target.md'), '# Other nested target\n');
  await fs.writeFile(
    path.join(root, 'Research', 'Source.md'),
    '# Source\n\n[Sibling](Target.md#Nested)\n'
  );
  await fs.writeFile(path.join(root, 'Unsafe.md'), '---\ncount: 9007199254740993\n---\nText\n');
  await fs.writeFile(path.join(root, 'Collision.md'), '# Keep me\n');
  await fs.mkdir(path.join(root, 'Collision.tagdoc'));
  await fs.writeFile(
    path.join(root, 'Map.canvas'),
    JSON.stringify({
      nodes: [{ id: 'note', type: 'file', file: 'Note.md', x: 0, y: 0, width: 200, height: 100 }],
      edges: [],
    })
  );
  await fs.writeFile(
    path.join(root, 'Round.flow'),
    JSON.stringify({
      version: 2,
      sheets: [{ name: 'Case', columns: ['1AC'], rows: [['[[Note.md#Original|Claim]]']] }],
    })
  );
  await fs.writeFile(
    path.join(root, '.tagline', 'pins.json'),
    JSON.stringify({ favorites: ['Note.md'], pinnedTabs: ['Other.md'] })
  );
  await fs.writeFile(
    path.join(root, 'Research', 'Existing.tagdoc'),
    JSON.stringify({
      type: 'tagline-document',
      version: 1,
      metadata: { custom: 'preserve' },
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'wikiLink', attrs: { target: 'Note.md', alias: 'Claim' } },
              {
                type: 'text',
                text: 'Source',
                marks: [{ type: 'link', attrs: { href: '../Other.md?view=1#heading' } }],
              },
            ],
          },
        ],
      },
    })
  );
  const invalidFlow = '{"version":99,"sheets":[["[[Note.md]]"]]}';
  await fs.writeFile(path.join(root, 'Unsupported.flow'), invalidFlow);
  const prompts = [];
  const committed = await convertFixture(root, prompts);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1].detail, /5 converted, 2 kept as legacy Markdown/);
  const { REPORT } = await import('../extensions/migrator/vaultMigration.js');
  const report = JSON.parse(await fs.readFile(path.join(root, REPORT), 'utf8'));
  const { parseTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const converted = parseTagDocument(await fs.readFile(path.join(root, 'Note.tagdoc'), 'utf8'));
  assert.match(JSON.stringify(converted), /Other\.tagdoc/);
  assert.match(JSON.stringify(converted), /Other\.tagdoc#heading/);
  assert.equal(await fs.readFile(path.join(committed.backup, 'Note.md'), 'utf8'), original);
  const entry = report.entries.find((item) => item.source === 'Note.md');
  assert.equal(await fs.readFile(path.join(root, entry.original), 'utf8'), original);
  await assert.rejects(fs.stat(path.join(root, 'Note.md')), { code: 'ENOENT' });
  assert.match(report.entries.find((item) => item.source === 'Collision.md').reason, /Destination/);
  assert.equal(report.entries.find((item) => item.source === 'Unsafe.md').status, 'skipped');
  assert.equal(await fs.readFile(path.join(root, 'Collision.md'), 'utf8'), '# Keep me\n');
  assert.match(await fs.readFile(path.join(root, 'Round.flow'), 'utf8'), /Note\.tagdoc#Original/);
  assert.equal(
    JSON.parse(await fs.readFile(path.join(root, 'Map.canvas'), 'utf8')).nodes[0].file,
    'Note.tagdoc'
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(path.join(root, '.tagline', 'pins.json'), 'utf8')).favorites,
    ['Note.tagdoc']
  );
  const existing = parseTagDocument(
    await fs.readFile(path.join(root, 'Research', 'Existing.tagdoc'), 'utf8')
  );
  assert.deepEqual(existing.metadata, { custom: 'preserve' });
  assert.equal(existing.content.content[0].content[0].attrs.target, 'Note.tagdoc');
  assert.equal(existing.content.content[0].content[0].attrs.alias, 'Claim');
  assert.equal(
    existing.content.content[0].content[1].marks[0].attrs.href,
    '../Other.tagdoc?view=1#heading'
  );
  const nestedSource = parseTagDocument(
    await fs.readFile(path.join(root, 'Research', 'Source.tagdoc'), 'utf8')
  );
  assert.equal(
    nestedSource.content.content[1].content[0].marks[0].attrs.href,
    'Target.tagdoc#Nested'
  );
  assert.equal(await fs.readFile(path.join(root, 'Unsupported.flow'), 'utf8'), invalidFlow);
  assert.ok(report.warnings.some((warning) => warning.includes('Unsupported.flow')));
  await prepareVault(root, { showMessageBox: () => assert.fail('Unexpected second migration') });
});

test('JSON migration skips case-insensitive collisions and non-UTF8 sources without changing either file', async (t) => {
  const { root } = await fixture(t);
  await seed(root, 2);
  await fs.writeFile(path.join(root, 'Note.TAGDOC'), 'existing draft');
  const invalid = Buffer.from([0xff, 0x80]);
  await fs.writeFile(path.join(root, 'Invalid.md'), invalid);
  const { reports } = await convertFixture(root);
  const report = JSON.parse(await fs.readFile(path.join(root, reports[0].report), 'utf8'));
  assert.equal(report.summary.converted, 0);
  assert.equal(report.summary.skipped, 2);
  assert.equal(await fs.readFile(path.join(root, 'Note.TAGDOC'), 'utf8'), 'existing draft');
  assert.deepEqual(await fs.readFile(path.join(root, 'Invalid.md')), invalid);
});

test('failure to persist a JSON conversion report cannot commit a partial conversion', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root, 2);
  const write = fs.writeFile;
  t.mock.method(fs, 'writeFile', async (file, ...args) => {
    if (file.endsWith('markdown-to-json.json')) {
      throw new Error('report disk full');
    }
    return write(file, ...args);
  });
  await assert.rejects(convertFixture(root), /original data is unchanged.*report disk full/);
  assert.equal((await readManifest(root)).version, 2);
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
  await assert.rejects(fs.stat(path.join(root, 'Note.tagdoc')), { code: 'ENOENT' });
  assert.deepEqual(await fs.readdir(parent), ['Vault']);
});

test('JSON output validation prevents committing changed conversion results', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root, 2);
  const write = fs.writeFile;
  t.mock.method(fs, 'writeFile', async (file, value, ...args) => {
    if (file.endsWith('Note.tagdoc')) {
      const document = JSON.parse(value);
      document.metadata.changed = true;
      value = JSON.stringify(document);
    }
    return write(file, value, ...args);
  });
  await assert.rejects(
    convertFixture(root),
    /original data is unchanged.*changed before validation/
  );
  assert.equal((await readManifest(root)).version, 2);
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
  assert.deepEqual(await fs.readdir(parent), ['Vault']);
});

test('recovery after a completed swap retains both upgraded vault and backup', async (t) => {
  const { root } = await fixture(t);
  await seed(root);
  const { backup } = await migrateVault(root);
  const id = backup.slice(`${root}.tagline-backup-`.length);
  await fs.writeFile(journalPath(root), JSON.stringify({ id }));
  await recoverMigration(root);
  assert.equal((await readManifest(root)).version, migrations.length);
  assert.equal((await readManifest(backup)).version, 0);
});

test('future and corrupt manifests never prompt or change vault data', async (t) => {
  const { root } = await fixture(t);
  await seed(root, 99);
  const options = { showMessageBox: () => assert.fail('Unexpected prompt') };
  await assert.rejects(prepareVault(root, options), /newer format/);
  for (const text of ['{"version":"1"}', 'null', '{broken']) {
    await fs.writeFile(path.join(root, '.tagline', 'vault.json'), text);
    await assert.rejects(prepareVault(root, options));
    assert.equal(await fs.readFile(path.join(root, '.tagline', 'vault.json'), 'utf8'), text);
  }
});

test('linked directories cannot redirect migrations outside the vault', async (t) => {
  const { root, parent } = await fixture(t);
  const outside = path.join(parent, 'Outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'secret'), 'untouched');
  await fs.symlink(
    outside,
    path.join(root, 'linked'),
    process.platform === 'win32' ? 'junction' : 'dir'
  );
  await assert.rejects(migrateVault(root), /regular file/);
  assert.equal(await fs.readFile(path.join(outside, 'secret'), 'utf8'), 'untouched');
});

test('vault paths reject symlinks that escape the root', async (t) => {
  const { root, parent } = await fixture(t);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  const outside = path.join(parent, 'Outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'secret'), 'secret');
  await fs.symlink(
    outside,
    path.join(root, 'linked'),
    process.platform === 'win32' ? 'junction' : 'dir'
  );
  const vault = createVault(
    { app: { getPath: () => profile }, path, fs, fssync, randomUUID, process },
    { vaultRoot: root }
  );
  assert.equal(vault.resolveInVault('Note.md'), path.join(root, 'Note.md'));
  assert.throws(() => vault.resolveInVault('linked/secret'), /Path escapes vault/);
});

test('vault paths reject traversal and absolute paths', async (t) => {
  const { root, parent } = await fixture(t);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  const vault = createVault(
    { app: { getPath: () => profile }, path, fs, fssync, randomUUID, process },
    { vaultRoot: root }
  );
  const traversal = [
    '../Outside/secret',
    '..\\Outside\\secret',
    '..\\..\\Windows\\win.ini',
    path.join(parent, 'Outside', 'secret'),
    'C:\\Windows\\win.ini',
    '/etc/passwd',
  ];
  for (const rel of traversal) {
    assert.throws(() => vault.resolveInVault(rel), /Path escapes vault/, rel);
  }
  assert.equal(vault.resolveInVault('.notes.md'), path.join(root, '.notes.md'));
  assert.equal(vault.resolveInVault('..notes.md'), path.join(root, '..notes.md'));
});

test('vault paths reject dangling symlinks that point outside the root', async (t) => {
  if (process.platform === 'win32') {
    t.skip('creating a dangling file symlink needs elevated Windows privileges');
    return;
  }
  const { root, parent } = await fixture(t);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  const outside = path.join(parent, 'Outside');
  await fs.mkdir(outside);
  await fs.symlink(path.join(outside, 'created-later'), path.join(root, 'dangling'));
  const vault = createVault(
    { app: { getPath: () => profile }, path, fs, fssync, randomUUID, process },
    { vaultRoot: root }
  );
  assert.throws(() => vault.resolveInVault('dangling'), /Path escapes vault/);
});

test('an unreadable recent vault is listed as absent instead of failing', async (t) => {
  const { root, parent } = await fixture(t);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  await fs.writeFile(
    path.join(profile, 'config.json'),
    JSON.stringify({ recentVaults: [root], lastVault: root })
  );
  const injected = Object.create(fs);
  injected.stat = async () => {
    throw Object.assign(new Error('denied'), { code: 'EACCES' });
  };
  const vault = createVault(
    { app: { getPath: () => profile }, path, fs: injected, fssync, randomUUID, process },
    {}
  );
  assert.deepEqual(
    (await vault.listRecentVaults()).map((item) => item.exists),
    [false]
  );
});

test('a corrupt migration journal falls back to the newest backup', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root);
  const backup = `${root}.tagline-backup-${randomUUID()}`;
  await fs.rename(root, backup);
  await fs.writeFile(journalPath(root), '{"id":');
  await recoverMigration(root);
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
  assert.ok(
    (await fs.readdir(parent)).some((name) => name.includes('.tagline-migration.json.corrupt-')),
    'the unreadable journal is kept aside for inspection'
  );
});

test('invalid recovery paths are refused', async (t) => {
  const { root } = await fixture(t);
  await fs.writeFile(journalPath(root), JSON.stringify({ id: '../other' }));
  await assert.rejects(recoverMigration(root), /Invalid migration recovery record/);
});

test('overlapping opens cannot launch two migrations', async (t) => {
  const { root } = await fixture(t);
  await seed(root);
  let release;
  let entered;
  const waiting = new Promise((resolve) => {
    entered = resolve;
  });
  const opening = prepareVault(root, {
    steps: [transformingStep(1)],
    showMessageBox: () => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    },
  });
  await waiting;
  await assert.rejects(prepareVault(root), /already in progress/);
  release({ response: 1 });
  assert.equal(await opening, false);
});

test('cancelled open preserves the active vault and saved recent vaults', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  const config = { lastVault: 'previous', recentVaults: ['previous'] };
  await fs.writeFile(path.join(profile, 'config.json'), JSON.stringify(config));
  const state = { vaultRoot: 'previous' };
  const vault = createVault(
    {
      app: { getPath: () => profile },
      path,
      fs,
      fssync,
      randomUUID,
      process,
      dialog: { showMessageBox: async () => ({ response: 1 }) },
    },
    state
  );
  assert.equal(await vault.openVault(root, { steps: [transformingStep(1)] }), null);
  assert.equal(state.vaultRoot, 'previous');
  assert.deepEqual(vault.readConfig(), config);
});

test('a vault that only needs an adoption opens without any dialog', async (t) => {
  const { root } = await fixture(t);
  await seed(root);
  const profile = path.join(root, '..', 'Profile');
  await fs.mkdir(profile);
  const state = { vaultRoot: 'previous' };
  const vault = createVault(
    {
      app: { getPath: () => profile },
      path,
      fs,
      fssync,
      randomUUID,
      process,
      dialog: {
        showMessageBox: async () => assert.fail('Unexpected dialog'),
      },
    },
    state
  );
  const info = await vault.openVault(root, { steps: migrations.slice(0, 1) });
  assert.equal(info.root, root);
  assert.equal(state.vaultRoot, root);
  assert.equal((await readManifest(root)).version, 1);
});

test('opening a vault returns its own root if the active vault changes during config persistence', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root, migrations.length);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  const state = { vaultRoot: 'previous' };
  let release;
  const blocked = new Promise((resolve) => (release = resolve));
  let started;
  const waiting = new Promise((resolve) => (started = resolve));
  const vault = createVault(
    {
      app: { getPath: () => profile },
      path,
      fs: {
        ...fs,
        rename: async (from, to) => {
          if (to === path.join(profile, 'config.json')) {
            started();
            await blocked;
          }
          return fs.rename(from, to);
        },
      },
      fssync,
      randomUUID,
      process,
    },
    state
  );
  const opening = vault.openVault(root);
  await waiting;
  state.vaultRoot = path.join(parent, 'other');
  release();
  const info = await opening;
  assert.equal(info.root, root);
  assert.equal(info.name, path.basename(root));
});

test('active vault changes only after the migration wizard completes', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  const state = { vaultRoot: 'previous', win: {} };
  await fs.writeFile(path.join(profile, 'config.json'), '{}');
  const steps = [transformingStep(1)];
  let dialogs = 0;
  const vault = createVault(
    {
      app: { getPath: () => profile },
      path,
      fs,
      fssync,
      randomUUID,
      process,
      dialog: {
        showMessageBox: async (window, options) => {
          assert.equal(window, state.win);
          assert.equal(state.vaultRoot, 'previous');
          dialogs++;
          if (options.type === 'info') {
            assert.equal((await readManifest(root)).version, steps.length);
          }
          return { response: 0 };
        },
      },
    },
    state
  );
  const info = await vault.openVault(root, { steps });
  assert.equal(dialogs, 2);
  assert.equal(info.root, root);
  assert.equal(state.vaultRoot, root);
  assert.equal(vault.readConfig().lastVault, root);
});

test('vault:getLast refuses a path not accepted by recent-vault validation', async () => {
  const handlers = {};
  let opened = false;
  registerVaultIpc(
    {
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      readConfig: () => ({ lastVault: path.resolve('existing-vault') }),
      validateRecentVault: async () => false,
      openVault: async () => {
        opened = true;
      },
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    {},
    {}
  );
  assert.equal(await handlers['vault:getLast']({}), null);
  assert.equal(opened, false);
});

test('fs:create and fs:mkdir stop after ten EEXIST collisions', async () => {
  const handlers = {};
  let fileAttempts = 0;
  let folderAttempts = 0;
  const collision = () => Object.assign(new Error('collision'), { code: 'EEXIST' });
  registerVaultIpc(
    {
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      path,
      fs: {
        mkdir: async (_dir, options) => {
          if (!options?.recursive) {
            folderAttempts++;
            throw collision();
          }
        },
        writeFile: async () => {
          fileAttempts++;
          throw collision();
        },
      },
      resolveInVault: (rel) => path.resolve(rel),
      uniquePath: (rel) => rel,
      toPosix: (rel) => rel,
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    {},
    {}
  );
  await assert.rejects(handlers['fs:create']({}, 'Note.md'), /after 10 attempts/);
  await assert.rejects(handlers['fs:mkdir']({}, 'Folder'), /after 10 attempts/);
  assert.equal(fileAttempts, 10);
  assert.equal(folderAttempts, 10);
});

test('startup and recent vaults can recover a missing root; cancelling sample creation never writes files', async (t) => {
  const { root, parent } = await fixture(t);
  await seed(root, migrations.length);
  const profile = path.join(parent, 'Profile');
  await fs.mkdir(profile);
  const state = { vaultRoot: 'previous' };
  await fs.writeFile(path.join(profile, 'config.json'), '{}');
  const dialog = {
    showMessageBox: async () => ({ response: 1 }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [parent] }),
  };
  const vault = createVault(
    { app: { getPath: () => profile }, path, fs, fssync, randomUUID, process, dialog },
    state
  );
  await vault.writeConfig({ lastVault: root, recentVaults: [root] });
  const id = randomUUID();
  await fs.writeFile(journalPath(root), JSON.stringify({ id }));
  await fs.rename(root, `${root}.tagline-backup-${id}`);
  assert.equal((await vault.listRecentVaults())[0].exists, true);
  const handlers = {};
  registerVaultIpc(
    {
      ipcMain: {
        handle: (name, handler) => {
          handlers[name] = handler;
        },
      },
      path,
      fs,
      fssync,
      process,
      dialog,
      ...vault,
      SAMPLE_VAULT: { 'Sample.md': 'sample' },
      registerMcp: () => ({}),
      assertMainFrameSender() {},
    },
    state,
    {}
  );
  // The interrupted swap of a current-format vault is recovered without a wizard.
  assert.equal((await handlers['vault:getLast']({})).root, root);
  assert.equal(await fs.readFile(path.join(root, 'Note.md'), 'utf8'), '# Original\n');
  assert.equal((await handlers['vault:openRecent']({}, root)).root, root);
  // Cancelling the folder picker leaves the sample vault unwritten.
  dialog.showOpenDialog = async () => ({ canceled: true });
  assert.equal(await handlers['vault:createSample']({}), null);
  await assert.rejects(fs.stat(path.join(parent, 'Tagline Sample Vault', 'Sample.md')), {
    code: 'ENOENT',
  });
  assert.equal(state.vaultRoot, root);
});
