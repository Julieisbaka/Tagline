if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-extensions-',
    rootEnv: 'TAGLINE_EXTENSIONS_ROOT',
  });
  return;
}

const { app, dialog, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const DEMO = `
let invalidInstallRejected = false, duplicateInstallRejected = false;
try { tagline.onInstall(null); } catch (error) { invalidInstallRejected = error.message.includes('function'); }
tagline.onInstall(async () => {
  await tagline.storage.set('installRuns', ((await tagline.storage.get('installRuns')) || 0) + 1);
  await tagline.webviews.setHtml('details', '<h2>Extension setup complete</h2>');
  await tagline.webviews.show('details');
  await tagline.storage.set('installComplete', true);
});
try { tagline.onInstall(() => {}); } catch (error) { duplicateInstallRejected = error.message.includes('Only one'); }
tagline.commands.register('capabilities', async () => {
  let lateInstallRejected = false;
  try { tagline.onInstall(() => {}); } catch (error) { lateInstallRejected = error.message.includes('initialization'); }
  await tagline.storage.set('installRegistration', { invalidInstallRejected, duplicateInstallRejected, lateInstallRejected });
  const response = await tagline.network.fetch('https://api.example.com/data', { method: 'PATCH', body: 'test', responseType: 'json' });
  const saved = await tagline.network.fetchToFile('https://api.example.com/data', 'network-smoke.bin');
  await tagline.storage.set('networkCheck', { body: response.body, path: saved.path, bytes: saved.bytes });
  const disposables = tagline.helpers.createDisposables();
  disposables.add(await tagline.events.on('ext.demo.check', payload => tagline.storage.set('eventCheck', payload)));
  disposables.add(await tagline.events.on('editor.selectionChanged', payload => tagline.storage.set('selectionEvent', payload)));
  await tagline.events.emit('ext.demo.check', { passed: true });
  const snapshot = await tagline.editor.tiptap.getSnapshot();
  if (snapshot.doc.type !== 'doc') throw new Error('Missing Tiptap document');
  await tagline.editor.setSelection({ from: 1, to: 3 });
  await tagline.editor.tiptap.runCommand('toggleBold');
  await tagline.storage.set('selectionCheck', (await tagline.editor.tiptap.getSnapshot()).selection);
  await tagline.storage.set('helperCheck', await tagline.helpers.path.join('Folder', '..', 'Card.tagdoc'));
  await tagline.storage.set('tagdocHelperCheck', await tagline.helpers.vault.isTagDocument('Card.tagdoc'));
  const documentSource = JSON.stringify({ type: 'tagline-document', version: 1, metadata: {}, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Structured evidence' }] }] } });
  await tagline.storage.set('documentHelperCheck', await tagline.helpers.document.text(documentSource));
  await tagline.storage.set('textCheck', await tagline.helpers.markdown.toText('**Evidence**'));
  await tagline.storage.set('helperLibraryCheck', {
    slug: await tagline.helpers.markdown.slugify('Climate Impact'),
    outline: await tagline.helpers.markdown.outline('# Case\\n\\n#### Card'),
    links: await tagline.helpers.markdown.extractLinks('[[Card]]'),
    card: await tagline.helpers.cards.getAt('#### Card\\n\\n==Evidence==', 10),
    speech: (await tagline.helpers.speech.estimate('Evidence matters.')).spokenWords,
    duration: await tagline.helpers.cards.formatDuration(90),
    citation: await tagline.helpers.citations.create({ author: 'Smith', year: '2024', title: 'A claim' }),
    citationExtract: (await tagline.helpers.citations.extract('**Smith 2024** — "Study"')).citation.year,
    isbnValid: await tagline.helpers.citations.isValidIsbn('978-0-201-89683-1'),
    isbnInvalid: await tagline.helpers.citations.isValidIsbn('978-0-201-89683-2'),
    expandedYear: await tagline.helpers.citations.expandTwoDigitYear(24, 2026),
    score: await tagline.helpers.search.fuzzyScore('deb', 'debate'),
    template: await tagline.helpers.templates.fill('{{title}}', 'Case'),
    secondsRemaining: await tagline.helpers.countdown.remainingAt(20_000, 10_000),
    language: await tagline.helpers.language.initial('invalid', ['es-MX']),
    shortcut: await tagline.helpers.keybindings.display('Mod+K', 'win32'),
    validShortcut: await tagline.helpers.keybindings.valid('Mod+Shift+K'),
    ribbon: await tagline.helpers.layout.moveRibbon(['search', 'graph'], 'graph', 'search'),
    workspace: await tagline.helpers.layout.normalizeWorkspace(['cards'], [{ id: 'cards' }, { id: 'words' }]),
    date: await tagline.helpers.calendar.dateValue('2024-01-02'),
    flowCells: await tagline.helpers.flowCells.parse('a\\tb'),
    folders: await tagline.helpers.folders.paths([{ type: 'folder', path: 'Evidence', children: [] }]),
    frontmatter: (await tagline.helpers.frontmatter.split('---\\ntitle: Speech\\n---\\n# Speech')).body,
    vaultLinks: await tagline.helpers.vault.extractLinks('[[Card]]'),
    vaultOutline: await tagline.helpers.vault.outline('# Case'),
    premise: await tagline.helpers.nli.premise('**Evidence**'),
    canvasLink: await tagline.helpers.canvas.resolveLink('[[Round.flow|Round]]', ['Round.flow']),
    suggestions: await tagline.helpers.canvas.suggestFiles(['Card.tagdoc', 'Round.flow'], 'Card'),
    canvasId: await tagline.helpers.canvas.createId(),
    moved: await tagline.helpers.canvas.moveNodes({nodes:[],edges:[]}, [], 20, 10),
  });
  tagline.panels.onMessage('status', async payload => {
    if (payload.ready) await tagline.panels.postMessage('status', { reply: true });
    else if (payload.uiReport) await tagline.storage.set('uiReport', payload.uiReport);
    else await tagline.storage.set('panelCheck', payload);
  });
  tagline.webviews.onMessage('details', payload => tagline.storage.set('webviewCheck', payload));
  await tagline.panels.setHtml('status', '<p>Panel</p><script>' +
    'const report = () => taglineWebview.postMessage({uiReport:{ theme:taglineWebview.getTheme(), button:getComputedStyle(document.querySelector("button")).backgroundColor, selection:getComputedStyle(document.body,"::selection").backgroundColor, selectionText:getComputedStyle(document.body,"::selection").color, labels:[...document.querySelectorAll("label")].map(label=>({name:label.textContent,associated:label.control?.id===label.htmlFor})), notice:document.querySelector(".tl-notice").getAttribute("role") }});' +
    'document.body.append(taglineUI.card({title:"Theme-aware tools",children:[' +
    'taglineUI.field({label:"Find evidence",description:"Filename match",value:"Climate"}),' +
    'taglineUI.select({label:"Side",value:"aff",options:[{label:"Affirmative",value:"aff"},{label:"Negative",value:"neg"}]}),' +
    'taglineUI.toggle({label:"Enabled",checked:true,onChange:value=>taglineWebview.postMessage({toggle:value})}),' +
    'taglineUI.notice({text:"Ready"}),' +
    'taglineUI.button({label:"Save",variant:"primary",onClick:()=>taglineWebview.postMessage({button:true})})]}));' +
    'taglineWebview.onThemeChange(report); report();' +
    'taglineWebview.onMessage(payload => {if(payload.inspect)report();else taglineWebview.postMessage(payload)}); taglineWebview.postMessage({ready:true});</script>');
  await tagline.panels.show('status');
  await tagline.webviews.setHtml('details', '<p>Details</p><script>(async () => { let blocked = false; try { await fetch("https://example.com"); } catch { blocked = true; } taglineWebview.postMessage({ready:true, networkBlocked:blocked, api:typeof window.api}); })();</script>');
  await tagline.webviews.show('details');
  await disposables.dispose();
});
tagline.commands.register('source-selection', async () => {
  const note = await tagline.editor.getActiveNote();
  if (note.kind !== 'tagdoc' || note.mode !== 'edit') throw new Error('Expected JSON source mode');
  let rejected = false;
  try { await tagline.editor.setSelection({ from: 0, to: 4 }); }
  catch (error) { rejected = error.message.includes('visual mode'); }
  await tagline.storage.set('sourceSelectionRejected', rejected);
});
tagline.commands.register('document-apis', async () => {
  const active = await tagline.editor.getActiveNote();
  await tagline.storage.set('documentKind', { kind: active.kind, editorKind: active.editorKind, selection: active.selectionRange });
  const flow = await tagline.flow.read('Round.flow');
  await tagline.flow.write('Round.flow', await tagline.helpers.flow.setCell(flow, 0, 0, 0, 'Extension evidence'));
  const canvas = await tagline.helpers.canvas.parse('{"nodes":[],"edges":[]}');
  canvas.nodes.push(await tagline.helpers.canvas.createNode('text', 0));
  canvas.nodes[0].text = 'Extension canvas';
  await tagline.canvas.write('Map.canvas', canvas);
  await tagline.vault.flush();
  await tagline.storage.set('documentCheck', (await tagline.canvas.read('Map.canvas')).nodes[0].text);
});
tagline.commands.register('stamp', async () => {
  const note = await tagline.editor.getActiveNote();
  await tagline.editor.insertText('Stamped ' + note.path);
});
tagline.commands.register('index', async () => {
  try {
    const files = await tagline.vault.list();
    const card = await tagline.vault.read('Card.tagdoc');
    if (!(await tagline.helpers.vault.isTagDocument('Card.tagdoc'))) throw new Error('Tagdoc helper failed');
    const legacy = await tagline.vault.read('Legacy.md');
    if (!legacy.includes('Legacy content')) throw new Error('Legacy Markdown should remain readable');
    const index = JSON.stringify({ type: 'tagline-document', version: 1, metadata: {}, content: {
      type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: files.join(', ') + ' ' + card.length }] }]
    }});
    await tagline.vault.write('Index.tagdoc', index);
    await tagline.storage.set('runs', ((await tagline.storage.get('runs')) || 0) + 1);
    tagline.notify('Indexed ' + files.length + ' files, run ' + await tagline.storage.get('runs'));
  } catch (error) {
    await tagline.storage.set('indexError', error.message);
    throw error;
  }
});
tagline.commands.register('escape', async () => {
  const report = [typeof globalThis.api, typeof require];
  try { localStorage.getItem('x'); report.push('storage'); } catch { report.push('no-storage'); }
  try { parent.document.title; report.push('dom'); } catch { report.push('no-dom'); }
  try { await fetch('https://example.com'); report.push('network'); } catch { report.push('no-network'); }
  report.push(typeof Worker, typeof SharedWorker);
  tagline.notify(report.join(','));
});
tagline.commands.register('spin', () => { while (true) {} });
tagline.commands.register('flood', () => {
  for (let i = 0; i < 300; i++) postMessage({ type: 'error', message: 'flood' });
});
tagline.commands.register('pending', async () => {
  const results = await Promise.allSettled(Array.from({ length: 33 }, () => tagline.storage.get('runs')));
  tagline.notify('Rejected ' + results.filter((item) => item.status === 'rejected').length + ' excess calls');
});
tagline.commands.register('vault-apis', async () => {
  const events = [];
  const stop = await tagline.vault.watch(event => events.push(event));
  const makeDocument = text => JSON.stringify({ type: 'tagline-document', version: 1, metadata: {},
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }});
  const documentText = content => JSON.parse(content).content.content.map(node =>
    (node.content || []).map(child => child.text || '').join('')).join('');
  const file = await tagline.vault.write('Operations.tagdoc', makeDocument('start'));
  await Promise.all([tagline.vault.append(file, '-a'), tagline.vault.append(file, '-b')]);
  const before = await tagline.vault.read(file);
  if (documentText(before) !== 'start-a-b') throw new Error('Concurrent appends lost content: ' + before);
  const swapped = await Promise.all([
    tagline.vault.compareAndSwap(file, before, makeDocument('winner')),
    tagline.vault.compareAndSwap(file, before, makeDocument('loser')),
  ]);
  if (String(swapped) !== 'true,false') throw new Error('CAS did not reject stale content');
  if (documentText(await tagline.vault.read(file)) !== 'winner') throw new Error('CAS lost the winning content');
  await tagline.vault.flush();
  await tagline.vault.write('Operation Links.tagdoc', JSON.stringify({ type: 'tagline-document', version: 1,
    metadata: {}, content: { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'wikiLink', attrs: { target: 'Operations.tagdoc' } }
    ] }] } }));
  const renamed = await tagline.vault.rename(file, 'Renamed Operations.tagdoc');
  if (renamed !== 'Renamed Operations.tagdoc') throw new Error('Rename returned wrong path');
  await tagline.vault.append(renamed, '-saved');
  await tagline.vault.flush();
  let markdownWriteRejected = false;
  try { await tagline.vault.write('Legacy.md', 'not allowed'); }
  catch (error) { markdownWriteRejected = error.message.includes('only write'); }
  if (!markdownWriteRejected) throw new Error('Markdown write was not rejected');
  let malformedJsonRejected = false;
  try { await tagline.vault.write('Renamed Operations.tagdoc', '{'); }
  catch (error) { malformedJsonRejected = error.message.includes('Invalid document JSON'); }
  if (!malformedJsonRejected) throw new Error('Malformed JSON write was not rejected');
  const expectedEvents = [['create', 'Operations.tagdoc'], ['change', 'Operations.tagdoc'],
    ['delete', 'Operations.tagdoc'], ['create', 'Renamed Operations.tagdoc']];
  const deadline = Date.now() + 5000;
  while (!expectedEvents.every(([type, path]) => events.some(event => event.type === type && event.path === path))) {
    if (Date.now() >= deadline) throw new Error('Vault watch events did not arrive');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  await tagline.storage.set('watchEvents', events);
  await stop();
  const count = events.length;
  await tagline.vault.write('Delete Me.tagdoc', makeDocument('temporary'));
  await tagline.vault.delete('Delete Me.tagdoc');
  await new Promise(resolve => setTimeout(resolve, 100));
  if (events.length !== count) throw new Error('Watch continued after unsubscribe');
  await tagline.storage.set('watchStopped', true);
  tagline.notify('Vault APIs passed');
});
tagline.commands.register('save-checks', async () => {
  const file = 'Renamed Operations.tagdoc';
  let rejected = false;
  try {
    await tagline.vault.write(file, JSON.stringify({ type: 'tagline-document', version: 1, metadata: {},
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'retry' }] }] } }));
  } catch (error) {
    if (!error.message.includes('Could not save')) throw error;
    rejected = true;
  }
  if (!rejected) throw new Error('Vault write hid a disk write failure');
  await tagline.vault.flush();
  await tagline.vault.write(file, JSON.stringify({ type: 'tagline-document', version: 1, metadata: {},
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'inflight-saved' }] }] } }));
  await new Promise(resolve => setTimeout(resolve, 500));
  await tagline.vault.flush();
  await tagline.storage.set('saveChecks', true);
});
`;

(async () => {
  const root = process.env.TAGLINE_EXTENSIONS_ROOT;
  if (!root) {
    throw new Error('Run through npm run test:smoke -- extensions.');
  }
  const profile = path.join(root, 'profile');
  const vault = path.join(root, 'vault');
  const https = require('node:https');
  const originalRequest = https.request;
  https.request = (url, options, respond) => {
    if (url.hostname !== 'api.example.com') {
      return originalRequest(url, options, respond);
    }
    const outgoing = new (require('node:events').EventEmitter)();
    outgoing.write = () => {};
    outgoing.end = () => {
      const response = require('node:stream').Readable.from([Buffer.from('{"ok":true}')]);
      Object.assign(response, { statusCode: 200, statusMessage: 'OK', headers: {} });
      respond(response);
      response.on('end', () => outgoing.emit('close'));
    };
    outgoing.destroy = (error) => {
      if (error) {
        process.nextTick(() => outgoing.emit('error', error));
      }
    };
    return outgoing;
  };
  const openedExternalUrls = [];
  shell.openExternal = async (url) => {
    openedExternalUrls.push(url);
  };
  const registryResponses = {
    'https://raw.githubusercontent.com/Julieisbaka/Tagline/main/extensions/registry.json': {
      version: 1,
      extensions: [
        { url: 'https://github.com/example/demo' },
        { url: 'https://github.com/example/word-count' },
        { url: 'https://github.com/Julieisbaka/Tagline/tree/main/extensions/scholarly-search' },
      ],
    },
    'https://raw.githubusercontent.com/example/demo/HEAD/manifest.json': {
      manifestVersion: 1,
      id: 'demo',
      name: 'Demo',
      version: '1.1.0',
      sourceUrl: 'https://github.com/example/demo',
    },
    'https://raw.githubusercontent.com/example/word-count/HEAD/manifest.json': {
      manifestVersion: 1,
      id: 'word-count',
      name: 'Word Count',
      version: '2.0.0',
      authors: ['Registry Author'],
      description: 'Counts words in notes.',
      permissions: ['vault:read'],
      sourceUrl: 'https://github.com/example/word-count',
    },
    'https://raw.githubusercontent.com/Julieisbaka/Tagline/main/extensions/scholarly-search/manifest.json':
      {
        manifestVersion: 1,
        id: 'scholarly-search',
        name: 'Scholarly Search',
        version: '2.0.0',
        sourceUrl: 'https://github.com/Julieisbaka/Tagline/tree/main/extensions/scholarly-search',
      },
  };
  const originalFetch = global.fetch;
  global.fetch = async (url, options) =>
    registryResponses[url]
      ? new Response(JSON.stringify(registryResponses[url]))
      : originalFetch(url, options);
  app.setPath('userData', profile);
  // The smoke test is launched as an Electron script rather than the application package.
  app.getAppPath = () => path.resolve(__dirname, '..');
  const ext = (id) => path.join(profile, 'extensions', id);
  await fs.mkdir(path.join(ext('demo'), 'themes'), { recursive: true });
  await fs.mkdir(ext('nosy'), { recursive: true });
  await fs.mkdir(vault, { recursive: true });
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  shell.trashItem = async (file) => fs.rm(file);
  let failSave = false;
  let slowSave = false;
  const originalWrite = fs.writeFile;
  fs.writeFile = async (file, ...args) => {
    if (
      file === path.join(vault, 'Renamed Operations.tagdoc') ||
      (path.dirname(file) === vault && path.basename(file).startsWith('.tagline-save-'))
    ) {
      if (failSave) {
        failSave = false;
        throw new Error('Simulated disk write failure');
      }
      if (slowSave) {
        await delay(700);
      }
    }
    return originalWrite(file, ...args);
  };
  await fs.writeFile(
    path.join(ext('demo'), 'manifest.json'),
    JSON.stringify({
      manifestVersion: 1,
      id: 'demo',
      name: 'Demo',
      version: '1.0.0',
      description: 'Smoke test extension',
      authors: ['First Author', 'Second Author'],
      sourceUrl: 'https://github.com/example/demo',
      main: 'main.js',
      permissions: ['editor', 'vault:read', 'vault:write', 'events', 'ui', 'network'],
      networkHosts: ['api.example.com'],
      contributes: {
        commands: [
          { id: 'stamp', title: 'Stamp note', key: 'Mod+Alt+K' },
          { id: 'index', title: 'Build index' },
          { id: 'escape', title: 'Try escaping', key: 'Mod+N' },
          { id: 'spin', title: 'Spin forever' },
          { id: 'flood', title: 'Flood messages' },
          { id: 'pending', title: 'Pending limit' },
          { id: 'vault-apis', title: 'Exercise vault APIs' },
          { id: 'save-checks', title: 'Exercise save failures and in-flight flush' },
          { id: 'capabilities', title: 'Exercise editor events and UI' },
          { id: 'source-selection', title: 'Set source selection' },
          { id: 'document-apis', title: 'Exercise document APIs' },
        ],
        ribbonItems: [
          { id: 'documents', title: 'Document tools', icon: 'canvas', command: 'document-apis' },
        ],
        panels: [{ id: 'status', title: 'Status' }],
        webviews: [{ id: 'details', title: 'Details' }],
        themes: ['themes/ocean.json'],
      },
    })
  );
  await fs.writeFile(path.join(ext('demo'), 'main.js'), DEMO);
  await fs.writeFile(
    path.join(ext('demo'), 'themes', 'ocean.json'),
    JSON.stringify({
      version: 1,
      name: 'Ocean',
      mode: 'dark',
      colors: { accent: '#12a4d9' },
      variables: { 'font-ui': 'monospace', 'editor-font-size': '21px', 'extension-token': '12px' },
      metadata: {
        author: 'Theme author',
        accessibility: {
          contrast: 'high',
          reducedMotion: true,
          notes: 'Test declaration, not certification.',
        },
      },
      settings: [
        {
          id: 'selection-color',
          title: 'Selection color',
          type: 'string',
          default: '#123456',
          variable: 'selection',
        },
        {
          id: 'reading-size',
          title: 'Reading size',
          type: 'number',
          default: 21,
          min: 12,
          max: 30,
          variable: 'editor-font-size',
          unit: 'px',
        },
      ],
    })
  );
  await fs.writeFile(
    path.join(ext('nosy'), 'manifest.json'),
    JSON.stringify({
      manifestVersion: 1,
      id: 'nosy',
      name: 'Nosy',
      version: '0.1.0',
      main: 'main.js',
      contributes: { commands: [{ id: 'peek', title: 'Peek' }] },
    })
  );
  await fs.writeFile(
    path.join(ext('nosy'), 'main.js'),
    `tagline.onInstall(async () => {
      const attempts = ((await tagline.storage.get('installAttempts')) || 0) + 1;
      await tagline.storage.set('installAttempts', attempts);
      let denied = false;
      try { await tagline.vault.list(); } catch (error) { denied = error.message.includes('Permission'); }
      if (!denied) throw new Error('Install hook bypassed permissions');
      await tagline.storage.set('installPermissionDenied', denied);
      if (attempts === 1) throw new Error('Retry first install setup');
    });
    tagline.commands.register('peek', async () => { await tagline.vault.list(); });`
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
            content: [
              { type: 'heading', attrs: { level: 4 }, content: [{ type: 'text', text: 'Card' }] },
              { type: 'paragraph', content: [{ type: 'text', text: 'Evidence.' }] },
            ],
          },
        ],
      },
    })
  );
  await fs.writeFile(path.join(vault, 'Legacy.md'), '# Legacy content\n');
  await fs.writeFile(
    path.join(vault, 'Round.flow'),
    JSON.stringify({ version: 1, sheets: [{ name: 'Case', columns: ['1AC'], rows: [['A']] }] })
  );
  const demoManifest = require('../electron/extensions.cjs').validateManifest(
    JSON.parse(await fs.readFile(path.join(ext('demo'), 'manifest.json'), 'utf8')),
    ext('demo')
  );
  const demoReview = require('../electron/extensions/manifest.cjs').reviewSignature(demoManifest);
  const nosyManifest = require('../electron/extensions.cjs').validateManifest(
    JSON.parse(await fs.readFile(path.join(ext('nosy'), 'manifest.json'), 'utf8')),
    ext('nosy')
  );
  const nosyReview = require('../electron/extensions/manifest.cjs').reviewSignature(nosyManifest);
  await fs.writeFile(
    path.join(profile, 'config.json'),
    JSON.stringify({
      modelAutoload: false,
      lastVault: vault,
      enabledExtensions: ['demo', 'nosy'],
      extensionReviews: { demo: demoReview, nosy: nosyReview },
    })
  );

  app.on('browser-window-created', (_event, win) => {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const wc = win.webContents;
      const js = (code) => wc.executeJavaScript(code);
      const escapeUnsafeJsString = (str) =>
        str.replace(/[<>/\u2028\u2029]/g, (ch) => {
          switch (ch) {
            case '<':
              return '\\u003C';
            case '>':
              return '\\u003E';
            case '/':
              return '\\u002F';
            case '\u2028':
              return '\\u2028';
            case '\u2029':
              return '\\u2029';
            default:
              return ch;
          }
        });
      const extensionStorage = (id) =>
        js(`window.api.extensionStorage(${escapeUnsafeJsString(JSON.stringify(id))}, 'get')`);
      const extensionStorageWait = (id, predicate) =>
        `(async () => { const data = await window.api.extensionStorage(${escapeUnsafeJsString(JSON.stringify(id))}, 'get'); return ${predicate}; })()`;
      wc.on('console-message', (event) => {
        if (event.level === 'error' || event.level === 'warning') {
          console.error('Renderer:', event.message);
        }
      });
      const { waitFor } = require('./helpers/wait.cjs');
      const wait = require('./helpers/wait.cjs').rendererWait(js);
      const toast = async (pattern) =>
        waitFor(
          () => js(`/${pattern}/.test(document.querySelector('.toast')?.textContent || '')`),
          {
            message: `Timed out: toast ${pattern}`,
            details: () => js("document.querySelector('.toast')?.textContent || 'no toast'"),
          }
        );
      const palette = async (label) => {
        for (let attempt = 0; attempt < 50; attempt++) {
          await js(
            `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: ${process.platform !== 'darwin'}, metaKey: ${process.platform === 'darwin'}, bubbles: true }))`
          );
          await wait(`!!document.querySelector('.palette input')`, 'palette');
          await js(`(() => { const input = document.querySelector('.palette input');
            const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            set.call(input, ${escapeUnsafeJsString(JSON.stringify(label))}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
          await delay(100);
          const found = await js(
            `[...document.querySelectorAll('.palette-list > *')].some((el) => el.textContent.includes(${escapeUnsafeJsString(JSON.stringify(label))}))`
          );
          await js(
            `document.querySelector('.palette input')?.dispatchEvent(new KeyboardEvent('keydown', { key: '${found ? 'Enter' : 'Escape'}', bubbles: true }))`
          );
          await delay(200);
          if (found) {
            return;
          }
        }
        throw new Error('Command never appeared: ' + label);
      };
      try {
        win.show({ focus: false });
        await wait("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await wait(
          "document.querySelector('.extension-webview-dialog')?.textContent.includes('Details')"
        );
        await js("document.querySelector('.extension-webview-dialog button').click()");
        await wait(extensionStorageWait('nosy', 'data?.installAttempts === 1'));
        await js("document.querySelector('.ribbon-settings-button').click()");
        await wait("!!document.querySelector('.settings')");
        await js("document.querySelector('[data-section=extensions]').click()");
        let installed = JSON.parse(await fs.readFile(path.join(profile, 'config.json'), 'utf8'));
        assert.equal(
          installed.initializedExtensions?.includes('nosy') || false,
          false,
          'failed setup does not mark installation complete'
        );
        assert.ok(installed.enabledExtensions.includes('nosy'), 'failed setup remains retryable');
        await wait(extensionStorageWait('demo', 'data?.installComplete === true'));
        await waitFor(
          async () => {
            const current = JSON.parse(
              await fs.readFile(path.join(profile, 'config.json'), 'utf8')
            );
            return current.initializedExtensions?.includes('demo');
          },
          { message: 'Timed out: demo first-install completion' }
        );
        await js(
          "[...document.querySelectorAll('.settings button')].find(el => el.textContent === 'Reload extensions').click()"
        );
        await wait(extensionStorageWait('nosy', 'data?.installAttempts === 2'));
        await wait(
          "document.querySelector('[data-extension=nosy]') && !document.querySelector('[data-extension=nosy]').textContent.includes('Retry first install setup')"
        );
        await js(
          "[...document.querySelectorAll('.settings button')].find(el => el.textContent === 'Done').click()"
        );
        await wait(
          `!!document.querySelector('iframe[data-extension="demo"]') && !!document.querySelector('iframe[data-extension="nosy"]') && !!document.querySelector('iframe[data-extension="scholarly-search"]')`,
          'extension frames'
        );
        assert.equal((await extensionStorage('demo')).installRuns, 1);
        const migratorCheck = await js(`(async () => {
          const loaded = await window.api.loadExtension('migrator');
          const frame = document.createElement('iframe');
          frame.setAttribute('sandbox', 'allow-scripts');
          frame.style.display = 'none';
          frame.src = new URL('extension-sandbox.html', document.baseURI).href;
          const channel = new MessageChannel();
          let timer;
          try {
            return await new Promise((resolve, reject) => {
              timer = setTimeout(() => reject(new Error('Migrator worker timed out')), 20000);
              let imported = false;
              channel.port1.onmessage = async ({data}) => {
                try {
                  if (data.type === 'failed' || data.type === 'error') throw new Error(data.message);
                  if (data.type === 'call') {
                    let value = true;
                    if (data.method === 'vault.stagedSnapshot') value = await window.api.extensionStagedSnapshot('migrator');
                    if (data.method === 'vault.applyStagedChanges') {
                      const changes = data.args[0].changes;
                      resolve({ imported, converted: changes.some(item => item.path === 'Legacy.tagdoc'),
                        original: changes.some(item => item.path.endsWith('/markdown-originals/Legacy.md')),
                        report: changes.some(item => item.path.endsWith('/markdown-to-json.json')) });
                      value = {canceled: true};
                    }
                    channel.port1.postMessage({type:'result',id:data.id,value});
                  } else if (data.type === 'ready') {
                    channel.port1.postMessage({type:'import-call',id:9001,format:'markdown',source:'# Worker import\\n'});
                  } else if (data.type === 'api-result') {
                    if (data.error) throw new Error(data.error);
                    imported = data.value.document.type === 'tagline-document';
                    channel.port1.postMessage({type:'command',command:'convert-documents'});
                  }
                } catch (error) { reject(error); }
              };
              frame.onload = () => frame.contentWindow.postMessage({
                type:'start',source:loaded.source,limits:loaded.limits,firstInstall:false
              }, '*', [channel.port2]);
              document.body.append(frame);
            });
          } finally {
            clearTimeout(timer);
            channel.port1.close();
            frame.remove();
          }
        })()`);
        assert.deepEqual(migratorCheck, {
          imported: true,
          converted: true,
          original: true,
          report: true,
        });
        assert.equal((await extensionStorage('nosy')).installPermissionDenied, true);
        assert.equal(
          await js(
            `document.querySelector('iframe[data-extension="demo"]').getAttribute('sandbox')`
          ),
          'allow-scripts'
        );

        assert.deepEqual(
          await js(
            `[...document.querySelectorAll('.tree-item')].map((el) => el.textContent.trim()).sort()`
          ),
          ['Card', 'Legacy', 'Round']
        );

        await palette('Demo: Try escaping');
        await toast('Demo: undefined,undefined,no-storage,no-dom,no-network,undefined,undefined');

        await palette('Nosy: Peek');
        await toast('Nosy: Permission "vault:read" is not declared');

        await palette('Demo: Pending limit');
        await toast('Rejected 1 excess calls');

        await palette('Demo: Build index');
        await wait(
          extensionStorageWait('demo', 'data.runs === 1 || typeof data.indexError === "string"'),
          'extension index completed'
        );
        assert.equal((await extensionStorage('demo')).indexError, undefined);
        await wait(
          `[...document.querySelectorAll('.tree-item')].some((el) => el.textContent.trim() === 'Index')`,
          'index file'
        );
        let index = '';
        for (let i = 0; i < 50 && !index.includes('Round.flow'); i++) {
          index = await fs.readFile(path.join(vault, 'Index.tagdoc'), 'utf8').catch(() => '');
          await delay(100);
        }
        const indexDocument = JSON.parse(index);
        const indexText = indexDocument.content.content[0].content[0].text;
        assert.match(indexText, /Card\.tagdoc[\s\S]*Round\.flow/);

        await palette('Demo: Exercise vault APIs');
        await toast('Demo: Vault APIs passed');
        const renamedOperations = JSON.parse(
          await fs.readFile(path.join(vault, 'Renamed Operations.tagdoc'), 'utf8')
        );
        assert.deepEqual(renamedOperations.content.content.slice(-1)[0].content[0].text, '-saved');
        assert.equal(
          JSON.parse(await fs.readFile(path.join(vault, 'Operation Links.tagdoc'), 'utf8')).content
            .content[0].content[0].attrs.target,
          'Renamed Operations'
        );
        await assert.rejects(fs.access(path.join(vault, 'Operations.tagdoc')));
        await assert.rejects(fs.access(path.join(vault, 'Delete Me.tagdoc')));
        const data = await extensionStorage('demo');
        assert.equal(data.watchStopped, true);
        assert.ok(
          data.watchEvents.some(
            (event) => event.type === 'create' && event.path === 'Operations.tagdoc'
          )
        );
        assert.ok(
          data.watchEvents.some(
            (event) => event.type === 'change' && event.path === 'Operations.tagdoc'
          )
        );
        assert.ok(
          data.watchEvents.some(
            (event) => event.type === 'delete' && event.path === 'Operations.tagdoc'
          )
        );
        assert.ok(
          data.watchEvents.some(
            (event) => event.type === 'create' && event.path === 'Renamed Operations.tagdoc'
          )
        );
        failSave = slowSave = true;
        await palette('Demo: Exercise save failures and in-flight flush');
        await wait(extensionStorageWait('demo', 'data.saveChecks === true'));
        assert.equal(
          JSON.parse(await fs.readFile(path.join(vault, 'Renamed Operations.tagdoc'), 'utf8'))
            .content.content[0].content[0].text,
          'inflight-saved'
        );
        slowSave = false;

        await js(
          `[...document.querySelectorAll('.tree-item')].find((el) => el.textContent.trim() === 'Card').click()`
        );
        await wait(`!!document.querySelector('.ProseMirror')`, 'visual editor');
        await js(`document.querySelector('.ProseMirror').focus()`);
        wc.sendInputEvent({
          type: 'keyDown',
          keyCode: 'K',
          modifiers: [process.platform === 'darwin' ? 'meta' : 'control', 'alt'],
        });
        wc.sendInputEvent({
          type: 'keyUp',
          keyCode: 'K',
          modifiers: [process.platform === 'darwin' ? 'meta' : 'control', 'alt'],
        });
        await wait(
          `document.querySelector('.ProseMirror').textContent.includes('Stamped Card.tagdoc')`,
          'stamped text'
        );
        await palette('Demo: Exercise editor events and UI');
        await wait(
          extensionStorageWait('demo', 'data.panelCheck?.reply === true'),
          'panel round-trip'
        );
        await wait(
          extensionStorageWait('demo', 'data.webviewCheck?.ready === true'),
          'webview messaging'
        );
        await wait(
          extensionStorageWait('demo', "data.uiReport?.theme.id === 'dark'"),
          'UI kit initializes before extension scripts'
        );
        const uiReport = (await extensionStorage('demo')).uiReport;
        assert.equal(uiReport.labels.length, 3);
        assert.ok(
          uiReport.labels.every((label) => label.associated),
          'kit inputs have associated native labels'
        );
        assert.equal(uiReport.notice, 'status');
        assert.equal(uiReport.selectionText, 'rgb(255, 255, 255)');
        const capabilities = await extensionStorage('demo');
        assert.deepEqual(capabilities.networkCheck, {
          body: { ok: true },
          path: 'network-smoke.bin',
          bytes: 11,
        });
        assert.equal(
          await fs.readFile(path.join(vault, 'network-smoke.bin'), 'utf8'),
          '{"ok":true}'
        );
        assert.deepEqual(capabilities.installRegistration, {
          invalidInstallRejected: true,
          duplicateInstallRejected: true,
          lateInstallRejected: true,
        });
        assert.deepEqual(capabilities.helperLibraryCheck.canvasLink, {
          type: 'file',
          path: 'Round.flow',
          heading: '',
          label: 'Round',
        });
        assert.deepEqual(capabilities.helperLibraryCheck.suggestions, ['Card.tagdoc']);
        assert.ok(capabilities.helperLibraryCheck.canvasId);
        assert.deepEqual(capabilities.helperLibraryCheck.moved, { nodes: [], edges: [] });
        assert.deepEqual(capabilities.eventCheck, { passed: true });
        assert.ok(capabilities.selectionCheck.from >= 1);
        assert.ok(capabilities.selectionCheck.to > capabilities.selectionCheck.from);
        assert.deepEqual(capabilities.selectionEvent.selection, capabilities.selectionCheck);
        assert.equal(capabilities.helperCheck, 'Card.tagdoc');
        assert.equal(capabilities.tagdocHelperCheck, true);
        assert.equal(capabilities.documentHelperCheck, 'Structured evidence');
        assert.equal(capabilities.textCheck, 'Evidence');
        assert.deepEqual(capabilities.helperLibraryCheck, {
          slug: 'climate-impact',
          outline: [
            { level: 1, text: 'Case', line: 0 },
            { level: 4, text: 'Card', line: 2 },
          ],
          links: ['Card'],
          card: { text: '#### Card\n\n==Evidence==', level: 4, title: 'Card' },
          speech: 2,
          duration: '1:30',
          citation: '**Smith 2024** — "A claim"',
          citationExtract: '2024',
          isbnValid: true,
          isbnInvalid: false,
          expandedYear: 2024,
          score: 999.4,
          template: 'Case',
          secondsRemaining: 10,
          language: 'es',
          shortcut: 'Ctrl+K',
          validShortcut: true,
          ribbon: ['graph', 'search'],
          workspace: ['cards'],
          date: '2024-01-02',
          flowCells: [['a', 'b']],
          folders: ['Evidence'],
          frontmatter: '# Speech',
          vaultLinks: ['Card'],
          vaultOutline: [{ level: 1, text: 'Case', line: 0 }],
          premise: 'Evidence',
          canvasLink: { type: 'file', path: 'Round.flow', heading: '', label: 'Round' },
          suggestions: ['Card.tagdoc'],
          canvasId: capabilities.helperLibraryCheck.canvasId,
          moved: { nodes: [], edges: [] },
        });
        assert.equal(capabilities.webviewCheck.networkBlocked, true);
        assert.equal(capabilities.webviewCheck.api, 'undefined');
        assert.equal(
          await js("document.querySelector('.extension-panel iframe').getAttribute('sandbox')"),
          'allow-scripts allow-forms'
        );
        await js("document.querySelector('.extension-webview-dialog header button').click()");
        await js(`(() => { const select = document.querySelector('.note-actions select');
          select.value = 'edit'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await wait("!!document.querySelector('.cm-content')", 'source editor');
        await palette('Demo: Set source selection');
        await wait(
          extensionStorageWait('demo', 'data.sourceSelectionRejected === true'),
          'JSON source selection rejection'
        );
        assert.equal((await extensionStorage('demo')).sourceSelectionRejected, true);
        await js(
          `[...document.querySelectorAll('.tree-item')].find(el => el.textContent.trim() === 'Round').click()`
        );
        await wait("!!document.querySelector('.flow-grid textarea')");
        await wait('!!document.querySelector(\'.ribbon [data-ribbon-item="ext:demo.documents"]\')');
        await js(
          'document.querySelector(\'.ribbon [data-ribbon-item="ext:demo.documents"]\').click()'
        );
        await wait(extensionStorageWait('demo', "data.documentCheck === 'Extension canvas'"));
        assert.deepEqual((await extensionStorage('demo')).documentKind, {
          kind: 'flow',
          editorKind: null,
          selection: null,
        });
        assert.equal(
          JSON.parse(await fs.readFile(path.join(vault, 'Round.flow'), 'utf8')).sheets[0]
            .rows[0][0],
          'Extension evidence'
        );
        assert.equal(
          JSON.parse(await fs.readFile(path.join(vault, 'Map.canvas'), 'utf8')).nodes[0].text,
          'Extension canvas'
        );
        await js(`(() => { const button = document.querySelector('.ribbon [data-ribbon-item="ext:demo.documents"]');
          button.focus(); button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true })); })()`);
        await wait("!!document.querySelector('.context-menu')");
        await js(
          `[...document.querySelectorAll('.context-menu button')].find(el => el.textContent === 'Remove from sidebar').click()`
        );
        await wait('!document.querySelector(\'.ribbon [data-ribbon-item="ext:demo.documents"]\')');
        assert.ok(
          await js(
            "JSON.parse(localStorage.getItem('tagline-settings')).hiddenRibbonItems.includes('ext:demo.documents')"
          )
        );
        await js(
          `[...document.querySelectorAll('.tree-item')].find(el => el.textContent.trim() === 'Card').click()`
        );
        await wait("!!document.querySelector('.cm-content')");
        await js(`(() => { const select = document.querySelector('.note-actions select');
          select.value = 'visual'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await wait("!!document.querySelector('.ProseMirror')", 'restored visual editor');

        // Mod+N stays with the built-in "New note"; the extension's default key was dropped.
        assert.equal(await js(`document.querySelectorAll('.palette').length`), 0);

        await js(
          `window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: ${process.platform !== 'darwin'}, metaKey: ${process.platform === 'darwin'}, bubbles: true }))`
        );
        await wait(`!!document.querySelector('.dialog.settings')`, 'settings');
        await wait(
          `document.querySelector('.dialog.settings').contains(document.activeElement)`,
          'focus inside settings'
        );
        assert.equal(
          await js(
            `[...document.querySelectorAll('select option')].some((o) => o.textContent === 'Ocean (Demo)')`
          ),
          true
        );
        await js(`(() => { const el = document.querySelector('[data-setting="theme"]');
          el.value = 'ext:demo:0'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await wait(
          `getComputedStyle(document.documentElement).getPropertyValue('--editor-font-size') === '21px'`,
          'theme variables applied'
        );
        assert.equal(
          await js(`getComputedStyle(document.documentElement).getPropertyValue('--font-ui')`),
          'monospace'
        );
        await wait(
          extensionStorageWait('demo', "data.uiReport?.theme.id === 'ext:demo:0'"),
          'panel theme updates live'
        );
        await delay(250);
        await js(
          "void document.querySelector('.extension-panel iframe').contentWindow.postMessage({type:'extension-ui-message',payload:{inspect:true}},'*')"
        );
        await wait(
          extensionStorageWait('demo', "data.uiReport.button === 'rgb(18, 164, 217)'"),
          'shared primary button follows theme accent'
        );
        assert.equal(
          (await extensionStorage('demo')).uiReport.theme.metadata.accessibility.contrast,
          'high'
        );
        wc.debugger.attach('1.3');
        await wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        });
        assert.equal(await js("matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
        await wait(extensionStorageWait('demo', 'data.uiReport?.theme.reducedMotion === true'));
        await wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
        });
        await wait(extensionStorageWait('demo', 'data.uiReport?.theme.reducedMotion === false'));
        await js(
          "document.documentElement.classList.add('reduce-motion'); window.dispatchEvent(new Event('accessibilitychange'))"
        );
        await wait(
          extensionStorageWait('demo', 'data.uiReport?.theme.reducedMotion === true'),
          'panel receives app reduced-motion changes without a theme change'
        );
        await js(
          "document.documentElement.classList.remove('reduce-motion'); window.dispatchEvent(new Event('accessibilitychange'))"
        );
        await wait(
          extensionStorageWait('demo', 'data.uiReport?.theme.reducedMotion === false'),
          'panel receives app reduced-motion changes when disabled'
        );
        await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
        wc.debugger.detach();
        assert.match(
          await js("document.querySelector('.theme-metadata').textContent"),
          /author provided/
        );
        assert.equal(await js("document.querySelectorAll('[data-theme-setting]').length"), 2);
        await js(`(() => {
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          const color = document.querySelector('[data-theme-setting="selection-color"]');
          set.call(color, '#abcdef'); color.dispatchEvent(new Event('input', {bubbles:true}));
        })()`);
        await js(`(() => {
          const input = document.querySelector('[data-theme-setting="reading-size"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '24');
          input.dispatchEvent(new Event('input', {bubbles:true}));
        })()`);
        await js(
          `[...document.querySelectorAll('.theme-options button')].find(el => el.textContent === 'Apply theme settings').click()`
        );
        await wait(
          "getComputedStyle(document.documentElement).getPropertyValue('--selection') === '#abcdef'"
        );
        await wait(
          extensionStorageWait('demo', "data.uiReport?.selection === 'rgb(171, 205, 239)'")
        );
        assert.equal(
          await js(
            "getComputedStyle(document.documentElement).getPropertyValue('--editor-font-size')"
          ),
          '24px'
        );
        await js(`(() => { const el = document.querySelector('[data-setting="theme"]');
          el.value = 'dark'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await wait(
          `getComputedStyle(document.documentElement).getPropertyValue('--editor-font-size') === '16px'`,
          'font preference restored'
        );
        assert.equal(
          await js(
            `getComputedStyle(document.documentElement).getPropertyValue('--extension-token')`
          ),
          ''
        );
        assert.equal(
          await js("document.querySelectorAll('[data-theme-setting]').length"),
          0,
          'options only appear for active theme'
        );
        await js(`(() => { const el = document.querySelector('[data-setting="theme"]');
          el.value = 'ext:demo:0'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await wait(
          "getComputedStyle(document.documentElement).getPropertyValue('--selection') === '#abcdef'"
        );
        await js(
          `[...document.querySelectorAll('.theme-options button')].find(el => el.textContent === 'Reset theme settings').click()`
        );
        await wait(
          "getComputedStyle(document.documentElement).getPropertyValue('--selection') === '#123456'"
        );
        await js(`(() => { const el = document.querySelector('[data-setting="theme"]');
          el.value = 'dark'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await js(`document.querySelector('[data-section="extensions"]').click()`);
        await wait(
          `document.querySelectorAll('[data-settings-panel="extensions"] .extension-card').length === 2`,
          'extension cards'
        );
        await js(`document.querySelector('[data-section="core-plugins"]').click()`);
        await wait(
          `!!document.querySelector('[data-settings-panel="core-plugins"] [data-extension="scholarly-search"]')`,
          'bundled core plugin'
        );
        assert.equal(
          await js(
            `document.querySelector('[data-settings-panel="core-plugins"] [data-extension="scholarly-search"] input[type="checkbox"]').checked`
          ),
          true
        );
        await js(
          `document.querySelector('[data-settings-panel="core-plugins"] [data-extension="scholarly-search"] input[type="checkbox"]').click()`
        );
        await wait(
          `!document.querySelector('iframe[data-extension="scholarly-search"]') && (() => { const toggle = document.querySelector('[data-settings-panel="core-plugins"] [data-extension="scholarly-search"] input[type="checkbox"]'); return toggle && !toggle.disabled && !toggle.checked; })()`,
          'core plugin disabled'
        );
        await js(
          `document.querySelector('[data-settings-panel="core-plugins"] [data-extension="scholarly-search"] input[type="checkbox"]').click()`
        );
        await wait(
          `!!document.querySelector('iframe[data-extension="scholarly-search"]')`,
          'core plugin re-enabled'
        );
        await js(`document.querySelector('[data-section="extensions"]').click()`);
        const demoCard = await js(`document.querySelector('[data-extension="demo"]').textContent`);
        assert.match(demoCard, /Create and change notes/);
        assert.match(demoCard, /First Author, Second Author/);
        assert.match(demoCard, /v1\.0\.0/);
        await js(`document.querySelector('[data-extension="demo"] button').click()`);
        await delay(50);
        assert.deepEqual(openedExternalUrls, ['https://github.com/example/demo']);
        await js(
          `[...document.querySelectorAll('.settings button')].find(el => el.textContent.trim() === 'Browse registry').click()`
        );
        await wait(
          `document.querySelectorAll('[data-registry-extension]').length === 3`,
          'registry cards'
        );
        const registryCard = await js(
          `document.querySelector('[data-registry-extension="https://github.com/example/word-count"]').textContent`
        );
        assert.match(registryCard, /Word Count/);
        assert.match(registryCard, /v2\.0\.0/);
        assert.match(registryCard, /Registry Author/);
        assert.match(registryCard, /Read notes in the open vault/);
        assert.match(registryCard, /Install/);
        assert.match(
          await js(
            `document.querySelector('[data-registry-extension="https://github.com/example/demo"]').textContent`
          ),
          /Update to v1\.1\.0/
        );
        const bundledRegistryCard = await js(
          `document.querySelector('[data-registry-extension="https://github.com/Julieisbaka/Tagline/tree/main/extensions/scholarly-search"]').textContent`
        );
        assert.match(bundledRegistryCard, /Installed/);
        assert.doesNotMatch(bundledRegistryCard, /Update to|Install\b(?!ed)/);
        assert.equal(
          await js(
            `document.querySelectorAll('[data-settings-panel="extensions"] .extension-card[data-extension]').length`
          ),
          2,
          'registry cards do not replace installed cards'
        );

        await js(`document.querySelector('[data-section="files"]').click()`);
        await js(`document.querySelector('[data-setting="hideFlowExtension"]').click()`);
        await wait(
          `[...document.querySelectorAll('.tree-item')].some((el) => el.textContent.trim() === 'Round.flow')`,
          'flow extension shown'
        );

        await js(`document.querySelector('[data-section="extensions"]').click()`);
        await js(
          `document.querySelector('[data-extension="nosy"] input[type="checkbox"]').click()`
        );
        await wait(
          `!document.querySelector('iframe[data-extension="nosy"]') && !!document.querySelector('iframe[data-extension="demo"]')`,
          'disabled extension unloaded'
        );
        const config = JSON.parse(await fs.readFile(path.join(profile, 'config.json'), 'utf8'));
        assert.deepEqual(config.enabledExtensions, ['demo']);
        await js(
          `[...document.querySelectorAll('.settings button')].find(el => el.textContent.trim() === 'Done').click()`
        );
        await palette('Demo: Spin forever');
        assert.equal(await js('6 * 7'), 42, 'App stays responsive during an extension loop');
        await toast('Demo: Extension stopped responding');
        await wait(
          `!document.querySelector('iframe[data-extension="demo"]')`,
          'runaway worker removed'
        );
        await wait(
          "document.querySelectorAll('.extension-surface').length === 0",
          'stopped extension surfaces removed'
        );
        await palette('Demo: Spin forever');
        await toast('Demo was stopped');
        await js(
          `window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: ${process.platform !== 'darwin'}, metaKey: ${process.platform === 'darwin'}, bubbles: true }))`
        );
        await wait(`!!document.querySelector('.settings')`, 'settings after runaway loop');
        await js(`document.querySelector('[data-section="extensions"]').click()`);
        await js(
          `[...document.querySelectorAll('.settings button')].find(el => el.textContent.trim() === 'Reload extensions').click()`
        );
        await wait(`!!document.querySelector('iframe[data-extension="demo"]')`, 'worker reloaded');
        assert.equal(
          (await extensionStorage('demo')).installRuns,
          1,
          'install setup never repeats on reload'
        );
        const completedConfig = JSON.parse(
          await fs.readFile(path.join(profile, 'config.json'), 'utf8')
        );
        assert.ok(
          completedConfig.initializedExtensions.includes('nosy'),
          'successful install remains complete when disabled'
        );
        assert.equal(
          await js('!!document.querySelector(\'.ribbon [data-ribbon-item="ext:demo.documents"]\')'),
          false,
          'removed extension shortcuts stay hidden after extension reload'
        );
        await js(
          `[...document.querySelectorAll('.settings button')].find(el => el.textContent.trim() === 'Done').click()`
        );
        await palette('Demo: Flood messages');
        await toast('exceeded 200 messages');
        await wait(
          `!document.querySelector('iframe[data-extension="demo"]')`,
          'flooding worker removed'
        );
        const originalMessageBox = dialog.showMessageBox;
        let acceptMigration = false;
        let lockedDuringConfirmation = false;
        dialog.showMessageBox = async (...args) => {
          const options = args.at(-1);
          if (options.title === 'Staged vault changes') {
            lockedDuringConfirmation = await js('document.body.inert');
            return { response: acceptMigration ? 0 : 1 };
          }
          if (options.title === 'Staged vault changes complete') {
            return { response: 0 };
          }
          return originalMessageBox(...args);
        };
        await palette('Migrator: Convert legacy documents to JSON');
        await toast('Conversion canceled');
        assert.equal(lockedDuringConfirmation, true);
        assert.equal(await js('document.body.inert'), false);
        assert.equal(
          await fs.readFile(path.join(vault, 'Legacy.md'), 'utf8'),
          '# Legacy content\n'
        );
        acceptMigration = true;
        const reloaded = new Promise((resolve) => wc.once('did-finish-load', resolve));
        await palette('Migrator: Convert legacy documents to JSON');
        await reloaded;
        await wait(
          '!!document.querySelector(\'.tree-item[title="Legacy.tagdoc"]\')',
          'converted vault reloaded'
        );
        dialog.showMessageBox = originalMessageBox;
        const report = JSON.parse(
          await fs.readFile(
            path.join(vault, '.tagline', 'extensions', 'migrator', 'markdown-to-json.json'),
            'utf8'
          )
        );
        const legacy = report.entries.find((entry) => entry.source === 'Legacy.md');
        assert.equal(legacy.status, 'converted');
        assert.equal(
          JSON.parse(await fs.readFile(path.join(vault, 'Legacy.tagdoc'), 'utf8')).type,
          'tagline-document'
        );
        assert.equal(
          await fs.readFile(path.join(vault, legacy.original), 'utf8'),
          '# Legacy content\n'
        );
        const backups = (await fs.readdir(root)).filter((name) =>
          name.startsWith('vault.tagline-backup-')
        );
        assert.equal(backups.length, 1);
        assert.equal(
          await fs.readFile(path.join(root, backups[0], 'Legacy.md'), 'utf8'),
          '# Legacy content\n'
        );
        console.log('Extension smoke test passed');
        app.exit(0);
      } catch (error) {
        console.error(
          error,
          await js(
            `JSON.stringify({ toast: document.querySelector('.toast')?.textContent, palette: !!document.querySelector('.palette'), items: [...document.querySelectorAll('.palette-list > *')].map((el) => el.textContent).slice(0, 5) })`
          ),
          await extensionStorage('demo').catch(() => null)
        );
        app.exit(1);
      }
    });
  });
  require('../electron/main.cjs');
})().catch((error) => {
  console.error(error);
  app.exit(1);
});
