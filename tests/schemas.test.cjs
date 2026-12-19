const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Ajv = require('ajv');

const root = path.join(__dirname, '..');
const directory = path.join(root, 'schemas');
const names = [
  'tagdoc',
  'flow',
  'extension-manifest',
  'theme',
  'extension-settings',
  'extension-registry',
];
const schemas = Object.fromEntries(
  names.map((name) => [
    name,
    JSON.parse(fs.readFileSync(path.join(directory, `${name}.schema.json`), 'utf8')),
  ])
);
const ajv = new Ajv({
  allErrors: true,
  strict: true,
  strictTypes: false,
  strictRequired: false,
  allowUnionTypes: true,
});
for (const [name, schema] of Object.entries(schemas)) {
  ajv.addSchema(schema, `${name}.schema.json`);
}
const validators = Object.fromEntries(
  names.map((name) => [name, ajv.getSchema(`${name}.schema.json`)])
);
const check = (name, data, valid = true) => {
  const validate = validators[name];
  assert.equal(validate(data), valid, `${name}: ${ajv.errorsText(validate.errors)}`);
};
const readJson = (...segments) => JSON.parse(fs.readFileSync(path.join(root, ...segments), 'utf8'));

test('platform: all public schemas compile offline and every editor association points to a schema', () => {
  for (const name of names) {
    assert.equal(ajv.validateSchema(schemas[name]), true);
    assert.equal(typeof validators[name], 'function');
  }
  const settings = readJson('.vscode', 'settings.json');
  const associations = settings['json.schemas'];
  for (const name of names) {
    const association = associations.find((item) => item.url === `./schemas/${name}.schema.json`);
    assert.ok(association, `${name} has an authoring association`);
    assert.ok(fs.existsSync(path.resolve(root, association.url)));
  }
  assert.equal(settings['files.associations']['*.flow'], 'json');
  assert.equal(settings['files.associations']['*.canvas'], 'json');
  assert.equal(settings['files.associations']['*.tagdoc'], 'json');
  assert.equal(
    associations.some((item) => item.fileMatch.includes('*.canvas')),
    false,
    'JSON Canvas follows the upstream specification rather than a Tagline schema'
  );
  assert.ok(
    readJson('package.json').build.files.includes('schemas/**/*'),
    'schemas ship with the app for offline use'
  );
});

test('TagDoc schema validates the documented example and rejects invalid structures', async () => {
  const { parseTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const page = fs.readFileSync(path.join(root, 'docs', 'tagdoc-format.mdx'), 'utf8');
  const example = JSON.parse(page.match(/```json\s+([\s\S]*?)```/)[1]);
  check('tagdoc', example);
  assert.deepEqual(parseTagDocument(JSON.stringify(example)), example);
  const document = {
    type: 'tagline-document',
    version: 1,
    metadata: {},
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
  };
  check('tagdoc', document);
  parseTagDocument(JSON.stringify(document));
  for (const invalid of [
    { ...document, extra: true },
    { ...document, version: 2 },
    { ...document, content: { type: 'doc', content: [] } },
    { ...document, content: { type: 'doc', content: [{ type: 'unknown' }] } },
    {
      ...document,
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '' }] }],
      },
    },
    {
      ...document,
      content: { type: 'doc', content: [{ type: 'citation', attrs: { author: 1 } }] },
    },
    {
      ...document,
      content: {
        type: 'doc',
        content: [{ type: 'card', content: [{ type: 'text', text: 'wrong' }] }],
      },
    },
  ]) {
    check('tagdoc', invalid, false);
    assert.throws(() => parseTagDocument(JSON.stringify(invalid)));
  }
});

test('flow schema matches supported structures and preserves extension fields', async () => {
  const { EMPTY_FLOW, parseFlow } = await import('../electron/flow.mjs');
  check('flow', JSON.parse(EMPTY_FLOW));
  const flow = {
    version: 1,
    sheets: [{ name: '', columns: ['1AC'], rows: [[''], ['Argument']] }],
    custom: true,
  };
  check('flow', flow);
  assert.deepEqual(parseFlow(JSON.stringify(flow)), flow);
  assert.equal(JSON.parse(EMPTY_FLOW).version, 2);
  const modernFlow = { ...flow, version: 2 };
  check('flow', modernFlow);
  assert.deepEqual(parseFlow(JSON.stringify(modernFlow)), modernFlow);
  for (const invalid of [
    {},
    [],
    { sheets: [] },
    { sheets: flow.sheets },
    { version: 3, sheets: flow.sheets },
    { sheets: [{ name: 'Round', columns: [], rows: [] }] },
    { sheets: [{ name: 'Round', columns: ['1AC'], rows: [[true]] }] },
  ]) {
    check('flow', invalid, false);
    assert.throws(() => parseFlow(JSON.stringify(invalid)));
  }
  const unequalRow = {
    version: 1,
    sheets: [{ name: 'Round', columns: ['1AC', '1NC'], rows: [['Only one cell']] }],
  };
  check('flow', unequalRow);
  assert.throws(
    () => parseFlow(JSON.stringify(unequalRow)),
    /structure/,
    'cross-field row length remains a runtime check'
  );
});

test('platform: extension manifest schema accepts a first-party extension and checks declarations, permissions and typed settings', () => {
  const { validateManifest } = require('../electron/extensions.cjs');
  const { registryFile, reviewTokenFor } = require('../scripts/update-core-registry.cjs');
  const bundled = JSON.parse(fs.readFileSync(registryFile, 'utf8')).plugins;
  for (const plugin of bundled) {
    check('extension-manifest', readJson('extensions', plugin.folder, 'manifest.json'));
    assert.equal(
      reviewTokenFor(plugin.folder),
      plugin.reviewToken,
      `${plugin.id} reviewToken is stale`
    );
  }
  const first = readJson('extensions', 'scholarly-search', 'manifest.json');
  check('extension-manifest', first);
  validateManifest(first, path.join(root, 'extensions', 'scholarly-search'));
  const minimal = { manifestVersion: 1, id: 'test', name: 'Test', version: '1' };
  check('extension-manifest', minimal);
  const setting = { id: 'limit', title: 'Limit', type: 'number', default: 5, min: 1, max: 10 };
  const valid = { ...minimal, permissions: ['settings'], contributes: { settings: [setting] } };
  check('extension-manifest', valid);
  for (const invalid of [
    { ...minimal, id: 'Bad ID' },
    { ...minimal, main: 'main.txt' },
    { ...minimal, main: 'C:\\outside.js' },
    { ...minimal, contributes: { commands: [{ id: 'run', title: 'Run' }] } },
    { ...minimal, main: 'main.js', contributes: { panels: [{ id: 'panel', title: 'Panel' }] } },
    { ...valid, permissions: [] },
    { ...valid, contributes: { settings: [{ ...setting, default: '5' }] } },
    { ...valid, contributes: { settings: [{ ...setting, type: 'boolean', default: true }] } },
    { ...valid, contributes: { settings: [{ ...setting, maxLength: 10 }] } },
    {
      ...valid,
      contributes: {
        settings: [{ id: 'choice', title: 'Choice', type: 'string', default: '', enum: [] }],
      },
    },
  ]) {
    check('extension-manifest', invalid, false);
    assert.throws(() => validateManifest(invalid, root));
  }
});

test('extension dialog declarations enforce ordinary UI grants and reviewed options', () => {
  const { validateManifest, reviewSignature } = require('../electron/extensions/manifest.cjs');
  const declaration = { id: 'tools', title: 'Tools' };
  const manifest = {
    manifestVersion: 1,
    id: 'dialog-test',
    name: 'Dialog test',
    version: '1',
    main: 'main.js',
    permissions: ['ui'],
    contributes: { dialogs: [declaration] },
  };
  const normalize = (value) => validateManifest(value, root);
  check('extension-manifest', manifest);
  const normalized = normalize(manifest);
  assert.deepEqual(normalized.contributes.dialogs, [
    {
      ...declaration,
      size: 'medium',
      dismissOnBackdrop: true,
    },
  ]);
  const changed = {
    ...manifest,
    contributes: { dialogs: [{ ...declaration, size: 'large', dismissOnBackdrop: false }] },
  };
  check('extension-manifest', changed);
  assert.notEqual(reviewSignature(normalized), reviewSignature(normalize(changed)));
  const withoutDialogs = { ...manifest, contributes: {} };
  assert.equal(
    Object.hasOwn(JSON.parse(reviewSignature(normalize(withoutDialogs))), 'dialogs'),
    false
  );
  for (const invalid of [
    { ...manifest, permissions: [] },
    { ...manifest, main: undefined },
    ...[
      { size: 'huge' },
      { size: null },
      { dismissOnBackdrop: 'false' },
      { dismissOnBackdrop: null },
    ].map((options) => ({
      ...manifest,
      contributes: { dialogs: [{ ...declaration, ...options }] },
    })),
    { ...manifest, contributes: { dialogs: [declaration, declaration] } },
  ]) {
    if (invalid.contributes.dialogs.length === 1) {
      check('extension-manifest', invalid, false);
    }
    assert.throws(() => normalize(invalid), /dialogs|dialog|unique/);
  }
});

test('extension manifest metadata supports authors and HTTPS source URLs', () => {
  const { validateManifest } = require('../electron/extensions.cjs');
  const manifest = {
    manifestVersion: 1,
    id: 'metadata-test',
    name: 'Metadata test',
    version: '2.1.0',
    authors: ['First Author', 'Second Author'],
    sourceUrl: 'https://github.com/example/metadata-test',
  };
  check('extension-manifest', manifest);
  assert.deepEqual(validateManifest(manifest, root).authors, manifest.authors);
  assert.equal(validateManifest(manifest, root).version, '2.1.0');
  assert.equal(
    validateManifest(manifest, root).sourceUrl,
    'https://github.com/example/metadata-test'
  );
  assert.deepEqual(
    validateManifest(
      { manifestVersion: 1, id: 'legacy-author', name: 'Legacy', version: '1', author: 'Single' },
      root
    ).authors,
    []
  );

  for (const invalid of [
    { ...manifest, authors: 'One Author' },
    { ...manifest, authors: ['First Author', ' First Author '] },
    { ...manifest, authors: [''] },
    { ...manifest, authors: ['First\nAuthor'] },
    { ...manifest, authors: ['x'.repeat(201)] },
    { ...manifest, authors: Array(21).fill('Author') },
    { ...manifest, sourceUrl: 'http://example.com' },
    { ...manifest, sourceUrl: 'javascript:alert(1)' },
    { ...manifest, sourceUrl: 'https://user:password@example.com' },
    { ...manifest, sourceUrl: ' https://example.com' },
    { ...manifest, sourceUrl: 'not a URL' },
    { ...manifest, sourceUrl: `https://example.com/${'x'.repeat(2048)}` },
  ]) {
    check('extension-manifest', invalid, false);
    assert.throws(() => validateManifest(invalid, root));
  }
});

test('theme schema validates bundled themes, settings, CSS variables and metadata', async () => {
  const { COLOR_TOKENS, validateTheme } = await import('../src/lib/ui/themes.js');
  assert.deepEqual(new Set(schemas.theme.definitions.colorToken.enum), new Set(COLOR_TOKENS));
  for (const folder of [path.join('src', 'themes')]) {
    for (const file of fs
      .readdirSync(path.join(root, folder))
      .filter((name) => name.endsWith('.json'))) {
      const theme = readJson(path.join(folder, file));
      check('theme', theme);
      validateTheme(theme);
    }
  }
  const theme = {
    version: 1,
    name: 'Test',
    mode: 'dark',
    colors: {},
    variables: { 'editor-font-size': '18px' },
    settings: [
      {
        id: 'font-size',
        title: 'Font size',
        type: 'number',
        default: 18,
        min: 12,
        max: 32,
        variable: 'editor-font-size',
        unit: 'px',
      },
    ],
  };
  check('theme', theme);
  validateTheme(theme);
  for (const invalid of [
    { ...theme, colors: { unknown: '#ffffff' } },
    { ...theme, colors: { bg: '#fff' } },
    { ...theme, variables: { '--bg': 'red' } },
    { ...theme, variables: { bg: 'URL(https://example.com)' } },
    { ...theme, metadata: { extra: true } },
    { ...theme, metadata: { accessibility: { contrast: 'guaranteed' } } },
    { ...theme, settings: [{ ...theme.settings[0], variable: 'accent' }] },
    { ...theme, settings: [{ ...theme.settings[0], unit: 'vh' }] },
  ]) {
    check('theme', invalid, false);
    assert.throws(() => validateTheme(invalid));
  }
});

test('manifest file paths reject Windows and POSIX roots regardless of the host platform', () => {
  const vm = require('node:vm');
  const { createRequire } = require('node:module');
  const filename = path.join(root, 'electron', 'extensions.cjs');
  const source = fs.readFileSync(filename, 'utf8');
  const localRequire = createRequire(filename);
  for (const platformPath of [path.posix, path.win32]) {
    const module = { exports: {} };
    vm.runInNewContext(
      source,
      {
        module,
        require: (name) =>
          name === 'node:path'
            ? { ...platformPath, posix: path.posix, win32: path.win32 }
            : localRequire(name),
      },
      { filename }
    );
    const { validateManifest } = module.exports;
    const folder = platformPath.resolve('extensions');
    const manifest = { manifestVersion: 1, id: 'test', name: 'Test', version: '1' };
    validateManifest(
      { ...manifest, main: 'scripts/main.js', contributes: { themes: ['themes/dark.json'] } },
      folder
    );
    for (const prefix of [
      'C:\\',
      'C:/',
      'C:',
      '/',
      '\\',
      '\\\\server\\share\\',
      '//server/share/',
    ]) {
      const main = { ...manifest, main: `${prefix}outside.js` };
      const theme = { ...manifest, contributes: { themes: [`${prefix}outside.json`] } };
      check('extension-manifest', main, false);
      check('extension-manifest', theme, false);
      assert.throws(() => validateManifest(main, folder), /relative/, JSON.stringify(main));
      assert.throws(() => validateManifest(theme, folder), /relative/, JSON.stringify(theme));
    }
  }
});

test('extension settings exports have a version, matching ID shape and scalar values', () => {
  check('extension-settings', {
    version: 1,
    extensionId: 'demo',
    values: { enabled: true, limit: 5, style: 'brief' },
  });
  check('extension-settings', { version: 1, extensionId: 'demo', values: {} });
  for (const invalid of [
    {},
    { version: 2, extensionId: 'demo', values: {} },
    { version: 1, extensionId: 'Bad ID', values: {} },
    { version: 1, extensionId: 'demo', values: [] },
    { version: 1, extensionId: 'demo', values: { enabled: null } },
    { version: 1, extensionId: 'demo', values: { unknown: {} } },
  ]) {
    check('extension-settings', invalid, false);
  }
});
