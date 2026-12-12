const { Worker } = require('node:worker_threads');
const path = require('node:path');
const fs = require('node:fs/promises');
const defaults = require('../src/lib/settings/defaultSettings.json');
const { modelCache } = require('./modelCache.cjs');

const MODEL = 'Xenova/all-MiniLM-L6-v2';
const MODEL_FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  path.join('onnx', 'model_quantized.onnx'),
];

function registerEmbeddings({
  app,
  ipcMain,
  safeStorage,
  getVaultRoot,
  readConfig,
  writeConfig,
  assertMainFrameSender,
}) {
  const storage = path.join(app.getPath('userData'), 'semantic-search');
  const tokenFile = path.join(storage, 'huggingface-token.bin');
  const modelDir = path.join(storage, 'models', ...MODEL.split('/'));
  const cache = modelCache(app.getPath('userData'), 'semantic-search');
  let worker;
  let sequence = 0;
  let tokenConfigured = false;
  let state = { busy: false, ready: false, detail: 'Model not downloaded yet.', error: '' };
  let autoload = null;
  const pending = new Map();

  async function modelDownloaded() {
    try {
      await Promise.all(MODEL_FILES.map((file) => fs.access(path.join(modelDir, file))));
      return true;
    } catch (e) {
      if (e.code === 'ENOENT') {
        return false;
      }
      throw e;
    }
  }

  async function readToken() {
    let encrypted;
    try {
      encrypted = await fs.readFile(tokenFile);
    } catch (e) {
      if (e.code === 'ENOENT') {
        tokenConfigured = false;
        return '';
      }
      throw e;
    }
    tokenConfigured = true;
    if (!(await safeStorage.isAsyncEncryptionAvailable())) {
      throw new Error('OS credential encryption is unavailable.');
    }
    try {
      return (await safeStorage.decryptStringAsync(encrypted)).result;
    } catch (e) {
      throw new Error(
        `Cannot decrypt the saved token. Re-enter or remove it in Settings. ${e.message}`
      );
    }
  }

  function ensureWorker() {
    if (worker) {
      return;
    }
    worker = new Worker(path.join(__dirname, 'embeddingWorker.cjs'), { workerData: { storage } });
    const instance = worker;
    const fail = (e) => {
      if (worker !== instance) {
        return;
      }
      state = { ...state, busy: false, ready: false, error: e.message };
      for (const task of pending.values()) {
        task.reject(e);
      }
      pending.clear();
      worker = null;
    };
    worker.on('message', (message) => {
      if (worker !== instance) {
        return;
      }
      if (message.progress) {
        state = { ...state, detail: message.progress };
        return;
      }
      const task = pending.get(message.id);
      if (!task) {
        return;
      }
      pending.delete(message.id);
      state = { ...state, busy: pending.size > 0, error: message.error || '' };
      if (message.error) {
        task.reject(new Error(message.error));
      } else {
        state.ready = true;
        state.detail = 'Model ready. Embeddings run locally.';
        task.resolve(message.result);
      }
    });
    worker.on('error', fail);
    worker.on('exit', (code) => {
      if (worker !== instance) {
        return;
      }
      if (pending.size) {
        fail(new Error(`Embedding worker exited (${code}).`));
      } else {
        state = { ...state, ready: false };
      }
      worker = null;
    });
  }

  function request(message) {
    if (state.busy) {
      throw new Error('An embedding task is already running. Please wait for it to finish.');
    }
    ensureWorker();
    state = { ...state, busy: true, error: '' };
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      worker.postMessage({ ...message, id });
    });
  }

  ipcMain.handle('embeddings:status', async () => {
    // Inspect presence, but never return the saved token to the renderer.
    try {
      await fs.access(tokenFile);
      tokenConfigured = true;
    } catch (e) {
      if (e.code !== 'ENOENT') {
        throw e;
      }
      tokenConfigured = false;
    }
    return {
      ...state,
      downloaded: state.ready || (await modelDownloaded()),
      autoload: readConfig().modelAutoload ?? defaults.modelAutoload,
      tokenConfigured,
      encryptionAvailable: await safeStorage.isAsyncEncryptionAvailable(),
    };
  });
  ipcMain.handle('embeddings:autoload', async (_e, enabled) => {
    if (typeof enabled !== 'boolean') {
      throw new Error('Invalid model autoload preference.');
    }
    await writeConfig({ modelAutoload: enabled });
    if (enabled && !readConfig().lowResourceMode && !state.ready && !state.busy) {
      await loadDownloaded();
    }
    return { autoload: enabled };
  });
  ipcMain.handle('embeddings:lowResource:get', (event) => {
    assertMainFrameSender(event);
    return readConfig().lowResourceMode === true;
  });
  ipcMain.handle('embeddings:lowResource:set', async (_e, enabled) => {
    assertMainFrameSender(_e);
    if (typeof enabled !== 'boolean') {
      throw new Error('Invalid low-resource preference.');
    }
    await writeConfig({ lowResourceMode: enabled });
    return enabled;
  });
  ipcMain.handle('embeddings:cacheSize', (event) => {
    assertMainFrameSender(event);
    return cache.size();
  });
  ipcMain.handle('embeddings:manage', async (_e, remove) => {
    assertMainFrameSender(_e);
    if (typeof remove !== 'boolean') {
      throw new Error('Invalid model operation.');
    }
    await autoload;
    if (state.busy) {
      throw new Error('Wait for the embedding task to finish.');
    }
    state = { ...state, busy: true };
    try {
      const instance = worker;
      worker = null;
      state = { busy: true, ready: false, detail: 'Model not loaded.', error: '' };
      if (instance) {
        await instance.terminate();
      }
      if (remove) {
        await cache.remove(readConfig().nliModel?.folder);
      }
    } finally {
      state = { ...state, busy: false };
    }
  });
  ipcMain.handle('embeddings:token', async (_e, token) => {
    if (typeof token !== 'string') {
      throw new Error('Invalid Hugging Face token.');
    }
    const clean = token.trim();
    if (!clean) {
      await fs.rm(tokenFile, { force: true });
      tokenConfigured = false;
    } else {
      if (!/^hf_[A-Za-z0-9]+$/.test(clean)) {
        throw new Error('Expected a Hugging Face token beginning with hf_.');
      }
      if (!(await safeStorage.isAsyncEncryptionAvailable())) {
        throw new Error('OS credential encryption is unavailable; token was not saved.');
      }
      await fs.mkdir(storage, { recursive: true });
      await fs.writeFile(tokenFile, await safeStorage.encryptStringAsync(clean), { mode: 0o600 });
      tokenConfigured = true;
    }
    return { tokenConfigured };
  });
  ipcMain.handle('embeddings:download', async () => {
    await autoload;
    if (state.busy) {
      throw new Error('An embedding task is already running. Please wait for it to finish.');
    }
    if (state.ready) {
      return { ready: true, model: MODEL };
    }
    state = { ...state, busy: true };
    let token;
    try {
      token = await readToken();
    } finally {
      state = { ...state, busy: false };
    }
    return request({ type: 'download', token });
  });
  ipcMain.handle(
    'embeddings:search',
    async (_e, { query, documents, maxResults = defaults.searchMaxResults }) => {
      await autoload;
      const vault = getVaultRoot();
      if (!vault) {
        throw new Error('Open a vault first.');
      }
      if (
        typeof query !== 'string' ||
        !query.trim() ||
        !documents ||
        Array.isArray(documents) ||
        !Number.isInteger(maxResults) ||
        maxResults < 1 ||
        maxResults > 1000
      ) {
        throw new Error('Invalid semantic search request.');
      }
      // The renderer's search index produces every searchable note type, not
      // just legacy Markdown. JSON documents (.tagdoc) and flow/canvas notes
      // must be accepted here or hybrid search rejects the whole request.
      for (const [file, content] of Object.entries(documents)) {
        if (!/\.(md|tagdoc|flow|canvas)$/i.test(file) || typeof content !== 'string') {
          throw new Error('Invalid search document.');
        }
      }
      return request({ type: 'search', query: query.trim(), documents, vault, maxResults });
    }
  );
  app.on('before-quit', () => {
    if (worker) {
      worker.terminate();
    }
  });

  // Load an already-downloaded model in the background so search is ready without visiting Settings.
  async function loadDownloaded() {
    if (!(await modelDownloaded())) {
      return;
    }
    if (
      readConfig().lowResourceMode ||
      !(readConfig().modelAutoload ?? defaults.modelAutoload) ||
      state.busy ||
      state.ready
    ) {
      return;
    }
    state = { ...state, detail: 'Loading downloaded model...' };
    await request({ type: 'load' });
  }
  autoload = (
    !readConfig().lowResourceMode && (readConfig().modelAutoload ?? defaults.modelAutoload)
      ? loadDownloaded()
      : Promise.resolve()
  )
    .catch((e) => {
      state = { ...state, busy: false, ready: false, error: e.message };
      console.error('Model autoload failed:', e);
    })
    .finally(() => {
      autoload = null;
    });
  return {
    readToken,
    status: () => ({ ready: state.ready, busy: state.busy }),
    embed: async (text) => {
      if (typeof text !== 'string' || !text.trim() || text.length > 10000) {
        throw new Error('Provide text of 1 to 10,000 characters to embed.');
      }
      if (!state.ready) {
        throw new Error('Load the embedding model in Settings first.');
      }
      return request({ type: 'embed', text });
    },
  };
}

module.exports = { registerEmbeddings };
