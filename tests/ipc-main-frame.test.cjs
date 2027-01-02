const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const fssync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { registerEmbeddings } = require('../electron/embeddings.cjs');
const { registerNli } = require('../electron/nli.cjs');
const { registerSummarization } = require('../electron/summarization.cjs');
const { registerDocuments } = require('../electron/documents.cjs');
const { registerFonts } = require('../electron/fonts.cjs');
const { registerTimerSound } = require('../electron/timerSound.cjs');
const { registerUriHandler } = require('../electron/uri.cjs');
const { registerFlowFiles } = require('../electron/flowFiles.cjs');

const EXPECTED_CHANNELS = [
  // embeddings.cjs
  'embeddings:status',
  'embeddings:autoload',
  'embeddings:lowResource:get',
  'embeddings:lowResource:set',
  'embeddings:cacheSize',
  'embeddings:manage',
  'embeddings:token',
  'embeddings:download',
  'embeddings:search',
  // nli.cjs
  'nli:status',
  'nli:setRepo',
  'nli:chooseFolder',
  'nli:load',
  'nli:unload',
  'nli:cacheSize',
  'nli:removeCache',
  'nli:analyze',
  // summarization.cjs
  'summary:status',
  'summary:cacheSize',
  'summary:manage',
  'summary:load',
  'summary:run',
  // documents.cjs
  'themes:save',
  'documents:readingSamples',
  // fonts.cjs
  'fonts:read',
  'fonts:activate',
  'fonts:import',
  // timerSound.cjs
  'timerSound:read',
  'timerSound:import',
  'timerSound:clear',
  // uri.cjs
  'uri:pending',
  // flowFiles.cjs
  'flow:pending',
  'flow:open',
];

function createMainFrameAssertion(getWindow) {
  return function assertMainFrameSender(event, action = 'Main frame access') {
    const win = getWindow();
    if (
      !win ||
      !event?.senderFrame ||
      event.sender !== win.webContents ||
      event.senderFrame !== event.sender.mainFrame
    ) {
      throw new Error(`${action} is only available to the application main frame.`);
    }
  };
}

test('all 8 IPC modules reject subframe and non-main-window senders', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-ipc-guard-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const mainFrame = { id: 'main-frame' };
  const subFrame = { id: 'sub-frame' };
  const otherMainFrame = { id: 'other-main-frame' };
  const mainWebContents = { mainFrame, send() {} };
  const otherWebContents = { mainFrame: otherMainFrame, send() {} };
  const mainWindow = {
    webContents: mainWebContents,
    isDestroyed: () => false,
    isMinimized: () => false,
    show() {},
    focus() {},
  };

  let currentWindow = mainWindow;
  const assertMainFrameSender = createMainFrameAssertion(() => currentWindow);

  const handlers = new Map();
  const ipcMain = {
    handle(channel, handler) {
      handlers.set(channel, handler);
    },
  };

  const app = new EventEmitter();
  app.getPath = () => root;
  app.requestSingleInstanceLock = () => true;
  app.setAsDefaultProtocolClient = () => true;
  app.isReady = () => true;
  t.after(() => app.emit('before-quit'));

  let dialogCalls = 0;
  const dialog = {
    showOpenDialog: async () => {
      dialogCalls++;
      return { canceled: true, filePaths: [] };
    },
    showSaveDialog: async () => {
      dialogCalls++;
      return { canceled: true };
    },
  };
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => false,
    encryptStringAsync: async () => Buffer.from(''),
    decryptStringAsync: async () => ({ result: '' }),
  };

  const flowPath = path.join(root, 'sample.flow');
  await fs.writeFile(flowPath, '{"version":1,"sheets":[]}');

  const embeddings = registerEmbeddings({
    app,
    ipcMain,
    safeStorage,
    getVaultRoot: () => root,
    readConfig: () => ({ modelAutoload: false, lowResourceMode: true }),
    writeConfig: async () => {},
    assertMainFrameSender,
  });
  registerNli({
    app,
    ipcMain,
    dialog,
    getWindow: () => currentWindow,
    readConfig: () => ({}),
    writeConfig: async () => {},
    readToken: embeddings.readToken,
    assertMainFrameSender,
  });
  registerSummarization({
    app,
    ipcMain,
    readConfig: () => ({}),
    assertMainFrameSender,
  });
  registerDocuments({
    ipcMain,
    dialog,
    getWindow: () => currentWindow,
    assertMainFrameSender,
  });
  registerFonts({
    app,
    ipcMain,
    dialog,
    getWindow: () => currentWindow,
    assertMainFrameSender,
  });
  registerTimerSound({
    app,
    ipcMain,
    dialog,
    getWindow: () => currentWindow,
    assertMainFrameSender,
  });
  registerUriHandler({
    app,
    ipcMain,
    getWindow: () => currentWindow,
    createWindow: () => {},
    argv: ['tagline', 'tagline://settings'],
    assertMainFrameSender,
  });
  registerFlowFiles({
    app,
    ipcMain,
    getWindow: () => currentWindow,
    createWindow: () => {},
    getVaultRoot: () => root,
    openVault: async () => ({ root, name: 'vault' }),
    argv: ['tagline', flowPath],
    assertMainFrameSender,
  });

  for (const channel of EXPECTED_CHANNELS) {
    assert.ok(handlers.has(channel), `Expected IPC handler ${channel} to be registered`);
  }
  assert.equal(handlers.size, EXPECTED_CHANNELS.length);

  const untrustedEvents = [
    { sender: mainWebContents, senderFrame: subFrame },
    { sender: otherWebContents, senderFrame: otherMainFrame },
    { sender: mainWebContents, senderFrame: null },
  ];

  for (const [channel, handler] of handlers.entries()) {
    for (const untrustedEvent of untrustedEvents) {
      await assert.rejects(
        async () => handler(untrustedEvent, {}),
        /is only available to the application main frame\./,
        `Handler ${channel} should reject untrusted sender`
      );
    }
  }

  // Missing main window also rejects every handler.
  currentWindow = null;
  const trustedEvent = { sender: mainWebContents, senderFrame: mainFrame };
  for (const [channel, handler] of handlers.entries()) {
    await assert.rejects(
      async () => handler(trustedEvent, {}),
      /is only available to the application main frame\./,
      `Handler ${channel} should reject when no main window exists`
    );
  }

  // No dialog side-effects ran during rejected calls.
  assert.equal(dialogCalls, 0);

  // Restore main window and verify trusted main-frame calls succeed and queues remained intact.
  currentWindow = mainWindow;
  assert.deepEqual(handlers.get('uri:pending')(trustedEvent), {
    action: 'settings',
    section: '',
  });
  assert.equal(handlers.get('flow:pending')(trustedEvent), flowPath);
  assert.equal(await handlers.get('fonts:read')(trustedEvent), null);
  assert.equal(await handlers.get('timerSound:read')(trustedEvent), null);
  assert.equal(handlers.get('embeddings:lowResource:get')(trustedEvent), true);
  assert.equal((await handlers.get('embeddings:status')(trustedEvent)).ready, false);
  assert.equal((await handlers.get('nli:status')(trustedEvent)).ready, false);
  assert.equal((await handlers.get('summary:status')(trustedEvent)).ready, false);
});

test('electron/main.cjs passes main-frame guarded ipcMain to all 8 modules', async () => {
  const mainDir = path.join(__dirname, '..', 'electron');
  const registered = new Map();
  const app = new EventEmitter();
  app.setName = () => {};
  app.setAppUserModelId = () => {};
  app.setAboutPanelOptions = () => {};
  app.requestSingleInstanceLock = () => true;
  app.setAsDefaultProtocolClient = () => true;
  app.isReady = () => true;
  app.getPath = () => os.tmpdir();
  app.getPreferredSystemLanguages = () => ['en-US'];
  app.getLocale = () => 'en-US';
  app.whenReady = () => Promise.resolve();
  app.dock = { setIcon() {} };
  app.exit = () => {};

  const mainFrame = { id: 'main-frame' };
  const subFrame = { id: 'sub-frame' };
  const otherMainFrame = { id: 'other-main-frame' };
  const windows = [];
  class BrowserWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame,
        send() {},
        setWindowOpenHandler() {},
      });
      windows.push(this);
    }
    loadURL() {}
    loadFile() {}
    isDestroyed() {
      return false;
    }
    isMinimized() {
      return false;
    }
    show() {}
    focus() {}
    static getAllWindows() {
      return windows;
    }
  }

  const ipcHandlers = new Map();
  const ipcMain = {
    handle(channel, handler) {
      ipcHandlers.set(channel, handler);
    },
    on() {},
  };

  const electron = {
    app,
    BrowserWindow,
    ipcMain,
    dialog: { showMessageBox: async () => ({ response: 0 }) },
    shell: {},
    Menu: { buildFromTemplate: (t) => t, setApplicationMenu() {} },
    safeStorage: {},
    session: { defaultSession: {} },
    clipboard: {},
    screen: {},
  };

  const modulesToCheck = [
    ['./flowFiles.cjs', 'registerFlowFiles', 'flow:probe'],
    ['./uri.cjs', 'registerUriHandler', 'uri:probe'],
    ['./documents.cjs', 'registerDocuments', 'documents:probe'],
    ['./fonts.cjs', 'registerFonts', 'fonts:probe'],
    ['./timerSound.cjs', 'registerTimerSound', 'timerSound:probe'],
    ['./embeddings.cjs', 'registerEmbeddings', 'embeddings:probe'],
    ['./nli.cjs', 'registerNli', 'nli:probe'],
    ['./summarization.cjs', 'registerSummarization', 'summary:probe'],
  ];

  const fakeProcess = {
    platform: 'linux',
    argv: [],
    env: { TAGLINE_DISABLE_AUTO_UPDATE: '1' },
    on() {},
  };

  vm.runInNewContext(fssync.readFileSync(path.join(mainDir, 'main.cjs'), 'utf8'), {
    __dirname: mainDir,
    process: fakeProcess,
    console,
    URL,
    setTimeout,
    clearTimeout,
    require: (name) => {
      if (name === 'electron') {
        return electron;
      }
      const match = modulesToCheck.find(([file]) => file === name);
      if (match) {
        const [, exportName, probeChannel] = match;
        return {
          [exportName]: (opts) => {
            registered.set(exportName, opts);
            opts.ipcMain.handle(probeChannel, () => 'ok');
            if (exportName === 'registerEmbeddings') {
              return { readToken: async () => '' };
            }
            return true;
          },
        };
      }
      if (name.startsWith('./')) {
        if (name === './sampleVault.cjs') {
          return { SAMPLE_VAULT: {} };
        }
        if (name === './installation.cjs') {
          return { installationInfo: () => ({ version: '0.0.0' }) };
        }
        if (name === './browser.cjs') {
          return { registerBrowser: () => () => {} };
        }
        if (name === './revisionHistory.cjs') {
          return { DEFAULT_RETENTION: 50, createRevisionHistory: () => ({}) };
        }
        if (name === './appUpdates.cjs') {
          return { createUpdateManager: () => ({}) };
        }
        return new Proxy(
          {},
          {
            get: () => () => true,
          }
        );
      }
      return require(name);
    },
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(windows.length, 1);

  const mainWebContents = windows[0].webContents;
  const trustedEvent = { sender: mainWebContents, senderFrame: mainFrame };
  const subFrameEvent = { sender: mainWebContents, senderFrame: subFrame };
  const otherWindowEvent = {
    sender: { mainFrame: otherMainFrame },
    senderFrame: otherMainFrame,
  };

  for (const [, exportName, probeChannel] of modulesToCheck) {
    assert.ok(registered.has(exportName), `Expected ${exportName} to be called by main.cjs`);
    const handler = ipcHandlers.get(probeChannel);
    assert.equal(typeof handler, 'function', `Expected ${probeChannel} to be registered`);
    assert.equal(handler(trustedEvent), 'ok');
    assert.throws(
      () => handler(subFrameEvent),
      /is only available to the application main frame\./
    );
    assert.throws(
      () => handler(otherWindowEvent),
      /is only available to the application main frame\./
    );
  }
});
