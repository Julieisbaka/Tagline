const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { temporaryDirectory } = require('./helpers/temporary.cjs');

const {
  createAbortError,
  isAbortError,
  normalizeOperationId,
  createOperationRegistry,
} = require('../electron/networkOperations.cjs');
const { checkLinks, probe } = require('../electron/evidenceLinks.cjs');
const { download } = require('../electron/citationMetadata/network.cjs');
const { extractCitation } = require('../electron/citationMetadata.cjs');
const { fetchQuoteSource } = require('../electron/quoteSource.cjs');
const {
  createOpenCaselist,
  registerOpenCaselist,
  responseBytes,
} = require('../electron/opencaselist.cjs');
const { registerAppIpc } = require('../electron/main/ipcApp.cjs');

function createMockRequest() {
  const req = new EventEmitter();
  req.destroyed = false;
  req.destroy = (err) => {
    if (req.destroyed) {
      return;
    }
    req.destroyed = true;
    process.nextTick(() => {
      if (err) {
        req.emit('error', err);
      }
      req.emit('close');
    });
  };
  req.setTimeout = () => req;
  req.end = () => req;
  return req;
}

test('networkOperations registry tracks, cancels, and cleans up operations safely', () => {
  const registry = createOperationRegistry();
  assert.equal(normalizeOperationId(undefined), '');
  assert.equal(normalizeOperationId('op_123-abc'), 'op_123-abc');
  assert.throws(() => normalizeOperationId('bad id with spaces'), /Invalid operation ID/);

  const sent = [];
  const sender = {
    isDestroyed: () => false,
    send: (channel, payload) => sent.push({ channel, payload }),
  };

  const first = registry.register('op-1', sender);
  assert.equal(registry.has('op-1'), true);
  assert.equal(first.signal.aborted, false);

  registry.emitProgress(sender, { operationId: 'op-1', completed: 1, total: 3 });
  assert.deepEqual(sent, [
    { channel: 'network:progress', payload: { operationId: 'op-1', completed: 1, total: 3 } },
  ]);

  assert.equal(registry.cancel('op-1'), true);
  assert.equal(first.signal.aborted, true);
  assert.equal(isAbortError(first.signal.reason), true);
  assert.equal(registry.has('op-1'), false);
  assert.equal(registry.cancel('op-1'), false);

  const destroyedSender = {
    isDestroyed: () => true,
    send: () => {
      throw new Error('Should not send to destroyed webContents');
    },
  };
  registry.emitProgress(destroyedSender, { operationId: 'op-2' });

  const second = registry.register('op-2', sender);
  second.cleanup();
  assert.equal(registry.has('op-2'), false);
});

test('evidenceLinks checkLinks emits progress and destroys active requests on AbortSignal', async (t) => {
  const origRequest = https.request;
  t.after(() => {
    https.request = origRequest;
  });

  // 1. Progress events for completed URLs
  const progressEvents = [];
  https.request = (url, _options, callback) => {
    const req = createMockRequest();
    process.nextTick(() => {
      if (req.destroyed) {
        return;
      }
      const res = new EventEmitter();
      res.statusCode = 200;
      res.headers = {};
      res.resume = () => {};
      callback(res);
    });
    return req;
  };

  const urls = ['https://example.com/a', 'https://example.com/b', 'https://example.com/c'];
  const results = await checkLinks(urls, {
    operationId: 'links-1',
    onProgress: (event) => progressEvents.push(event),
  });
  assert.equal(results['https://example.com/a'].status, 'ok');
  assert.equal(results['https://example.com/b'].status, 'ok');
  assert.equal(results['https://example.com/c'].status, 'ok');
  assert.equal(progressEvents.length, 3);
  assert.deepEqual(
    progressEvents.map((e) => e.completed),
    [1, 2, 3]
  );
  assert.ok(progressEvents.every((e) => e.total === 3 && e.operationId === 'links-1'));
  assert.deepEqual(progressEvents.map((e) => e.currentUrl).sort(), [...urls].sort());

  // 2. Abort mid-flight destroys active HTTP requests immediately
  const activeRequests = [];
  https.request = () => {
    const req = createMockRequest();
    activeRequests.push(req);
    return req;
  };

  const controller = new AbortController();
  const pending = checkLinks(['https://example.com/slow-1', 'https://example.com/slow-2'], {
    signal: controller.signal,
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(activeRequests.length, 2);
  controller.abort();

  await assert.rejects(pending, (error) => isAbortError(error));
  assert.ok(activeRequests.every((req) => req.destroyed));

  // 3. Pre-aborted signal rejects before creating any request
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    probe(new URL('https://example.com/pre-aborted'), 'HEAD', 5000, 0, aborted.signal),
    (error) => isAbortError(error)
  );
});

test('citationMetadata download, extractCitation, and fetchQuoteSource abort immediately on AbortSignal', async (t) => {
  const origHttpsGet = https.get;
  const origHttpGet = http.get;
  t.after(() => {
    https.get = origHttpsGet;
    http.get = origHttpGet;
  });

  // 1. Pre-aborted signal rejects immediately without touching the network
  let networkCalls = 0;
  https.get = () => {
    networkCalls += 1;
    return createMockRequest();
  };
  const preAborted = new AbortController();
  preAborted.abort();

  await assert.rejects(
    download(new URL('https://example.com/article'), 0, 'html', { signal: preAborted.signal }),
    (error) => isAbortError(error)
  );
  await assert.rejects(
    extractCitation('https://example.com/2024/policy-article', { signal: preAborted.signal }),
    (error) => isAbortError(error)
  );
  await assert.rejects(
    fetchQuoteSource('https://example.com/article', { signal: preAborted.signal }),
    (error) => isAbortError(error)
  );
  assert.equal(networkCalls, 0);

  // 2. In-flight download destroys request on abort and does not fall back in extractCitation
  const requests = [];
  https.get = () => {
    const req = createMockRequest();
    requests.push(req);
    return req;
  };
  const controller = new AbortController();
  const pendingQuote = fetchQuoteSource('https://example.com/slow-source', {
    signal: controller.signal,
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);
  controller.abort();
  await assert.rejects(pendingQuote, (error) => isAbortError(error));
  assert.equal(requests[0].destroyed, true);

  const metaController = new AbortController();
  const pendingMeta = extractCitation('https://example.com/2024/slow-article', {
    signal: metaController.signal,
  });
  await new Promise((resolve) => setImmediate(resolve));
  metaController.abort();
  await assert.rejects(pendingMeta, (error) => isAbortError(error));
});

test('opencaselist responseBytes streams progress and aborts without writing partial files to vault', async (t) => {
  // 1. Streaming progress when Content-Length is known
  const chunkA = Buffer.from('hello ');
  const chunkB = Buffer.from('world!');
  const totalBytes = chunkA.length + chunkB.length;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(chunkA);
      controller.enqueue(chunkB);
      controller.close();
    },
  });
  const response = new Response(stream, {
    status: 200,
    headers: { 'content-length': String(totalBytes) },
  });
  const updates = [];
  const bytes = await responseBytes(response, 1024, {
    onProgress: (event) => updates.push(event),
  });
  assert.equal(bytes.toString('utf8'), 'hello world!');
  assert.deepEqual(updates, [
    { loaded: chunkA.length, total: totalBytes },
    { loaded: totalBytes, total: totalBytes },
  ]);

  // 2. Abort mid-download in createOpenCaselist leaves zero files in vault
  const vaultRoot = await temporaryDirectory(t, 'tagline-opencaselist-abort-');
  const cookies = new EventEmitter();
  cookies.get = async () => [
    {
      name: 'caselist_token',
      domain: '.opencaselist.com',
      value: 'test-token',
      expirationDate: Date.now() / 1000 + 1000,
    },
  ];
  cookies.flushStore = async () => {};

  let releaseSecondChunk;
  const service = createOpenCaselist({
    session: {
      cookies,
      clearStorageData: async () => {},
      fetch: async (_url, init) => {
        if (init.signal?.aborted) {
          throw createAbortError();
        }
        const body = new ReadableStream({
          start(ctrl) {
            ctrl.enqueue(Buffer.from('partial-data'));
            releaseSecondChunk = () => {
              ctrl.enqueue(Buffer.from('-rest'));
              ctrl.close();
            };
          },
        });
        return new Response(body, {
          status: 200,
          headers: { 'content-length': '25' },
        });
      },
    },
    dialog: {},
    getWindow: () => ({}),
    getVaultRoot: () => vaultRoot,
  });

  const downloadController = new AbortController();
  const downloadProgress = [];
  const pendingDownload = service.download('files/disclosure.docx', {
    signal: downloadController.signal,
    onProgress: (event) => {
      downloadProgress.push(event);
      downloadController.abort();
    },
  });

  await assert.rejects(pendingDownload, (error) => isAbortError(error));
  assert.equal(downloadProgress.length, 1);
  assert.deepEqual(downloadProgress[0], { loaded: 12, total: 25 });
  const entries = await fs.readdir(vaultRoot);
  assert.deepEqual(entries, [], 'Canceled download must not leave partial files in vault');
  assert.equal(typeof releaseSecondChunk, 'function');

  // 3. Abort during fetch for list/search rejects with AbortError instead of connection error
  const listController = new AbortController();
  const hangingService = createOpenCaselist({
    session: {
      cookies,
      clearStorageData: async () => {},
      fetch: async (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(createAbortError()), { once: true });
        }),
    },
    dialog: {},
    getWindow: () => ({}),
    getVaultRoot: () => vaultRoot,
  });
  const pendingList = hangingService.list('caselists', undefined, {
    signal: listController.signal,
  });
  await new Promise((resolve) => setImmediate(resolve));
  listController.abort();
  await assert.rejects(pendingList, (error) => isAbortError(error));
});

test('IPC network:cancel and opencaselist handlers enforce main-frame guards and cancel in-flight ops', async () => {
  const handlers = new Map();
  const ipcMain = {
    handle(channel, fn) {
      handlers.set(channel, fn);
    },
  };
  const mainFrame = { id: 'main' };
  const subFrame = { id: 'sub' };
  const sent = [];
  const mainWebContents = {
    mainFrame,
    isDestroyed: () => false,
    send: (channel, payload) => sent.push({ channel, payload }),
  };
  const trustedEvent = { sender: mainWebContents, senderFrame: mainFrame };
  const subFrameEvent = { sender: mainWebContents, senderFrame: subFrame };
  const assertMainFrameSender = (event, action) => {
    if (event.sender !== mainWebContents || event.senderFrame !== mainFrame) {
      throw new Error(`${action} is only available to the application main frame.`);
    }
  };

  const networkOperations = createOperationRegistry();
  let capturedSignal;
  registerAppIpc(
    {
      app: { isPackaged: false },
      ipcMain,
      clipboard: {},
      shell: {},
      registerSpellcheck: () => {},
      createUpdateManager: () => ({}),
      installationInfo: () => ({ version: '0.0.0' }),
      REPOSITORY_URL: '',
      RELEASES_URL: '',
      uninstallApplication: async () => ({ manual: true }),
      createRevisionHistory: () => ({}),
      extractCitation: async (_url, { signal }) => {
        capturedSignal = signal;
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(createAbortError()), { once: true });
        });
      },
      checkLinks: async (urls, { operationId, signal, onProgress }) => {
        capturedSignal = signal;
        onProgress?.({ operationId, completed: 1, total: urls.length, currentUrl: urls[0] });
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(createAbortError()), { once: true });
        });
      },
      fetchQuoteSource: async () => ({ text: 'ok', url: 'https://example.com' }),
      networkOperations,
      keyDefinitions: [],
      readConfig: () => ({}),
      writeConfig: async () => {},
      resolveInVault: (p) => p,
      assertMainFrameSender,
      buildMenu: () => {},
      process: { platform: 'linux', env: {} },
    },
    {}
  );

  // Subframe cannot cancel operations
  assert.throws(
    () => handlers.get('network:cancel')(subFrameEvent, 'op-x'),
    /only available to the application main frame/
  );

  // Trusted frame receives progress and can cancel in-flight checkLinks
  const pendingCheck = handlers.get('evidence:checkLinks')(
    trustedEvent,
    ['https://example.com/1', 'https://example.com/2'],
    { operationId: 'links-ipc-1' }
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], {
    channel: 'network:progress',
    payload: {
      kind: 'evidence:checkLinks',
      operationId: 'links-ipc-1',
      completed: 1,
      total: 2,
      currentUrl: 'https://example.com/1',
    },
  });
  assert.equal(handlers.get('network:cancel')(trustedEvent, 'links-ipc-1'), true);
  assert.equal(capturedSignal.aborted, true);
  await assert.rejects(pendingCheck, (error) => isAbortError(error));
  assert.equal(networkOperations.has('links-ipc-1'), false);

  // OpenCaselist IPC handler rejects subframe and forwards operationId to registry
  registerOpenCaselist({
    ipcMain,
    session: {
      fromPartition: () => ({
        setPermissionRequestHandler: () => {},
        setPermissionCheckHandler: () => {},
        webRequest: { onHeadersReceived: () => {} },
      }),
    },
    BrowserWindow: class {},
    dialog: {},
    getWindow: () => ({ webContents: mainWebContents }),
    getVaultRoot: () => '',
    networkOperations,
  });
  assert.throws(
    () =>
      handlers.get('opencaselist:list')(subFrameEvent, 'caselists', undefined, {
        operationId: 'oc-1',
      }),
    /only available to the application/
  );
});

test('renderer networkOperation helpers format progress and detect IPC abort errors', async () => {
  const {
    createOperationId,
    isAbortError: isRendererAbort,
    formatBytes,
    formatUrlHost,
  } = await import('../src/lib/shared/networkOperation.js');

  const id1 = createOperationId('evidence');
  const id2 = createOperationId('evidence');
  assert.match(id1, /^evidence-[a-zA-Z0-9_-]+$/);
  assert.notEqual(id1, id2);

  assert.equal(isRendererAbort(createAbortError()), true);
  assert.equal(
    isRendererAbort(
      new Error(
        "Error invoking remote method 'evidence:quoteSource': AbortError: Operation canceled."
      )
    ),
    true
  );
  assert.equal(isRendererAbort(new Error('Network failure')), false);

  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(1.5 * 1024 * 1024), '1.5 MB');

  assert.equal(
    formatUrlHost('https://example-energy-institute.org/report/2026'),
    'example-energy-institute.org'
  );
  assert.equal(formatUrlHost('not-a-url'), 'not-a-url');
});

test('network dialog source files keep Close and ModalBackdrop dismissal active while busy', async () => {
  const dialogsDir = path.join(__dirname, '..', 'src', 'components', 'dialogs');
  const [evidenceSrc, quoteSrc, caselistSrc] = await Promise.all([
    fs.readFile(path.join(dialogsDir, 'EvidenceCheckupDialog.jsx'), 'utf8'),
    fs.readFile(path.join(dialogsDir, 'QuoteVerificationDialog.jsx'), 'utf8'),
    fs.readFile(path.join(dialogsDir, 'OpenCaselistDialog.jsx'), 'utf8'),
  ]);

  assert.doesNotMatch(evidenceSrc, /onMouseDown=\{busy \? undefined : onClose\}/);
  assert.doesNotMatch(quoteSrc, /onMouseDown=\{busy \? undefined : onClose\}/);
  assert.doesNotMatch(caselistSrc, /if \(!busy\) \{\s*onClose\(\);/);
  assert.match(evidenceSrc, /<NetworkProgressStrip/);
  assert.match(quoteSrc, /<NetworkProgressStrip/);
  assert.match(caselistSrc, /<NetworkProgressStrip/);
});
