const { Worker } = require('node:worker_threads');
const path = require('node:path');
const fs = require('node:fs/promises');
const defaults = require('../src/lib/settings/defaultSettings.json');
const { modelCache } = require('./modelCache.cjs');
const { createMlWorkerClient, hasModelFiles } = require('./mlWorkerClient.cjs');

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
  let tokenConfigured = false;
  let autoload = null;
  const client = createMlWorkerClient({
    Worker,
    workerPath: path.join(__dirname, 'embeddingWorker.cjs'),
    workerOptions: { workerData: { storage } },
    initialDetail: 'Model not downloaded yet.',
    busyMessage: 'An embedding task is already running. Please wait for it to finish.',
    exitMessage: (code) => `Embedding worker exited (${code}).`,
    readyDetail: 'Model ready. Embeddings run locally.',
    setReadyOnReply: true,
    failOnIdleExit: false,
  });

  const modelDownloaded = () => hasModelFiles(modelDir, MODEL_FILES);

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
    const state = client.getState();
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
    const state = client.getState();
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
    await client.unload({
      busyError: 'Wait for the embedding task to finish.',
      afterTerminate: remove ? () => cache.remove(readConfig().nliModel?.folder) : undefined,
    });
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
    const state = client.getState();
    if (state.busy) {
      throw new Error('An embedding task is already running. Please wait for it to finish.');
    }
    if (state.ready) {
      return { ready: true, model: MODEL };
    }
    client.setState({ busy: true });
    let token;
    try {
      token = await readToken();
    } finally {
      client.setState({ busy: false });
    }
    return client.request({ type: 'download', token });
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
      // The renderer's search index produces every searchable note type. JSON documents (.tagdoc) and flow/canvas notes
      // must be accepted here or hybrid search rejects the whole request.
      for (const [file, content] of Object.entries(documents)) {
        if (!/\.(tagdoc|flow|canvas)$/i.test(file) || typeof content !== 'string') {
          throw new Error('Invalid search document.');
        }
      }
      return client.request({ type: 'search', query: query.trim(), documents, vault, maxResults });
    }
  );
  app.on('before-quit', () => {
    client.terminateOnQuit();
  });

  // Load an already-downloaded model in the background so search is ready without visiting Settings.
  async function loadDownloaded() {
    if (!(await modelDownloaded())) {
      return;
    }
    const state = client.getState();
    if (
      readConfig().lowResourceMode ||
      !(readConfig().modelAutoload ?? defaults.modelAutoload) ||
      state.busy ||
      state.ready
    ) {
      return;
    }
    client.setState({ detail: 'Loading downloaded model...' });
    await client.request({ type: 'load' });
  }
  autoload = (
    !readConfig().lowResourceMode && (readConfig().modelAutoload ?? defaults.modelAutoload)
      ? loadDownloaded()
      : Promise.resolve()
  )
    .catch((e) => {
      client.setState({ busy: false, ready: false, error: e.message });
      console.error('Model autoload failed:', e);
    })
    .finally(() => {
      autoload = null;
    });
  return {
    readToken,
    status: client.status,
    embed: async (text) => {
      if (typeof text !== 'string' || !text.trim() || text.length > 10000) {
        throw new Error('Provide text of 1 to 10,000 characters to embed.');
      }
      if (!client.getState().ready) {
        throw new Error('Load the embedding model in Settings first.');
      }
      return client.request({ type: 'embed', text });
    },
  };
}

module.exports = { registerEmbeddings };
