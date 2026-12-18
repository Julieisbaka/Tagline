const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { tagdoc, heading, paragraph, text } = require('./helpers/tagdoc.cjs');

test('extension worker accepts host messages only through its private port', async () => {
  const sandbox = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'extension-sandbox.html'),
    'utf8'
  );
  const start = sandbox.indexOf('    const workerMain = () => {');
  const end = sandbox.indexOf("\n    addEventListener('message', (event) => {", start);
  assert.ok(start !== -1 && end !== -1);
  const listeners = new Map();
  const sent = [];
  const context = vm.createContext({
    addEventListener(type, listener, options) {
      listeners.set(type, { listener, once: options?.once });
    },
    postMessage: (message) => sent.push(message),
    setInterval() {},
  });
  vm.runInContext(
    `(${sandbox
      .slice(start, end)
      .trim()
      .replace(/^const workerMain = /, '')
      .replace(/;$/, '')})();`,
    context
  );
  const dispatch = async (type, event) => {
    const entry = listeners.get(type);
    if (!entry) {
      return;
    }
    if (entry.once) {
      listeners.delete(type);
    }
    await entry.listener(event);
  };
  const port = {
    start() {
      this.started = true;
    },
  };
  await dispatch('message', { origin: '', source: null, ports: [port] });
  assert.equal(port.started, true);
  await dispatch('message', { data: { type: 'start', source: 'globalThis.forged = true' } });
  assert.equal(context.forged, undefined);
  await port.onmessage({
    origin: '',
    data: {
      type: 'start',
      limits: { extensionPendingCalls: 5 },
      source: `tagline.commands.register('demo', () => { globalThis.commandCalls = (globalThis.commandCalls || 0) + 1; });
        tagline.storage.get('key').then(value => { globalThis.storageValue = value; });`,
    },
  });
  assert.equal(sent.at(-1).type, 'ready');
  const storageCall = sent.find((message) => message.method === 'storage.get');
  assert.ok(storageCall);
  await dispatch('message', { data: { type: 'command', command: 'demo' } });
  await dispatch('message', { data: { type: 'result', id: storageCall.id, value: 'forged' } });
  assert.equal(context.commandCalls, undefined);
  assert.equal(context.storageValue, undefined);
  await port.onmessage({ data: { type: 'command', command: 'demo' }, origin: '' });
  await port.onmessage({
    data: { type: 'result', id: storageCall.id, value: 'trusted' },
    origin: '',
  });
  await Promise.resolve();
  assert.equal(context.commandCalls, 1);
  assert.equal(context.storageValue, 'trusted');
});

test('selected-file operations require the saved files grant', async () => {
  const { ExtensionHost } = await import('../src/lib/extensions/extensions.js');
  const bridge = {
    chooseFile: async (id, options) => ({ id, options }),
    saveFile: async (id, options, content) => ({ id, options, content }),
  };
  const manifest = { id: 'example', permissions: ['files'] };
  const allowed = new ExtensionHost(manifest, '', bridge, undefined, false, ['files']);
  const denied = new ExtensionHost(manifest, '', bridge, undefined, false, []);
  const options = { title: 'Choose', extensions: ['txt'] };
  assert.deepEqual(await allowed.handle('files.choose', [options]), { id: 'example', options });
  assert.deepEqual(await allowed.handle('files.save', [options, 'text']), {
    id: 'example',
    options,
    content: 'text',
  });
  await assert.rejects(denied.handle('files.choose', [options]), /not allowed/);
  await assert.rejects(denied.handle('files.save', [options, 'text']), /not allowed/);
});

test('extension capabilities validate selection, command, helper, event and UI contracts', async (t) => {
  const { ExtensionHost } = await import('../src/lib/extensions/extensions.js');
  const { registerLanguages } = await import('../src/lib/i18n/localization.js');
  const spanishManifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../extensions/tagline-spanish/manifest.json'), 'utf8')
  );
  registerLanguages(spanishManifest.contributes.languages);
  t.after(() => registerLanguages([]));
  const {
    applicationEvents,
    createEventBus,
    extensionHelper,
    pathHelper,
    markdownToText,
    requirePayload,
  } = await import('../src/lib/extensions/extensionCapabilities.js');
  const cardMarkdown = '#### Climate impact\n\n**Smith 2024**\n\n==The impact is significant.==';
  const source = JSON.stringify({
    type: 'tagline-document',
    version: 1,
    metadata: {},
    content: {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Climate' }] },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Evidence', marks: [{ type: 'highlight' }] }],
        },
      ],
    },
  });
  assert.equal(extensionHelper('helpers.document.parse', [source]).type, 'tagline-document');
  assert.equal(extensionHelper('helpers.document.text', [source]), 'Climate\nEvidence');
  assert.equal(extensionHelper('helpers.document.outline', [source])[0].text, 'Climate');
  assert.equal(extensionHelper('helpers.document.spokenText', [source, 'evidence']), 'Evidence');
  assert.equal(extensionHelper('helpers.document.stats', [source]).highlighted, 1);
  const filled = extensionHelper('helpers.templates.fillDocument', [source, 'Case']);
  assert.equal(JSON.parse(filled).type, 'tagline-document');
  assert.throws(() => extensionHelper('helpers.document.parse', ['{}']), /document type/i);
  const documentHost = new ExtensionHost({ permissions: [] }, '', {});
  assert.equal(await documentHost.handle('helpers.document.text', [source]), 'Climate\nEvidence');
  const templateHost = new ExtensionHost({ permissions: ['vault:read'] }, '', {
    list: async () => ['Templates/Case.tagdoc', 'Templates/Old.md', 'Other/Case.tagdoc'],
    read: async (path) => path,
  });
  assert.deepEqual(await templateHost.handle('helpers.templates.list', ['Templates']), [
    'Templates/Case.tagdoc',
  ]);
  assert.equal(
    await templateHost.handle('helpers.templates.read', ['Templates/Case.tagdoc']),
    'Templates/Case.tagdoc'
  );
  await assert.rejects(
    templateHost.handle('helpers.templates.read', ['Templates/Old.md']),
    /Templates must be Tagline document files/
  );
  await assert.rejects(
    documentHost.handle('helpers.templates.read', ['Templates/Case.tagdoc']),
    /Permission/
  );
  assert.equal(extensionHelper('helpers.markdown.slugify', ['Climate Impact']), 'climate-impact');
  assert.equal(extensionHelper('helpers.countdown.remainingAt', [20_000, 10_000]), 10);
  assert.equal(extensionHelper('helpers.language.system', [['es-MX', 'en']]), 'es');
  assert.equal(extensionHelper('helpers.language.initial', ['invalid', ['es-MX']]), 'es');
  assert.equal(extensionHelper('helpers.keybindings.valid', ['Mod+Shift+K']), true);
  assert.equal(extensionHelper('helpers.keybindings.valid', ['not-a-shortcut']), false);
  assert.equal(extensionHelper('helpers.keybindings.display', ['Mod+K', 'darwin']), 'Cmd+K');
  assert.deepEqual(extensionHelper('helpers.layout.normalizeRibbon', [['search'], [], []]), [
    'search',
  ]);
  assert.deepEqual(
    extensionHelper('helpers.layout.moveRibbon', [['search', 'graph'], 'graph', 'search']),
    ['graph', 'search']
  );
  assert.deepEqual(
    extensionHelper('helpers.layout.normalizeWorkspace', [
      ['cards'],
      [{ id: 'cards' }, { id: 'words' }],
    ]),
    ['cards']
  );
  assert.deepEqual(
    extensionHelper('helpers.layout.moveWorkspace', [['cards', 'words'], 'words', 'cards']),
    ['words', 'cards']
  );
  assert.deepEqual(extensionHelper('helpers.vault.extractLinks', ['[[Evidence]]']), ['Evidence']);
  assert.equal(
    extensionHelper('helpers.vault.resolveLink', ['Evidence', ['Evidence.md']]),
    'Evidence.md'
  );
  assert.deepEqual(extensionHelper('helpers.vault.outline', ['# Evidence']), [
    { level: 1, text: 'Evidence', line: 0 },
  ]);
  assert.throws(
    () =>
      extensionHelper('helpers.flowCells.copy', [
        [['cell']],
        { top: 0, bottom: 100_000, left: 0, right: 0 },
      ]),
    /bounds/
  );
  assert.throws(
    () =>
      extensionHelper('helpers.layout.normalizeRibbon', [
        [],
        new Array(1001).fill({ id: 'ext:a.b' }),
        [],
      ]),
    /1,000/
  );
  assert.equal(
    await new ExtensionHost({ permissions: [] }, '', {}).handle('helpers.language.system', [
      ['es-MX'],
    ]),
    'es'
  );
  await assert.rejects(
    new ExtensionHost({ permissions: [] }, '', {}).handle('helpers.markdownToText', ['text']),
    /Unknown/
  );
  assert.deepEqual(extensionHelper('helpers.markdown.outline', [`# Case\n${cardMarkdown}`]), [
    { level: 1, text: 'Case', line: 0 },
    { level: 4, text: 'Climate impact', line: 1 },
  ]);
  assert.deepEqual(extensionHelper('helpers.markdown.extractLinks', ['[[Evidence]]']), [
    'Evidence',
  ]);
  const metadata = '---\ntitle: Speech\n---\n# Speech';
  assert.deepEqual(
    await new ExtensionHost({ permissions: [] }, '', {}).handle('helpers.markdown.frontmatter', [
      metadata,
    ]),
    { data: { title: 'Speech' }, body: '# Speech', prefix: '---\ntitle: Speech\n---\n' }
  );
  assert.equal(markdownToText(metadata), 'Speech');
  assert.throws(
    () => extensionHelper('helpers.markdown.frontmatter', ['---\nbroken: [\n---']),
    /Invalid YAML/
  );
  assert.equal(
    extensionHelper('helpers.markdown.resolveLink', ['Evidence', ['Evidence.md']]),
    'Evidence.md'
  );
  assert.equal(extensionHelper('helpers.cards.getAt', [cardMarkdown, 24]).title, 'Climate impact');
  assert.equal(
    extensionHelper('helpers.cards.spokenEvidence', [cardMarkdown]),
    'The impact is significant.\nSmith 2024'
  );
  assert.equal(extensionHelper('helpers.cards.stats', [cardMarkdown]).cards, 1);
  assert.equal(extensionHelper('helpers.cards.formatDuration', [90]), '1:30');
  assert.equal(
    extensionHelper('helpers.citations.create', [
      { author: 'Smith', year: '2024', title: 'A claim' },
    ]),
    '**Smith 2024** — "A claim"'
  );
  const extracted = extensionHelper('helpers.citations.extract', ['**Smith 2024** — "Study"']);
  assert.deepEqual(extracted.citation, {
    author: 'Smith',
    year: '2024',
    title: 'Study',
    publication: '',
    url: '',
    accessed: '',
  });
  assert.deepEqual(extracted.uncertainFields, []);
  assert.equal(typeof extracted.fieldConfidence, 'object');
  assert.equal(
    extensionHelper('helpers.citations.extract', [
      '**Smith 2024** — [article][source]',
      { source: { href: 'https://example.com/a' } },
    ]).citation.url,
    'https://example.com/a'
  );
  assert.equal(extensionHelper('helpers.citations.isValidIsbn', ['978-0-201-89683-1']), true);
  assert.equal(extensionHelper('helpers.citations.isValidIsbn', ['978-0-201-89683-2']), false);
  assert.equal(extensionHelper('helpers.citations.expandTwoDigitYear', [24, 2026]), 2024);
  assert.equal(extensionHelper('helpers.citations.expandTwoDigitYear', [27, 2026]), 1927);
  assert.throws(
    () => extensionHelper('helpers.citations.expandTwoDigitYear', [100]),
    /Year must be/
  );
  assert.throws(
    () => extensionHelper('helpers.citations.extract', ['**Smith 2024**', []]),
    /References/
  );
  assert.throws(
    () =>
      extensionHelper('helpers.citations.extract', ['**Smith 2024**', { source: { href: 42 } }]),
    /href/
  );
  assert.equal(extensionHelper('helpers.search.fuzzyScore', ['deb', 'debate']), 999.4);
  assert.equal(extensionHelper('helpers.templates.fill', ['{{title}}', 'Case']), 'Case');
  assert.equal(
    extensionHelper('helpers.templates.fill', [
      '{{path}}\n{{properties}}\n{{content}}',
      'Case',
      { path: 'Cards/Case.md', content: '---\ntitle: Case\n---\n# Case' },
    ]),
    'Cards/Case.md\ntitle: Case\n\n# Case'
  );
  for (const context of [null, [], 'bad', { path: 42 }, { content: false }]) {
    assert.throws(
      () => extensionHelper('helpers.templates.fill', ['', 'Case', context]),
      /Template context|Path|Content/
    );
  }
  assert.ok(extensionHelper('helpers.speech.analyze', ['A short speech.']).spokenWords > 0);
  assert.ok(extensionHelper('helpers.speech.estimate', ['A short speech.', 250]).seconds > 0);
  assert.throws(
    () =>
      extensionHelper('helpers.speech.readingSeconds', [
        { weightedSyllables: 10 },
        250,
        { articulation: NaN, pauses: 1 },
      ]),
    /profile/
  );
  assert.throws(
    () =>
      extensionHelper('helpers.speech.assess', [
        { syllables: 1, weightedSyllables: 1, spokenWords: 1, sentences: 1 },
        0,
      ]),
    /Speaking rate/
  );
  assert.throws(() => extensionHelper('helpers.cards.getAt', [cardMarkdown, -1]), /Offset/);
  assert.throws(() => extensionHelper('helpers.speech.estimate', ['words', 0]), /Speaking rate/);
  const calls = [];
  const sent = [];
  const manifest = {
    id: 'capabilities',
    name: 'Capabilities',
    permissions: ['editor', 'events', 'network', 'ui', 'vault:read', 'editor:active-note'],
    contributes: { commands: [], panels: [{ id: 'status', title: 'Status' }], webviews: [] },
  };
  const host = new ExtensionHost(manifest, '', {
    setSelection: (range) => {
      calls.push(range);
      return true;
    },
    getTiptapSnapshot: () => ({ doc: { type: 'doc' }, selection: { from: 1, to: 1 } }),
    runTiptapCommand: (...args) => {
      calls.push(args);
      return true;
    },
    cancelAuthorization: (id) => {
      calls.push(id);
      return true;
    },
    updateSurface: (...args) => calls.push(args.slice(1)),
  });
  host.frame = { contentWindow: {} };
  host.port = { postMessage: (message) => sent.push(message), close() {} };
  assert.equal(await host.handle('editor.setSelection', [{ from: 0, to: 3 }]), true);
  for (const range of [{ from: -1, to: 2 }, { from: 3, to: 2 }, { from: 1.5, to: 2 }, null]) {
    await assert.rejects(host.handle('editor.setSelection', [range]), /Selection/);
  }
  assert.equal((await host.handle('editor.getTiptapSnapshot', [])).doc.type, 'doc');
  await host.handle('editor.runTiptapCommand', ['toggleHeading', { level: 4 }]);
  await host.handle('editor.runTiptapCommand', [
    'insertTable',
    { rows: 3, cols: 2, withHeaderRow: true },
  ]);
  assert.deepEqual(calls.at(-1), ['insertTable', { rows: 3, cols: 2, withHeaderRow: true }]);
  assert.equal(await host.handle('network.cancelAuthorization', []), true);
  assert.equal(calls.at(-1), manifest.id);
  await assert.rejects(host.handle('editor.runTiptapCommand', ['setContent']), /Unsupported/);
  await assert.rejects(
    host.handle('editor.runTiptapCommand', ['toggleHeading', { level: 9 }]),
    /Heading/
  );
  await assert.rejects(
    host.handle('editor.runTiptapCommand', ['toggleBold', { arbitrary: true }]),
    /options/
  );
  await assert.rejects(
    host.handle('editor.runTiptapCommand', [
      'insertTable',
      { rows: 3, cols: 2, withHeaderRow: true, extra: true },
    ]),
    /Table options/
  );
  await assert.rejects(
    host.handle('editor.runTiptapCommand', [
      'insertTable',
      { rows: 21, cols: 2, withHeaderRow: true },
    ]),
    /Table options/
  );
  const watch = await host.handle('events.subscribe', ['ext.capabilities.ready']);
  await host.handle('events.emit', ['ext.capabilities.ready', { count: 1 }]);
  assert.deepEqual(sent.at(-1).event, { count: 1 });
  await host.handle('events.unsubscribe', [watch]);
  const count = sent.length;
  applicationEvents.emit('ext.capabilities.ready', {});
  assert.equal(sent.length, count);
  await assert.rejects(host.handle('events.emit', ['editor.ready', {}]), /namespaced/);
  await assert.rejects(host.handle('events.emit', ['ext.other.ready', {}]), /namespaced/);
  await assert.rejects(host.handle('events.subscribe', ['unknown.event']), /Unknown/);
  await host.handle('ui.setHtml', ['panels', 'status', '<p>Hello</p>']);
  await host.handle('ui.show', ['panels', 'status']);
  await assert.rejects(host.handle('ui.show', ['webviews', 'undeclared']), /Undeclared/);
  manifest.permissions = [];
  for (const [method, args] of [
    ['editor.setSelection', [{ from: 0, to: 0 }]],
    ['editor.getTiptapSnapshot', []],
    ['events.subscribe', ['editor.ready']],
    ['ui.show', ['panels', 'status']],
  ]) {
    await assert.rejects(host.handle(method, args), /Permission/);
  }
  manifest.permissions = ['events'];
  await assert.rejects(host.handle('events.subscribe', ['editor.ready']), /Permission "editor"/);
  assert.equal(pathHelper('join', ['Folder', '..', 'Note.md']), 'Note.md');
  assert.equal(pathHelper('basename', ['Folder\\Note.md']), 'Note.md');
  assert.equal(pathHelper('extname', ['.hidden']), '');
  assert.throws(() => pathHelper('normalize', ['../../secret']), /escapes/);
  assert.throws(() => pathHelper('normalize', ['C:\\secret']), /relative/);
  assert.equal(
    markdownToText('# Heading\n\n**Evidence** [source](https://example.com)'),
    'Heading\nEvidence source'
  );
  assert.doesNotThrow(() => requirePayload('x'.repeat(131070)));
  assert.throws(() => requirePayload('x'.repeat(131071)), /131,072 bytes/);
  assert.throws(() => requirePayload('🙂'.repeat(32768)), /131,072 bytes/);
  const bus = createEventBus();
  const payload = { nested: { value: 1 } };
  const stop = bus.on('test', (value) => {
    value.nested.value = 2;
  });
  bus.emit('test', payload);
  assert.equal(payload.nested.value, 1);
  assert.throws(() => bus.emit('test', 'x'.repeat(131071)), /131,072 bytes/);
  stop();
  await host.handle('events.subscribe', ['ext.capabilities.disposal']);
  const originalWindow = global.window;
  global.window = { removeEventListener() {} };
  host.frame.remove = () => {};
  try {
    host.dispose();
  } finally {
    global.window = originalWindow;
  }
  assert.equal(host.eventWatches.size, 0);
  assert.equal(host.surfaces.size, 0);
  applicationEvents.emit('ext.capabilities.disposal', {});
  assert.equal(sent.length, count);
});

test('dialog surface calls require declared IDs, HTML, and the ordinary UI grant', async () => {
  const { ExtensionHost } = await import('../src/lib/extensions/extensionHost.js');
  const calls = [];
  const manifest = {
    id: 'dialog-test',
    name: 'Dialog test',
    permissions: ['ui'],
    contributes: { commands: [], dialogs: [{ id: 'tools', title: 'Tools' }] },
  };
  const host = new ExtensionHost(manifest, '', {
    updateSurface: (...args) => calls.push(['update', ...args.slice(1)]),
    closeSurface: (...args) => calls.push(['close', ...args.slice(1)]),
    postSurfaceMessage: (...args) => calls.push(['message', ...args.slice(1)]),
  });
  await assert.rejects(host.handle('ui.show', ['dialogs', 'tools']), /Set contribution HTML/);
  await assert.rejects(host.handle('ui.setHtml', ['dialogs', 'other', '<p>No</p>']), /Undeclared/);
  await assert.rejects(host.handle('ui.setHtml', ['dialogs', 'tools', 'x'.repeat(200001)]), /HTML/);
  await host.handle('ui.setHtml', ['dialogs', 'tools', '<p>Tools</p>']);
  await host.handle('ui.show', ['dialogs', 'tools']);
  await host.handle('ui.postMessage', ['dialogs', 'tools', { ready: true }]);
  await host.handle('ui.close', ['dialogs', 'tools']);
  assert.deepEqual(calls, [
    ['update', 'dialogs', 'tools', '<p>Tools</p>', false],
    ['update', 'dialogs', 'tools', '<p>Tools</p>', true],
    ['message', 'dialogs', 'tools', { ready: true }],
    ['close', 'dialogs', 'tools'],
  ]);
  manifest.permissions = [];
  for (const [method, value] of [
    ['setHtml', '<p>No</p>'],
    ['show'],
    ['close'],
    ['postMessage', {}],
  ]) {
    await assert.rejects(host.handle(`ui.${method}`, ['dialogs', 'tools', value]), /Permission/);
  }
});

test('utility helpers expose cards, checkup, search, themes and reject unbounded input', async () => {
  const { extensionHelper } = await import('../src/lib/extensions/extensionCapabilities.js');
  const cardMarkdown = '#### Climate impact\n\n**Smith 2024** — "Study", https://example.com/a\n';
  const detected = extensionHelper('helpers.cards.detect', [cardMarkdown]);
  assert.equal(detected.length, 1);
  assert.equal(detected[0].title, 'Climate impact');
  assert.equal(
    extensionHelper('helpers.cards.containsEvidence', [cardMarkdown, 'Climate impact']),
    true
  );

  assert.deepEqual(extensionHelper('helpers.checkup.fields', []), [
    'author',
    'year',
    'title',
    'publication',
    'url',
    'accessed',
  ]);
  assert.equal(extensionHelper('helpers.checkup.normalize', [{}]).staleYears, 5);
  const document = tagdoc([
    {
      type: 'card',
      content: [
        heading('Climate impact', 4),
        {
          type: 'citation',
          attrs: { author: 'Smith', year: '2024', url: 'https://example.com/a' },
          content: [text('Smith 2024')],
        },
        paragraph('Evidence'),
      ],
    },
  ]);
  const cards = extensionHelper('helpers.checkup.scan', [{ 'a.tagdoc': document }]);
  assert.equal(cards.length, 1);
  assert.deepEqual(extensionHelper('helpers.checkup.citedUrls', [cards]), [
    'https://example.com/a',
  ]);
  const issues = extensionHelper('helpers.checkup.audit', [
    cards,
    { checks: { stale: false, links: false } },
    '2026-01-01',
  ]);
  assert.ok(issues.some((issue) => issue.kind === 'missing_fields'));
  assert.deepEqual(extensionHelper('helpers.checkup.linkIssues', [cards, {}]), []);
  assert.deepEqual(extensionHelper('helpers.checkup.sourceIssues', [cards, {}]), []);

  const metadata = extensionHelper('helpers.frontmatter.read', ['---\nname: Test\n---\nBody']);
  assert.equal(metadata.data.name, 'Test');
  assert.ok(metadata.body.includes('Body'));

  const bindings = extensionHelper('helpers.keybindings.all', []);
  assert.ok(Array.isArray(bindings) && bindings.length > 0);
  assert.equal(extensionHelper('helpers.keybindings.binding', [bindings[0].id]), bindings[0].key);
  assert.equal(typeof extensionHelper('helpers.keybindings.reserved', ['Mod+S']), 'boolean');
  const event = { key: 's', code: 'KeyS', ctrlKey: true };
  const shortcut = extensionHelper('helpers.keybindings.event', [event, 'win32']);
  assert.equal(shortcut, 'Mod+S');
  assert.equal(extensionHelper('helpers.keybindings.matches', [event, shortcut, 'win32']), true);
  assert.equal(extensionHelper('helpers.keybindings.editor', ['Mod+B']), 'Mod-b');
  const originalWindow = global.window;
  global.window = { api: { platform: 'win32' } };
  let conflict;
  try {
    conflict = extensionHelper('helpers.keybindings.conflict', [bindings[0].id, 'Mod+Shift+Z']);
  } finally {
    global.window = originalWindow;
  }
  assert.ok(conflict === null || typeof conflict === 'object');

  assert.equal(extensionHelper('helpers.language.languages', []).en, 'English');
  assert.ok(Array.isArray(extensionHelper('helpers.nli.templates', [])));
  assert.ok(Array.isArray(extensionHelper('helpers.layout.ribbonItems', [])));
  assert.ok(Array.isArray(extensionHelper('helpers.layout.defaultRibbonItems', [])));
  assert.ok(Array.isArray(extensionHelper('helpers.layout.fileActions', [])));
  assert.ok(Array.isArray(extensionHelper('helpers.layout.statusItems', [])));

  const parsed = extensionHelper('helpers.search.parse', ['tag:#climate "carbon tax"']);
  assert.deepEqual(parsed.tags, ['climate']);
  assert.deepEqual(parsed.phrases, ['carbon tax']);
  assert.deepEqual(
    Object.keys(
      extensionHelper('helpers.search.filter', [
        {
          'a.tagdoc': tagdoc('carbon tax policy', { tags: ['climate'] }),
          'b.tagdoc': tagdoc('other'),
          'c.txt': 'carbon tax',
        },
        { tags: { climate: ['a.tagdoc'] } },
        'tag:#climate "carbon tax"',
      ])
    ),
    ['a.tagdoc']
  );
  assert.equal(
    extensionHelper('helpers.search.vault', [
      { 'a.tagdoc': tagdoc('carbon tax policy') },
      { tags: {} },
      'carbon',
    ]).length,
    1
  );
  assert.ok(
    Array.isArray(extensionHelper('helpers.search.excerpt', ['carbon tax policy', ['carbon']]))
  );
  assert.ok(
    Array.isArray(
      extensionHelper('helpers.search.mergeHybrid', [
        [{ path: 'a.tagdoc', matches: [] }],
        [{ path: 'b.tagdoc', position: 1, text: 'x', score: 1 }],
        10,
      ])
    )
  );
  assert.equal(extensionHelper('helpers.search.candidateLimit', []), 1000);

  const builtin = extensionHelper('helpers.themes.builtin', []);
  assert.ok(Array.isArray(builtin) && builtin.length > 0);
  assert.ok(Array.isArray(extensionHelper('helpers.themes.colorTokens', [])));
  assert.equal(extensionHelper('helpers.themes.validate', [builtin[0]]).name, builtin[0].name);
  assert.equal(
    extensionHelper('helpers.themes.resolveSettings', [builtin[0], {}]).name,
    builtin[0].name
  );
  assert.equal(extensionHelper('helpers.themes.get', ['dark']).name, builtin[0].name);
  assert.ok(Array.isArray(extensionHelper('helpers.themes.extensionThemes', [])));

  assert.equal(extensionHelper('helpers.vault.isJson', ['a.json']), true);
  assert.equal(extensionHelper('helpers.vault.isJson', ['a.tagdoc']), false);
  const emptyCanvas = extensionHelper('helpers.canvas.empty', []);
  assert.equal(typeof emptyCanvas, 'string');
  assert.ok(Array.isArray(JSON.parse(emptyCanvas).nodes));

  assert.throws(() => extensionHelper('helpers.cards.detect', ['x'.repeat(100_001)]), /100,?000/);
  assert.throws(
    () => extensionHelper('helpers.keybindings.event', [{ key: 's' }, 'plan9']),
    /platform/i
  );
  assert.throws(() => extensionHelper('helpers.checkup.citedUrls', ['cards']), /array/i);
  assert.throws(() => extensionHelper('helpers.search.filter', [{}, {}, 'x']), /index|tags/i);
  assert.throws(() => extensionHelper('helpers.themes.validate', [{}]), /theme|version|name/i);
});

test('UI contributions require permission, declarations, a script and bounded unique identifiers', () => {
  const { validateManifest } = require('../electron/extensions.cjs');
  const manifest = {
    manifestVersion: 1,
    id: 'ui-test',
    name: 'UI Test',
    version: '1',
    main: 'main.js',
    permissions: ['ui'],
    contributes: {
      panels: [{ id: 'panel', title: 'Panel' }],
      webviews: [{ id: 'details', title: 'Details' }],
    },
  };
  const root = path.join(__dirname, 'fixture');
  assert.equal(validateManifest(manifest, root).contributes.panels[0].id, 'panel');
  assert.throws(() => validateManifest({ ...manifest, permissions: [] }, root), /ui permission/);
  assert.throws(() => validateManifest({ ...manifest, main: undefined }, root), /main script/);
  assert.throws(
    () =>
      validateManifest({ ...manifest, contributes: { panels: [{ title: 'Missing ID' }] } }, root),
    /unique id/
  );
  assert.throws(
    () =>
      validateManifest(
        { ...manifest, contributes: { panels: Array(11).fill({ id: 'panel', title: 'Panel' }) } },
        root
      ),
    /at most 10/
  );
});

test('extension settings have validated types, bounds, defaults and scoped storage', async (t) => {
  const { validateSettingDefinitions, validateSettingValue } =
    await import('../electron/extensionSettings.mjs');
  const { ExtensionHost } = await import('../src/lib/extensions/extensions.js');
  const { clearExtensionData, resetExtensionSettings } =
    await import('../src/lib/extensions/extensionSettings.js');
  const settings = [
    { id: 'enabled', title: 'Enabled', type: 'boolean', default: true },
    { id: 'limit', title: 'Limit', type: 'number', min: 1, max: 5, default: 3 },
    { id: 'label', title: 'Label', type: 'string', maxLength: 10, default: 'note' },
    { id: 'mode', title: 'Mode', type: 'string', enum: ['brief', 'full'], default: 'brief' },
  ];
  assert.deepEqual(validateSettingDefinitions(settings), settings);
  for (const invalid of [
    null,
    [settings[0], settings[0]],
    [{ ...settings[0], id: undefined }],
    [{ ...settings[0], default: 'true' }],
    [{ ...settings[1], min: 6 }],
    [{ ...settings[2], maxLength: 0 }],
    [{ ...settings[3], enum: ['brief', 'brief'] }],
    [{ ...settings[0], max: 5 }],
    Array(33).fill(settings[0]),
  ]) {
    assert.throws(() => validateSettingDefinitions(invalid));
  }
  for (const [index, value] of [
    [0, 1],
    [1, NaN],
    [1, 6],
    [2, 'x'.repeat(11)],
    [3, 'other'],
  ]) {
    assert.throws(() => validateSettingValue(settings[index], value), /Invalid value/);
  }
  const original = { localStorage: global.localStorage, window: global.window };
  const storage = new Map();
  global.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  global.window = { dispatchEvent() {} };
  t.after(() => {
    global.localStorage = original.localStorage;
    global.window = original.window;
  });
  const manifest = { id: 'typed', permissions: [], contributes: { settings } };
  const host = new ExtensionHost(manifest, '', {});
  await assert.rejects(host.handle('settings.get', ['enabled']), /Permission/);
  await assert.rejects(host.handle('settings.set', ['enabled', false]), /Permission/);
  manifest.permissions.push('settings');
  assert.equal(await host.handle('settings.get', ['enabled']), true);
  const denied = new ExtensionHost(manifest, '', {}, undefined, false, []);
  await assert.rejects(denied.handle('settings.get', ['enabled']), /not allowed/);
  await host.handle('settings.set', ['enabled', false]);
  assert.equal(await host.handle('settings.get', ['enabled']), false);
  await assert.rejects(host.handle('settings.set', ['limit', '4']), /Invalid value/);
  await assert.rejects(host.handle('settings.get', ['theme']), /not declared/);
  const other = new ExtensionHost({ ...manifest, id: 'other' }, '', {});
  assert.equal(await other.handle('settings.get', ['enabled']), true);
  storage.set('tagline-extension-settings:typed', '{invalid');
  assert.equal(
    await host.handle('settings.get', ['enabled']),
    true,
    'malformed settings reset to defaults'
  );
  assert.equal(
    storage.has('tagline-extension-settings:typed'),
    false,
    'only the corrupt entry is removed'
  );
  resetExtensionSettings(manifest);
  assert.equal(await host.handle('settings.get', ['enabled']), true);
  storage.set('tagline-extension-settings:typed', '{"enabled":false}');
  storage.set('tagline-extension:typed', '{"private":"value"}');
  clearExtensionData(manifest);
  assert.equal(storage.has('tagline-extension-settings:typed'), false);
  assert.equal(storage.has('tagline-extension:typed'), false);
});

test('extension secret values use the encrypted storage bridge', async (t) => {
  const { ExtensionHost } = await import('../src/lib/extensions/extensions.js');
  const original = global.localStorage;
  global.localStorage = {
    getItem: () => assert.fail('Extension storage must not read localStorage.'),
    removeItem: () => assert.fail('Extension storage must not clear localStorage.'),
    setItem: () => assert.fail('Extension storage must not write to localStorage.'),
  };
  t.after(() => {
    global.localStorage = original;
  });
  let persisted = { existing: 'stored' };
  const calls = [];
  const messages = [];
  const host = new ExtensionHost({ id: 'secure', permissions: ['secrets'], contributes: {} }, '', {
    secret: async () => 'private token',
    extensionStorage: async (_id, action, key, value) => {
      calls.push([action, key, value]);
      if (action === 'get') {
        return persisted;
      }
      if (action === 'replace') {
        persisted = value;
      }
      if (action === 'set') {
        if (value === null || value === undefined) {
          delete persisted[key];
        } else {
          persisted[key] = value;
        }
      }
      return true;
    },
  });
  host.frame = { contentWindow: { postMessage: () => assert.fail('Replies must use the port.') } };
  host.port = { postMessage: (message) => messages.push(message) };
  assert.equal(await host.handle('storage.get', ['existing']), 'stored');
  const secret = await host.handle('secrets.get', ['token']);
  await host.handle('storage.set', ['token', secret]);
  assert.deepEqual(persisted, { existing: 'stored', token: 'private token' });
  assert.deepEqual(
    calls.map(([action]) => action),
    ['get', 'set']
  );
  await host.onMessage({
    data: { type: 'call', id: 1, method: 'secrets.get', args: ['token'] },
  });
  assert.deepEqual(messages, [{ type: 'result', id: 1, value: 'private token' }]);
});

test('active-note events are path-only, separately permissioned, bounded and disposable', async (t) => {
  const { ExtensionHost } = await import('../src/lib/extensions/extensions.js');
  const manifest = { id: 'events', permissions: ['editor'], contributes: { commands: [] } };
  const callbacks = new Set();
  const bridge = {
    watchActiveNote: (listener) => {
      callbacks.add(listener);
      return () => callbacks.delete(listener);
    },
  };
  const host = new ExtensionHost(manifest, '', bridge);
  const messages = [];
  host.frame = { contentWindow: {}, remove() {} };
  host.port = { postMessage: (message) => messages.push(message), close() {} };
  await assert.rejects(host.handle('editor.watchActiveNote', []), /editor:active-note/);
  manifest.permissions = ['editor:active-note'];
  await assert.rejects(host.handle('editor.getActiveNote', []), /Permission "editor"/);
  const id = await host.handle('editor.watchActiveNote', []);
  callbacks.forEach((callback) =>
    callback({ path: 'Card.tagdoc', content: 'not exposed', selection: 'private' })
  );
  callbacks.forEach((callback) => callback({ path: null }));
  assert.deepEqual(messages, [
    { type: 'active-note-event', id, event: { path: 'Card.tagdoc' } },
    { type: 'active-note-event', id, event: { path: null } },
  ]);
  assert.equal(await host.handle('editor.unwatchActiveNote', [id]), true);
  assert.equal(callbacks.size, 0);
  for (let i = 0; i < 32; i++) {
    await host.handle('editor.watchActiveNote', []);
  }
  await assert.rejects(host.handle('editor.watchActiveNote', []), /32 active-note/);
  const original = global.window;
  global.window = { removeEventListener() {} };
  t.after(() => {
    global.window = original;
  });
  host.dispose();
  assert.equal(callbacks.size, 0);
});

test('extension IPC rejects calls outside the application main frame before dispatch', async () => {
  const { registerExtensions } = require('../electron/extensions.cjs');
  const handlers = new Map();
  const trustedEvent = {};
  registerExtensions({
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    assertMainFrameSender: (event) => {
      if (event !== trustedEvent) {
        throw new Error('Not the application main frame.');
      }
    },
    app: { getPath: () => assert.fail('Unexpected filesystem access') },
    readConfig: () => assert.fail('Unexpected configuration read'),
    writeConfig: () => assert.fail('Unexpected configuration write'),
  });
  const extensionHandlers = [...handlers].filter(([name]) => name.startsWith('extensions:'));
  for (const name of ['list', 'setEnabled', 'setPermissions', 'uninstall', 'readFile']) {
    assert.ok(handlers.has(`extensions:${name}`));
  }
  for (const [name, handler] of extensionHandlers) {
    await assert.rejects(handler({}), /Not the application main frame/, name);
  }
  for (const name of ['customization:get', 'customization:set']) {
    assert.ok(handlers.has(name));
    await assert.rejects(
      handlers.get(name)({}, { extensionCommands: 49 }),
      /Not the application main frame/,
      name
    );
  }
  assert.equal(await handlers.get('extensions:oauthCancel')(trustedEvent, 'example'), true);
});

test('platform: settings and event permission changes require a fresh manifest review', async () => {
  const fsAsync = require('node:fs/promises');
  const { registerExtensions, validateManifest } = require('../electron/extensions.cjs');
  const root = await fsAsync.mkdtemp(path.join(require('node:os').tmpdir(), 'tagline-review-'));
  try {
    const folder = path.join(root, 'extensions', 'review');
    await fsAsync.mkdir(folder, { recursive: true });
    const manifest = {
      manifestVersion: 1,
      id: 'review',
      name: 'Review',
      version: '1',
      main: 'main.js',
      permissions: ['settings', 'editor:active-note'],
      contributes: { settings: [{ id: 'label', title: 'Label', type: 'string', default: 'x' }] },
    };
    assert.throws(
      () => validateManifest({ ...manifest, permissions: [] }, folder),
      /requires the settings permission/
    );
    const file = path.join(folder, 'manifest.json');
    await fsAsync.writeFile(file, JSON.stringify(manifest));
    await fsAsync.writeFile(path.join(folder, 'main.js'), 'void 0;');
    let config = { enabledExtensions: ['review'] };
    const handlers = {};
    registerExtensions({
      assertMainFrameSender: () => {},
      app: { getPath: () => root },
      shell: {},
      ipcMain: {
        handle: (name, fn) => {
          handlers[name] = fn;
        },
      },
      readConfig: () => config,
      writeConfig: (patch) => {
        config = { ...config, ...patch };
      },
    });
    const [item] = await handlers['extensions:list']();
    assert.match(item.reviewToken, /^[a-f0-9]{64}$/);
    assert.equal(Object.hasOwn(item, 'root'), false);
    assert.equal(item.enabled, false);
    assert.equal(item.reviewRequired, true);
    assert.deepEqual(item.allowedPermissions, manifest.permissions);
    await assert.rejects(
      handlers['extensions:setPermissions'](null, 'review', ['vault:write'], item.reviewToken),
      /permissions changed/
    );
    await handlers['extensions:setPermissions'](
      null,
      'review',
      ['editor:active-note'],
      item.reviewToken
    );
    assert.deepEqual((await handlers['extensions:list']())[0].allowedPermissions, [
      'editor:active-note',
    ]);
    await assert.rejects(handlers['extensions:load'](null, 'review'), /disabled/);
    await assert.rejects(
      handlers['extensions:setEnabled'](null, 'review', true),
      /Reload and review/
    );
    await handlers['extensions:setEnabled'](null, 'review', true, item.reviewToken);
    assert.equal(
      (await handlers['extensions:list']()).find((extension) => extension.id === item.id).enabled,
      true
    );
    const firstLoad = await handlers['extensions:load'](null, 'review');
    assert.equal(firstLoad.firstInstall, true);
    const retry = await handlers['extensions:load'](null, 'review');
    assert.notEqual(retry.installToken, firstLoad.installToken);
    // Both tokens remain valid; either can complete the install (concurrent-load safety).
    await handlers['extensions:completeInstall'](null, 'review', firstLoad.installToken);
    assert.deepEqual(config.initializedExtensions, ['review']);
    await assert.rejects(
      handlers['extensions:completeInstall'](null, 'review', firstLoad.installToken),
      /Stale/
    );
    assert.equal((await handlers['extensions:load'](null, 'review')).firstInstall, false);
    manifest.contributes.settings[0].default = 'changed';
    await fsAsync.writeFile(file, JSON.stringify(manifest));
    assert.equal((await handlers['extensions:list']())[0].reviewRequired, true);
    await assert.rejects(
      handlers['extensions:setEnabled'](null, 'review', true, item.reviewToken),
      /Reload and review/
    );
    const [changed] = await handlers['extensions:list']();
    await handlers['extensions:setEnabled'](null, 'review', true, changed.reviewToken);
    assert.equal((await handlers['extensions:load'](null, 'review')).source, 'void 0;');
    assert.equal(
      (await handlers['extensions:load'](null, 'review')).installToken,
      null,
      'manifest updates do not repeat successful setup'
    );
    manifest.permissions.push('vault:write');
    await fsAsync.writeFile(file, JSON.stringify(manifest));
    const updated = (await handlers['extensions:list']())[0];
    assert.equal(updated.enabled, false);
    assert.deepEqual(updated.allowedPermissions, ['editor:active-note']);
  } finally {
    await fsAsync.rm(root, { recursive: true, force: true });
  }
});

test('platform: bundled plugins use extension lifecycle, permissions and protected identities', async () => {
  const fs = require('node:fs/promises');
  const { registerExtensions } = require('../electron/extensions.cjs');
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'tagline-core-'));
  try {
    const appPath = path.join(root, 'app');
    const profile = path.join(root, 'profile');
    const source = path.resolve(__dirname, '../extensions/scholarly-search');
    const bundled = path.join(appPath, 'extensions', 'scholarly-search');
    await fs.mkdir(path.dirname(bundled), { recursive: true });
    await fs.cp(source, bundled, { recursive: true });
    let config = {};
    const handlers = {};
    registerExtensions({
      assertMainFrameSender: () => {},
      app: { getPath: () => profile, getAppPath: () => appPath },
      ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
      readConfig: () => config,
      writeConfig: (patch) => {
        config = { ...config, ...patch };
      },
    });
    let item = (await handlers['extensions:list']()).find(
      (extension) => extension.id === 'scholarly-search'
    );
    assert.equal(item.id, 'scholarly-search');
    assert.equal(item.core, true);
    assert.equal(item.enabled, true);
    assert.equal(item.reviewRequired, false);
    assert.match(
      (await handlers['extensions:load'](null, item.id)).source,
      /tagline\.network\.fetch/
    );
    await assert.rejects(
      handlers['extensions:uninstall'](null, item.folder),
      /cannot be uninstalled/
    );
    await assert.rejects(handlers['extensions:installFolder'](null, source), /bundled core plugin/);
    await handlers['extensions:setPermissions'](
      null,
      item.id,
      ['ui', 'vault:write'],
      item.reviewToken
    );
    assert.deepEqual(
      (await handlers['extensions:list']()).find((extension) => extension.id === item.id)
        .allowedPermissions,
      ['ui', 'vault:write']
    );
    await assert.rejects(
      handlers['extensions:networkFetch'](null, item.id, 'https://api.crossref.org/works'),
      /Network permission/
    );
    await handlers['extensions:setEnabled'](null, item.id, false);
    assert.equal(config.corePluginEnabled[item.id], false);
    assert.equal(
      (await handlers['extensions:list']()).find((extension) => extension.id === item.id).enabled,
      false
    );
    await assert.rejects(handlers['extensions:load'](null, item.id), /disabled/);
    await handlers['extensions:setEnabled'](null, item.id, true, item.reviewToken);
    assert.equal(config.corePluginEnabled[item.id], true);
    assert.deepEqual(config.enabledExtensions, []);
    const manifestFile = path.join(bundled, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    manifest.networkHosts.push('example.com');
    await fs.writeFile(manifestFile, JSON.stringify(manifest));
    item = (await handlers['extensions:list']()).find((extension) => extension.id === item.id);
    assert.equal(item.enabled, false);
    assert.equal(item.reviewRequired, true);
    await assert.rejects(
      handlers['extensions:setEnabled'](null, item.id, true),
      /Reload and review/
    );
    await handlers['extensions:setEnabled'](null, item.id, true, item.reviewToken);
    assert.equal(
      (await handlers['extensions:list']()).find((extension) => extension.id === item.id).enabled,
      true
    );
    const duplicate = path.join(profile, 'extensions', 'copy');
    await fs.mkdir(duplicate, { recursive: true });
    await fs.writeFile(path.join(duplicate, 'manifest.json'), JSON.stringify(manifest));
    const entries = await handlers['extensions:list']();
    assert.equal(entries.filter((entry) => entry.id === 'scholarly-search').length, 1);
    assert.match(entries.find((entry) => entry.folder === 'copy').error, /Duplicate extension id/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('platform: bundled language catalogs load with bounded translation keys', async () => {
  const fs = require('node:fs/promises');
  const { registerExtensions } = require('../electron/extensions.cjs');
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'tagline-languages-'));
  try {
    const appPath = path.join(root, 'app');
    const extensions = path.join(appPath, 'extensions');
    await fs.mkdir(extensions, { recursive: true });
    for (const folder of ['scholarly-search', 'tagline-spanish', 'migrator']) {
      await fs.cp(path.resolve(__dirname, '../extensions', folder), path.join(extensions, folder), {
        recursive: true,
      });
    }
    const handlers = {};
    registerExtensions({
      assertMainFrameSender: () => {},
      app: { getPath: () => path.join(root, 'profile'), getAppPath: () => appPath },
      ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
      readConfig: () => ({}),
      writeConfig: () => {},
    });
    const items = await handlers['extensions:list']();
    for (const [id, locale] of [['tagline-spanish', 'es']]) {
      assert.equal(items.find((item) => item.id === id).enabled, true);
      const { translations } = await handlers['extensions:load'](null, id);
      assert.deepEqual(translations[locale], require(`../extensions/${id}/${locale}.json`));
    }
    const catalog = path.join(extensions, 'tagline-spanish', 'es.json');
    await fs.writeFile(catalog, JSON.stringify({ ['x'.repeat(512)]: 'valid' }));
    assert.equal(
      (await handlers['extensions:load'](null, 'tagline-spanish')).translations.es['x'.repeat(512)],
      'valid'
    );
    await fs.writeFile(catalog, JSON.stringify({ ['x'.repeat(513)]: 'invalid' }));
    await assert.rejects(
      handlers['extensions:load'](null, 'tagline-spanish'),
      /Invalid es translation catalog/
    );
    await fs.writeFile(catalog, '{"__proto__":"invalid"}');
    await assert.rejects(
      handlers['extensions:load'](null, 'tagline-spanish'),
      /Invalid es translation catalog/
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('extension scans cache manifests by modification time and size', async () => {
  const fsAsync = require('node:fs/promises');
  const { registerExtensions } = require('../electron/extensions.cjs');
  const root = await fsAsync.mkdtemp(
    path.join(require('node:os').tmpdir(), 'tagline-manifest-cache-')
  );
  const originalReadFile = fsAsync.readFile;
  const manifestReads = new Map();
  let configReads = 0;
  let config = {};
  try {
    const files = ['first', 'second'].map((name) =>
      path.join(root, 'extensions', name, 'manifest.json')
    );
    for (const [index, file] of files.entries()) {
      await fsAsync.mkdir(path.dirname(file), { recursive: true });
      await fsAsync.writeFile(
        file,
        JSON.stringify({
          manifestVersion: 1,
          id: `cache-${index}`,
          name: 'Review',
          version: '1',
        })
      );
    }
    fsAsync.readFile = function (file, ...args) {
      const full = path.resolve(String(file));
      if (files.includes(full)) {
        manifestReads.set(full, (manifestReads.get(full) || 0) + 1);
      }
      return originalReadFile.call(this, file, ...args);
    };
    const handlers = {};
    registerExtensions({
      assertMainFrameSender: () => {},
      app: { getPath: () => root },
      shell: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      readConfig: () => {
        configReads++;
        return config;
      },
      writeConfig: (patch) => {
        config = { ...config, ...patch };
      },
    });

    await handlers['extensions:list']();
    assert.deepEqual([...manifestReads.values()], [1, 1]);
    assert.equal(configReads, 1, 'scan reads configuration once for all entries');
    await handlers['extensions:list']();
    assert.deepEqual([...manifestReads.values()], [1, 1], 'unchanged manifests use the cache');
    assert.equal(configReads, 2);

    const first = files[0];
    const firstStat = await fsAsync.stat(first);
    const fixedTime = new Date(firstStat.mtimeMs + 10_000);
    await fsAsync.writeFile(
      first,
      JSON.stringify({
        manifestVersion: 1,
        id: 'cache-0',
        name: 'Rivals',
        version: '1',
      })
    );
    await fsAsync.utimes(first, fixedTime, fixedTime);
    assert.equal((await handlers['extensions:list']())[0].name, 'Rivals');
    assert.deepEqual([...manifestReads.values()], [2, 1], 'mtime changes invalidate the entry');

    const changedStat = await fsAsync.stat(first);
    await fsAsync.writeFile(
      first,
      JSON.stringify({
        manifestVersion: 1,
        id: 'cache-0',
        name: 'Changed',
        version: '1',
      })
    );
    await fsAsync.utimes(first, changedStat.mtime, changedStat.mtime);
    assert.equal((await handlers['extensions:list']())[0].name, 'Changed');
    assert.deepEqual([...manifestReads.values()], [3, 1], 'size changes invalidate the entry');

    const updatedLimits = await handlers['customization:set'](null, { extensionCommands: 49 });
    assert.equal(updatedLimits.extensionCommands, 49);
    assert.deepEqual(await handlers['customization:get'](), updatedLimits);
    await handlers['extensions:list']();
    assert.deepEqual([...manifestReads.values()], [4, 2], 'limit changes clear validation results');
  } finally {
    fsAsync.readFile = originalReadFile;
    await fsAsync.rm(root, { recursive: true, force: true });
  }
});

test('platform: extensions can be uninstalled and their saved grants are cleared', async () => {
  const fsAsync = require('node:fs/promises');
  const { registerExtensions } = require('../electron/extensions.cjs');
  const root = await fsAsync.mkdtemp(path.join(require('node:os').tmpdir(), 'tagline-uninstall-'));
  try {
    const folder = path.join(root, 'extensions', 'remove-me');
    await fsAsync.mkdir(folder, { recursive: true });
    await fsAsync.writeFile(
      path.join(folder, 'manifest.json'),
      JSON.stringify({
        manifestVersion: 1,
        id: 'remove-me',
        name: 'Remove Me',
        version: '1',
        permissions: ['editor'],
      })
    );
    let config = {
      enabledExtensions: ['remove-me'],
      extensionReviews: { 'remove-me': 'review' },
      extensionPermissions: { 'remove-me': ['editor'] },
      initializedExtensions: ['remove-me'],
    };
    const handlers = {};
    registerExtensions({
      assertMainFrameSender: () => {},
      app: { getPath: () => root },
      shell: {},
      ipcMain: {
        handle: (name, fn) => {
          handlers[name] = fn;
        },
      },
      readConfig: () => config,
      writeConfig: (patch) => {
        config = { ...config, ...patch };
      },
    });
    const secretFile = path.join(root, 'extension-secrets', 'remove-me.bin');
    await fsAsync.mkdir(path.dirname(secretFile), { recursive: true });
    await fsAsync.writeFile(secretFile, 'encrypted extension secret');
    await handlers['extensions:uninstall'](null, 'remove-me');
    await assert.rejects(fsAsync.stat(folder), { code: 'ENOENT' });
    await assert.rejects(fsAsync.stat(secretFile), { code: 'ENOENT' });
    assert.deepEqual(config.enabledExtensions, []);
    assert.deepEqual(config.extensionReviews, {});
    assert.deepEqual(config.extensionPermissions, {});
    assert.deepEqual(config.initializedExtensions, []);
    await assert.rejects(handlers['extensions:uninstall'](null, '../remove-me'), /Invalid/);
  } finally {
    await fsAsync.rm(root, { recursive: true, force: true });
  }
});

test('extension vault mutation and watch APIs enforce permissions and clean up subscriptions', async () => {
  const { ExtensionHost } = await import('../src/lib/extensions/extensions.js');
  const manifest = { id: 'test', name: 'Test', permissions: [], contributes: { commands: [] } };
  let subscriptions = 0;
  let migrationsRun = 0;
  const bridge = {
    append: async () => 'Card.tagdoc',
    delete: async () => true,
    rename: async () => 'Renamed.tagdoc',
    flush: async () => true,
    stagedSnapshot: async () => {
      migrationsRun++;
      return true;
    },
    compareAndSwap: async () => false,
    watch: () => {
      subscriptions++;
      return () => {
        subscriptions--;
      };
    },
  };
  const host = new ExtensionHost(manifest, '', bridge);
  const calls = [
    ['vault.append', ['Card.tagdoc', 'text']],
    ['vault.delete', ['Card.tagdoc']],
    ['vault.rename', ['Card.tagdoc', 'Renamed.tagdoc']],
    ['vault.flush', []],
    ['vault.stagedSnapshot', []],
    ['vault.compareAndSwap', ['Card.tagdoc', tagdoc('old'), tagdoc('new')]],
    ['vault.watch', []],
  ];
  for (const [method, args] of calls) {
    await assert.rejects(host.handle(method, args), /Permission/);
  }
  manifest.permissions = ['vault:write'];
  await assert.rejects(host.handle('vault.append', ['Card.tagdoc', 'text']), /vault:read/);
  await assert.rejects(
    host.handle('vault.compareAndSwap', ['Card.tagdoc', tagdoc('old'), tagdoc('new')]),
    /vault:read/
  );
  manifest.permissions.push('vault:read');
  for (const [method, args] of calls.slice(0, -1)) {
    await host.handle(method, args);
  }
  assert.equal(migrationsRun, 1);
  await assert.rejects(
    host.handle('vault.compareAndSwap', ['Card.tagdoc', null, tagdoc('new')]),
    /Expected content/
  );
  const id = await host.handle('vault.watch', []);
  assert.equal(subscriptions, 1);
  assert.equal(await host.handle('vault.unwatch', [id]), true);
  assert.equal(await host.handle('vault.unwatch', [id]), false);
  for (let i = 0; i < 32; i++) {
    await host.handle('vault.watch', []);
  }
  await assert.rejects(host.handle('vault.watch', []), /32 vault watches/);
  // Disposal's DOM listener removal is tested in the Electron suite; check its subscription cleanup here.
  const original = global.window;
  global.window = { removeEventListener() {} };
  try {
    host.dispose();
  } finally {
    global.window = original;
  }
  assert.equal(subscriptions, 0);
});

test('ordinary extensions stage changes with saved grants and never execute migrations.js', async (t) => {
  const { migrations } = require('../electron/vaultMigrations.cjs');
  const fsAsync = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const { registerExtensions } = require('../electron/extensions.cjs');
  const { validateManifest, reviewSignature } = require('../electron/extensions/manifest.cjs');
  const root = await fsAsync.mkdtemp(path.join(os.tmpdir(), 'tagline-ext-migrations-'));
  t.after(() => fsAsync.rm(root, { recursive: true, force: true }));
  const appPath = path.join(root, 'app');
  const folder = path.join(appPath, 'extensions', 'migrate-test');
  await fsAsync.mkdir(folder, { recursive: true });
  const manifest = {
    manifestVersion: 1,
    id: 'migrate-test',
    name: 'Migrate Test',
    version: '1.0.0',
    main: 'main.js',
    permissions: ['vault:read', 'vault:write'],
  };
  await fsAsync.writeFile(path.join(folder, 'manifest.json'), JSON.stringify(manifest));
  await fsAsync.writeFile(path.join(folder, 'main.js'), '');
  await fsAsync.writeFile(
    path.join(folder, 'migrations.js'),
    'throw new Error("Must never execute");'
  );
  const vault = path.join(root, 'Vault');
  await fsAsync.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fsAsync.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: migrations.length })
  );
  let config = {
    enabledExtensions: ['migrate-test'],
    extensionReviews: {
      'migrate-test': reviewSignature(validateManifest(manifest, folder)),
    },
  };
  const handlers = {};
  let dialogs = 0;
  registerExtensions({
    assertMainFrameSender: () => {},
    app: { getPath: () => appPath, getAppPath: () => appPath },
    ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
    readConfig: () => config,
    writeConfig: (patch) => (config = { ...config, ...patch }),
    dialog: {
      showMessageBox: async () => {
        dialogs++;
        return { response: 0 };
      },
    },
    getVaultRoot: () => vault,
    getWindow: () => null,
  });

  config.enabledExtensions = [];
  await assert.rejects(
    handlers['extensions:stagedSnapshot'](null, 'migrate-test'),
    /no longer enabled/
  );
  config.enabledExtensions = ['migrate-test'];
  config.extensionPermissions = { 'migrate-test': [] };
  await assert.rejects(
    handlers['extensions:stagedSnapshot'](null, 'migrate-test'),
    /vault:read permission/
  );
  delete config.extensionPermissions;
  const snapshot = await handlers['extensions:stagedSnapshot'](null, 'migrate-test');
  const request = {
    token: snapshot.token,
    title: 'Convert notes',
    description: 'Adds a converted note.',
    changes: [{ path: 'Converted.txt', base64: Buffer.from('Converted\n').toString('base64') }],
  };
  config.extensionPermissions = { 'migrate-test': ['vault:read'] };
  await assert.rejects(
    handlers['extensions:applyStagedChanges'](null, 'migrate-test', request),
    /vault:write permission/
  );
  delete config.extensionPermissions;
  assert.equal(
    (await handlers['extensions:applyStagedChanges'](null, 'migrate-test', request)).canceled,
    false
  );
  assert.equal(dialogs, 2);
  assert.equal(handlers['extensions:migrateVault'], undefined);
  assert.equal(await fsAsync.readFile(path.join(vault, 'Converted.txt'), 'utf8'), 'Converted\n');
  assert.deepEqual(
    JSON.parse(await fsAsync.readFile(path.join(vault, '.tagline', 'vault.json'), 'utf8')),
    { version: migrations.length }
  );
});
