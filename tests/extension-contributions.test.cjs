const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Ajv = require('ajv');
const { tagdoc } = require('./helpers/tagdoc.cjs');

const { reviewSignature, validateManifest } = require('../electron/extensions/manifest.cjs');

const root = path.join(__dirname, 'fixture');
const rawManifest = () => ({
  manifestVersion: 1,
  id: 'contrib-test',
  name: 'Contribution Test',
  version: '1.0',
  main: 'main.js',
  permissions: ['ui'],
  contributes: {
    commands: [{ id: 'open', title: 'Open' }],
    translations: { en: 'locales/en.json' },
    fonts: [
      {
        family: 'Debate Sans',
        file: 'fonts/debate.woff2',
        license: 'OFL-1.1',
        source: 'https://example.com/fonts/debate',
      },
    ],
    templates: [{ id: 'case-note', title: 'Case note', file: 'templates/case.tagdoc' }],
    timerPresets: [
      {
        id: 'policy-round',
        label: 'Policy round',
        prep: 8,
        speeches: [
          { label: '1AC', minutes: 8 },
          { label: 'Cross-examination', minutes: 3 },
        ],
      },
    ],
    panels: [
      {
        id: 'panel',
        title: 'Panel',
        placement: 'sidebar-bottom',
        persistVisibility: true,
        when: { extensions: ['.tagdoc'], mode: 'visual' },
      },
    ],
    statusBarItems: [{ id: 'status', title: 'Ready', icon: 'check', command: 'open' }],
    contextMenus: [{ id: 'editor-menu', title: 'Run', context: 'editor', command: 'open' }],
    fileHandlers: [
      {
        id: 'document-handler',
        title: 'Preview',
        extensions: ['.tagdoc'],
        command: 'open',
        priority: 12,
      },
    ],
  },
});

test('extension templates reject legacy Markdown files', () => {
  const raw = rawManifest();
  raw.contributes.templates[0].file = 'templates/case.md';
  assert.throws(() => validateManifest(raw, root), /template files must be Tagline documents/i);
  const schema = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../schemas/extension-manifest.schema.json'), 'utf8')
  );
  assert.equal(new Ajv({ strict: false }).compile(schema)(raw), false);
});

test('manifest validates extension contributions and includes them in explicit review', () => {
  const raw = rawManifest();
  const manifest = validateManifest(raw, root);
  assert.deepEqual(manifest.contributes.panels[0], {
    id: 'panel',
    title: 'Panel',
    placement: 'sidebar-bottom',
    persistVisibility: true,
    when: { extensions: ['.tagdoc'], mode: 'visual' },
  });

  assert.deepEqual(manifest.contributes.translations, { en: 'locales/en.json' });
  assert.deepEqual(manifest.contributes.fonts[0], {
    family: 'Debate Sans',
    file: 'fonts/debate.woff2',
    weight: '400',
    style: 'normal',
    license: 'OFL-1.1',
    source: 'https://example.com/fonts/debate',
  });
  assert.deepEqual(manifest.contributes.templates[0], {
    id: 'case-note',
    title: 'Case note',
    file: 'templates/case.tagdoc',
  });
  assert.deepEqual(manifest.contributes.timerPresets[0], {
    id: 'policy-round',
    label: 'Policy round',
    prep: 8,
    speeches: [
      { label: '1AC', minutes: 8 },
      { label: 'Cross-examination', minutes: 3 },
    ],
  });
  const assetOnly = validateManifest(
    {
      ...raw,
      main: undefined,
      permissions: [],
      contributes: {
        translations: { en: 'locales/en.json' },
        fonts: [{ family: 'Debate Sans', file: 'fonts/debate.woff2', license: 'OFL-1.1' }],
        templates: [{ id: 'case-note', title: 'Case note', file: 'templates/case.tagdoc' }],
        timerPresets: raw.contributes.timerPresets,
      },
    },
    root
  );
  assert.equal(assetOnly.main, null);
  assert.deepEqual(assetOnly.permissions, []);
  assert.equal(manifest.contributes.fileHandlers[0].priority, 12);
  assert.notEqual(
    reviewSignature({ ...manifest, version: '9.9.9' }),
    reviewSignature(manifest),
    'a version bump can ship new code, so it requires re-review'
  );
  assert.notEqual(
    reviewSignature(manifest),
    reviewSignature(
      validateManifest(
        {
          ...raw,
          contributes: {
            ...raw.contributes,
            fileHandlers: [{ ...raw.contributes.fileHandlers[0], priority: 13 }],
          },
        },
        root
      )
    )
  );
  assert.throws(
    () =>
      validateManifest(
        {
          ...raw,
          contributes: {
            ...raw.contributes,
            panels: [{ id: 'panel', title: 'Panel', when: { arbitrary: true } }],
          },
        },
        root
      ),
    /unsupported condition/
  );
  assert.throws(
    () =>
      validateManifest(
        {
          ...raw,
          contributes: {
            ...raw.contributes,
            fileHandlers: [
              { id: 'bad-handler', title: 'Preview', extensions: ['.pdf'], command: 'open' },
            ],
          },
        },
        root
      ),
    /supported extensions/
  );
  assert.throws(
    () =>
      validateManifest(
        {
          ...raw,
          contributes: {
            ...raw.contributes,
            fonts: [{ family: 'Font', file: '../font.woff2', license: 'OFL' }],
          },
        },
        root
      ),
    /escapes/
  );
  const arbitraryLocale = validateManifest(
    { ...raw, contributes: { ...raw.contributes, translations: { de: 'de.json' } } },
    root
  );
  assert.deepEqual(arbitraryLocale.contributes.translations, { de: 'de.json' });
  assert.throws(
    () =>
      validateManifest(
        {
          ...raw,
          contributes: {
            ...raw.contributes,
            translations: { de: 'locales/de.json', en: 'locales/en.json' },
            languages: [{ id: 'de', name: 'Deutsch', file: 'locales/de.json' }],
          },
        },
        root
      ),
    /both/
  );
  assert.throws(
    () =>
      validateManifest(
        {
          ...raw,
          contributes: {
            ...raw.contributes,
            timerPresets: [...raw.contributes.timerPresets, raw.contributes.timerPresets[0]],
          },
        },
        root
      ),
    /unique id/
  );
});

test('extension catalogs are namespaced, interpolate values, and unload', async () => {
  const previousDocument = global.document;
  global.document = { documentElement: { lang: '' } };
  try {
    const {
      registerExtensionLanguages,
      registerExtensionTranslations,
      registerPlatformTranslations,
      setLanguage,
      translate,
    } = await import('../src/lib/i18n/i18n.js');
    setLanguage('en');
    registerPlatformTranslations({ updates: 'English updates', manualUninstall: '' });
    registerExtensionTranslations([
      {
        id: 'alpha-one',
        translations: {
          en: { greeting: 'Hello {name}', empty: '', constructor: 'Safe' },
          es: { greeting: 'Hola {name}' },
          de: { greeting: 'Hallo {name}' },
        },
      },
      { id: 'beta-two', translations: { en: { greeting: 'Welcome {name}' } } },
    ]);
    registerExtensionLanguages([{ id: 'de', name: 'Deutsch' }], {
      de: { greeting: 'Hallo {name}', 'win32.updates': 'Deutsche Updates' },
    });
    assert.equal(translate('ext.alpha-one.greeting', { name: 'Rae' }), 'Hello Rae');
    assert.equal(translate('ext.beta-two.greeting', { name: 'Rae' }), 'Welcome Rae');
    assert.equal(translate('ext.alpha-one.empty'), '');
    assert.equal(translate('ext.alpha-one.constructor'), 'Safe');
    assert.equal(translate('platform.updates'), 'English updates');
    assert.equal(translate('platform.manualUninstall'), '');
    assert.equal(translate('platform.unknown'), 'platform.unknown');
    setLanguage('es');
    assert.equal(translate('platform.updates'), 'English updates');
    assert.equal(translate('ext.alpha-one.greeting', { name: 'Rae' }), 'Hola Rae');
    assert.equal(translate('ext.beta-two.greeting', { name: 'Rae' }), 'Welcome Rae');
    setLanguage('de');
    assert.equal(translate('platform.updates'), 'Deutsche Updates');
    assert.equal(translate('Welcome', { name: 'Rae' }), 'Welcome');
    assert.equal(translate('ext.alpha-one.greeting', { name: 'Rae' }), 'Hallo Rae');
    registerExtensionTranslations([]);
    registerExtensionLanguages([]);
    assert.equal(translate('platform.updates'), 'English updates');
    assert.equal(translate('ext.alpha-one.greeting'), 'ext.alpha-one.greeting');
    setLanguage('en');
  } finally {
    global.document = previousDocument;
  }
});

test('extension font faces register and are removed on reload', async () => {
  const previousDocument = global.document;
  const previousWindow = global.window;
  const previousFontFace = global.FontFace;
  const added = [];
  const deleted = [];
  global.document = {
    fonts: {
      add: (face) => added.push(face),
      delete: (face) => deleted.push(face),
    },
  };
  global.window = { dispatchEvent() {} };
  global.FontFace = class {
    constructor(family, source, descriptors) {
      Object.assign(this, { family, source, descriptors });
    }
    async load() {
      return this;
    }
  };
  try {
    const { getExtensionFonts, registerExtensionFonts } =
      await import('../src/lib/extensions/extensionFonts.js');
    const contribution = {
      extensionId: 'alpha-one',
      family: 'Debate Sans',
      weight: '400',
      style: 'normal',
      license: 'OFL-1.1',
      source: 'https://example.com/font',
      mimeType: 'font/woff2',
      data: 'AA==',
    };
    await registerExtensionFonts([contribution]);
    assert.equal(added.length, 1);
    assert.equal(getExtensionFonts()[0].license, 'OFL-1.1');
    await registerExtensionFonts([]);
    assert.deepEqual(getExtensionFonts(), []);
    assert.deepEqual(deleted, added);
  } finally {
    global.document = previousDocument;
    global.window = previousWindow;
    global.FontFace = previousFontFace;
  }
});

test('manifest schema covers UI and packaged asset contribution declarations', () => {
  const schema = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'schemas', 'extension-manifest.schema.json'), 'utf8')
  );
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  assert.equal(validate(rawManifest()), true, JSON.stringify(validate.errors));
  const tagdoc = rawManifest();
  tagdoc.contributes.panels[0].when = { extensions: ['.tagdoc'], mode: 'visual' };
  tagdoc.contributes.fileHandlers[0].extensions = ['.tagdoc', '.flow', '.canvas'];
  tagdoc.contributes.templates[0].file = 'templates/case.tagdoc';
  assert.equal(validate(tagdoc), true, JSON.stringify(validate.errors));
  const normalized = validateManifest(tagdoc, root);
  assert.deepEqual(normalized.contributes.panels[0].when, tagdoc.contributes.panels[0].when);
  assert.equal(normalized.contributes.templates[0].file, 'templates/case.tagdoc');
  assert.deepEqual(
    normalized.contributes.fileHandlers[0].extensions,
    tagdoc.contributes.fileHandlers[0].extensions
  );
  const invalid = rawManifest();
  invalid.contributes.panels[0].when = { arbitrary: true };
  assert.equal(validate(invalid), false);
  const markdownHandler = rawManifest();
  markdownHandler.contributes.fileHandlers[0].extensions = ['.md'];
  assert.equal(validate(markdownHandler), false);
  const invalidFont = rawManifest();
  invalidFont.contributes.fonts[0].file = 'fonts/debate.svg';
  assert.equal(validate(invalidFont), false);
});

test('quick-fix tokens authorize only current extension diagnostics', async () => {
  const { createExtensionQuickFixRegistry } =
    await import('../src/lib/extensions/extensionQuickFixes.js');
  const quickFixes = createExtensionQuickFixRegistry();
  const [diagnostic] = quickFixes.update('alpha-one', [{ quickFix: { command: 'fix' } }]);
  assert.equal(quickFixes.matches(undefined, 'alpha-one', 'fix'), false);
  assert.equal(quickFixes.matches('attacker-controlled', 'alpha-one', 'fix'), false);
  assert.equal(quickFixes.matches(diagnostic.quickFix.token, 'alpha-one', 'fix'), true);
  assert.equal(quickFixes.matches(diagnostic.quickFix.token, 'beta-two', 'fix'), false);
  assert.equal(quickFixes.matches(diagnostic.quickFix.token, 'alpha-one', 'other'), false);

  quickFixes.update('beta-two', [{ quickFix: { command: 'other' } }]);
  assert.equal(quickFixes.matches(diagnostic.quickFix.token, 'alpha-one', 'fix'), true);
  quickFixes.update('alpha-one', []);
  assert.equal(quickFixes.matches(diagnostic.quickFix.token, 'alpha-one', 'fix'), false);
});

test('status bar updates and command contexts stay within declared UI capabilities', async () => {
  const { ExtensionHost } = await import('../src/lib/extensions/extensions.js');
  const updates = [];
  const sent = [];
  const manifest = validateManifest(rawManifest(), root);
  const host = new ExtensionHost(manifest, '', {
    updateStatusBar: (_host, items) => updates.push(items),
    translate: (id, key, values) => `${id}:${key}:${values.name}`,
  });
  assert.equal(
    await host.handle('i18n.translate', ['hello', { name: 'Rae' }]),
    'contrib-test:hello:Rae'
  );
  await assert.rejects(host.handle('i18n.translate', ['hello', { name: {} }]), /scalar values/);
  await host.handle('ui.statusBar.setText', ['status', '2 sources']);
  await host.handle('ui.statusBar.setIcon', ['status', 'search']);
  await host.handle('ui.statusBar.setTooltip', ['status', 'Open research']);
  await host.handle('ui.statusBar.setCommand', ['status', 'open']);
  assert.deepEqual(updates.at(-1), [
    { id: 'status', text: '2 sources', icon: 'search', tooltip: 'Open research', command: 'open' },
  ]);
  await assert.rejects(
    host.handle('ui.statusBar.setCommand', ['status', 'missing']),
    /declared command/
  );
  await assert.rejects(host.handle('ui.statusBar.setText', ['missing', 'x']), /Undeclared/);

  host.frame = {};
  host.port = { postMessage: (message) => sent.push(message) };
  host.registered.add('open');
  host.run('open', {
    path: 'Case.tagdoc',
    selection: 'selected text',
    uri: 'tagline://note/Case.tagdoc',
  });
  assert.deepEqual(sent.at(-1), {
    type: 'command',
    command: 'open',
    context: {
      path: 'Case.tagdoc',
      selection: 'selected text',
      uri: 'tagline://note/Case.tagdoc',
    },
  });
  assert.throws(
    () => host.run('open', { path: 'x.tagdoc', selection: 'x'.repeat(9000) }),
    /8,192 bytes/
  );
  assert.throws(() => host.run('missing'), /not registered/);
});

test('extension vault creation and UI navigation enforce permissions and URL safety', async () => {
  const { ExtensionHost } = await import('../src/lib/extensions/extensions.js');
  const calls = [];
  const host = new ExtensionHost(
    { id: 'test-extension', name: 'Test', permissions: ['ui', 'vault:write'] },
    '',
    {
      create: (path, content) => {
        calls.push(['create', path, content]);
        return 'Note 1.tagdoc';
      },
      openNote: (id, path) => {
        calls.push(['open', id, path]);
        return true;
      },
      openExternal: (name, url) => {
        calls.push(['external', name, url]);
        return true;
      },
    }
  );
  const document = tagdoc('text');
  assert.equal(await host.handle('vault.create', ['Note.tagdoc', document]), 'Note 1.tagdoc');
  await host.handle('ui.openNote', ['Note 1.tagdoc']);
  await host.handle('ui.openExternal', ['https://example.com/']);
  assert.deepEqual(calls, [
    ['create', 'Note.tagdoc', document],
    ['open', 'test-extension', 'Note 1.tagdoc'],
    ['external', 'Test', 'https://example.com/'],
  ]);
  await assert.rejects(host.handle('ui.openExternal', ['http://example.com']), /HTTPS/);
  await assert.rejects(host.handle('ui.openExternal', ['https://user@example.com']), /credentials/);
  await assert.rejects(host.handle('vault.create', ['x'.repeat(1001), 'text']), /1000/);
  const denied = new ExtensionHost({ id: 'denied', permissions: [] }, '', {});
  await assert.rejects(denied.handle('vault.create', ['a.tagdoc', document]), /Permission/);
  await assert.rejects(denied.handle('ui.openNote', ['a.tagdoc']), /Permission/);
  await assert.rejects(denied.handle('ui.openExternal', ['https://example.com']), /Permission/);
});
