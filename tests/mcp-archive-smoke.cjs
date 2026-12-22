if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const path = require('node:path');
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tagline-mcp-asar-'));
  try {
    const result = spawnSync(require('electron'), [__filename], {
      env: { ...process.env, TAGLINE_MCP_ASAR_TEMP: temp },
      stdio: 'inherit',
      timeout: 120000,
    });
    if (result.error) {
      throw result.error;
    }
    process.exitCode = result.status ?? 1;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  return;
}

const { app } = require('electron');
const asar = require('@electron/asar');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const temp = process.env.TAGLINE_MCP_ASAR_TEMP;
  if (!temp) {
    throw new Error('Run through npm run test:smoke -- mcp.');
  }
  const root = path.join(__dirname, '..');
  const stage = path.join(temp, 'stage');
  const vault = path.join(temp, 'vault');
  const config = require('../package.json');
  await fs.mkdir(path.join(stage, 'electron'), { recursive: true });
  await fs.mkdir(path.join(stage, 'src', 'lib'), { recursive: true });
  await fs.mkdir(path.join(stage, 'node_modules'), { recursive: true });
  await fs.mkdir(vault);
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.writeFile(
    path.join(vault, 'Card.tagdoc'),
    JSON.stringify({
      type: 'tagline-document',
      version: 1,
      metadata: {},
      content: {
        type: 'doc',
        content: [
          {
            type: 'card',
            content: [{ type: 'citation', attrs: { author: 'Jones', year: '2010' } }],
          },
        ],
      },
    })
  );
  await fs.writeFile(path.join(stage, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const file of [
    'mcp.cjs',
    'vaultFiles.cjs',
    'flow.mjs',
    'canvas.mjs',
    'vaultMigrations.cjs',
    'pinsFile.cjs',
    'pinsLimits.mjs',
  ]) {
    await fs.copyFile(path.join(root, 'electron', file), path.join(stage, 'electron', file));
  }
  await fs.cp(
    path.join(root, 'electron', 'extensions'),
    path.join(stage, 'electron', 'extensions'),
    {
      recursive: true,
    }
  );
  await fs.cp(path.join(root, 'electron', 'mcp'), path.join(stage, 'electron', 'mcp'), {
    recursive: true,
  });
  for (const file of [
    'evidence/citation.js',
    'evidence/evidenceCheckup.js',
    'shared/calendar.js',
    'vault/vault.js',
    'flow/flowText.js',
    'editor/tagDocument.js',
    'editor/debateNodes.js',
    'editor/visualExtensions.js',
  ]) {
    assert.ok(config.build.files.includes(`src/lib/${file}`), `Missing packaged file: ${file}`);
    await fs.mkdir(path.dirname(path.join(stage, 'src', 'lib', file)), { recursive: true });
    await fs.copyFile(path.join(root, 'src', 'lib', file), path.join(stage, 'src', 'lib', file));
  }
  assert.ok(config.build.files.includes('extensions/importer/**/*'));
  assert.ok(config.build.files.includes('extensions/migrator/**/*'));
  assert.ok(config.build.files.includes('extensions/high-contrast-themes/**/*'));
  await require('../scripts/build-extensions.cjs').buildExtensions();
  await fs.mkdir(path.join(stage, 'extensions'), { recursive: true });
  await fs.cp(
    path.join(root, 'extensions', 'high-contrast-themes'),
    path.join(stage, 'extensions', 'high-contrast-themes'),
    { recursive: true }
  );
  assert.equal(
    JSON.parse(
      await fs.readFile(
        path.join(root, 'extensions', 'high-contrast-themes', 'themes', 'high-contrast-dark.json'),
        'utf8'
      )
    ).metadata.accessibility.contrast,
    'high'
  );
  await fs.cp(
    path.join(root, 'extensions', 'importer'),
    path.join(stage, 'extensions', 'importer'),
    {
      recursive: true,
    }
  );
  await fs.mkdir(path.join(stage, 'extensions', 'migrator'));
  for (const file of ['manifest.json', 'bundle.js']) {
    await fs.copyFile(
      path.join(root, 'extensions', 'migrator', file),
      path.join(stage, 'extensions', 'migrator', file)
    );
  }
  const copied = new Set();
  async function copyDependency(
    dep,
    optional = false,
    fromDirectory = path.join(root, 'node_modules')
  ) {
    let manifest;
    let source;
    let current = fromDirectory;
    while (current !== path.dirname(current)) {
      const candidate = path.join(current, 'node_modules', dep, 'package.json');
      try {
        manifest = JSON.parse(await fs.readFile(candidate, 'utf8'));
        source = path.dirname(candidate);
        break;
      } catch (error) {
        if (error.code !== 'ENOENT') {
          throw error;
        }
      }
      current = path.dirname(current);
    }
    if (!source) {
      if (optional) {
        return;
      }
      throw new Error(`Missing packaged dependency: ${dep}`);
    }
    const relative = path.relative(path.join(root, 'node_modules'), source);
    if (copied.has(relative)) {
      return;
    }
    copied.add(relative);
    const destination = path.join(stage, 'node_modules', relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.cp(source, destination, {
      recursive: true,
      filter: (entry) => !entry.split(path.sep).includes('.bin'),
    });
    for (const name of Object.keys(manifest.dependencies || {})) {
      await copyDependency(name, false, source);
    }
    for (const name of Object.keys(manifest.peerDependencies || {})) {
      await copyDependency(name, !!manifest.peerDependenciesMeta?.[name]?.optional, source);
    }
  }
  for (const dep of Object.keys(config.dependencies).filter(
    (name) => name.startsWith('@tiptap/') || ['yaml', 'ignore'].includes(name)
  )) {
    await copyDependency(dep);
  }
  const archive = path.join(temp, 'app.asar');
  await asar.createPackage(stage, archive);
  const { createMcpService } = require(path.join(archive, 'electron', 'mcp.cjs'));
  const migrationVault = path.join(temp, 'migration-vault');
  await fs.mkdir(migrationVault);
  await fs.writeFile(path.join(migrationVault, 'Note.md'), '# Original\n');
  const { createStagedChanges } = require(
    path.join(archive, 'electron', 'extensions', 'stagedChanges.cjs')
  );
  const source = await fs.readFile(
    path.join(archive, 'extensions', 'importer', 'bundle.js'),
    'utf8'
  );
  const commands = new Map();
  const staged = createStagedChanges({
    getVaultRoot: () => migrationVault,
    authorize: async () => ({ name: 'Importer' }),
    confirm: async () => ({ response: 0 }),
  });
  let importMessage;
  let importPreview;
  const context = require('node:vm').createContext({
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
          importMessage = handler;
        },
        setHtml: async () => {},
        show: async () => {},
        postMessage: async (_id, message) => {
          if (message.type === 'preview') {
            importPreview = message.content;
          } else if (message.type === 'error') {
            throw new Error(message.message);
          }
        },
      },
      commands: { register: async (id, handler) => commands.set(id, handler) },
      events: { on: async () => {} },
      vault: {
        stagedSnapshot: () => staged.snapshot('importer'),
        create: async (file, content) => {
          await fs.writeFile(path.join(migrationVault, file), content, { flag: 'wx' });
          return file;
        },
      },
    },
  });
  await require('node:vm').runInContext(`(async () => { ${source}\n })()`, context);
  await commands.get('import-markdown-vault')();
  await importMessage({ action: 'choose-vault' });
  await importMessage({ action: 'save', content: importPreview });
  assert.equal(
    JSON.parse(await fs.readFile(path.join(migrationVault, 'Note.tagdoc'), 'utf8')).type,
    'tagline-document'
  );
  assert.equal(await fs.readFile(path.join(migrationVault, 'Note.md'), 'utf8'), '# Original\n');
  const flowVault = path.join(temp, 'flow-vault');
  await fs.mkdir(flowVault);
  const oldFlow = '{"version":1,"sheets":[{"name":"Case","columns":["1AC"],"rows":[["Claim"]]}]}';
  await fs.writeFile(path.join(flowVault, 'Round.flow'), oldFlow);
  const flowStaged = createStagedChanges({
    getVaultRoot: () => flowVault,
    authorize: async () => ({ name: 'Migrator' }),
    confirm: async () => ({ response: 0 }),
  });
  let onMigratorMessage;
  let flowBackup;
  const migratorContext = require('node:vm').createContext({
    TextEncoder,
    TextDecoder,
    Uint8Array,
    atob,
    btoa,
    tagline: {
      dialogs: {
        onMessage: async (_id, handler) => {
          onMigratorMessage = handler;
        },
        postMessage: async (_id, message) => {
          throw new Error(`Unexpected migration result: ${message.message}`);
        },
      },
      commands: { register: async () => {} },
      vault: {
        flush: async () => {},
        stagedSnapshot: () => flowStaged.snapshot('migrator'),
        applyStagedChanges: async (request) => {
          const result = await flowStaged.apply('migrator', request);
          flowBackup = result.backup;
          return result;
        },
      },
    },
  });
  const migratorSource = await fs.readFile(
    path.join(archive, 'extensions', 'migrator', 'bundle.js'),
    'utf8'
  );
  await require('node:vm').runInContext(`(async () => { ${migratorSource}\n })()`, migratorContext);
  await onMigratorMessage({ action: 'migrate-flows' });
  assert.equal(
    JSON.parse(await fs.readFile(path.join(flowVault, 'Round.flow'), 'utf8')).version,
    2
  );
  assert.equal(await fs.readFile(path.join(flowBackup, 'Round.flow'), 'utf8'), oldFlow);
  const service = createMcpService({ getVaultRoot: () => vault, getAllowWrites: () => false });
  for (const [name, args, check] of [
    ['list_cards', {}, (value) => assert.equal(value.count, 1)],
    [
      'list_cards',
      { path: 'Card.tagdoc' },
      (value) => assert.equal(value.cards[0].citation.author, 'Jones'),
    ],
    ['validate_isbn', { isbn: '9780201896831' }, (value) => assert.equal(value.valid, true)],
    [
      'audit_evidence',
      {},
      (value) => assert.ok(value.issues.some((issue) => issue.kind === 'stale_date')),
    ],
  ]) {
    const { result } = await service.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    assert.equal(result.isError, undefined, result.content[0].text);
    check(JSON.parse(result.content[0].text));
  }
  console.log('PASS: MCP evidence tools load and run from an Electron ASAR archive.');
  app.exit(0);
})().catch((error) => {
  console.error(error);
  app.exit(1);
});
