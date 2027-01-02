const { Worker } = require('node:worker_threads');
const path = require('node:path');
const { modelCache, withModelPathsLock } = require('./modelCache.cjs');
const { createMlWorkerClient, hasModelFiles } = require('./mlWorkerClient.cjs');
const { createMainFrameIpc } = require('./main/ipcGuard.cjs');

const DEFAULT_REPO = 'Appleinteligence/Political_DEBATE_large_v1.0-onnx';
const MODEL_FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  path.join('onnx', 'model_quantized.onnx'),
];
const REPO_PATTERN = /^[A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}$/;

function validateAnalysis(request) {
  if (
    !request ||
    typeof request !== 'object' ||
    typeof request.premise !== 'string' ||
    !Array.isArray(request.hypotheses)
  ) {
    throw new Error('Invalid analysis request.');
  }
  const premise = request.premise.trim();
  if (!premise) {
    throw new Error('There is no text to analyze.');
  }
  if (premise.length > 200000) {
    throw new Error('The text is too long to analyze (200,000 characters maximum).');
  }
  const hypotheses = request.hypotheses
    .map((h) => (typeof h === 'string' ? h.trim() : ''))
    .filter(Boolean);
  if (!hypotheses.length) {
    throw new Error('Enter at least one hypothesis.');
  }
  if (hypotheses.length > 10 || hypotheses.some((h) => h.length > 400)) {
    throw new Error('Use at most 10 hypotheses of up to 400 characters each.');
  }
  return { premise, hypotheses };
}

// The Political DEBATE classifier is heavy, so nothing here runs until the user
// explicitly loads it and submits a hypothesis.
function registerNli({
  app,
  ipcMain,
  dialog,
  getWindow,
  readConfig,
  writeConfig,
  readToken,
  assertMainFrameSender,
}) {
  const ipc = createMainFrameIpc(ipcMain, assertMainFrameSender, 'Political DEBATE analysis');
  const storage = path.join(app.getPath('userData'), 'political-debate');
  const cache = modelCache(app.getPath('userData'), 'political-debate');
  const client = createMlWorkerClient({
    Worker,
    workerPath: path.join(__dirname, 'nliWorker.cjs'),
    initialDetail: 'Model not loaded.',
    busyMessage: 'The Political DEBATE model is busy. Please wait for it to finish.',
    exitMessage: (code) => `Political DEBATE worker exited (${code}).`,
    setReadyOnReply: false,
    failOnIdleExit: true,
  });

  const source = () => {
    const saved = readConfig().nliModel || {};
    if (typeof saved.folder === 'string' && path.isAbsolute(saved.folder)) {
      return { folder: saved.folder };
    }
    return {
      repo:
        typeof saved.repo === 'string' && REPO_PATTERN.test(saved.repo) ? saved.repo : DEFAULT_REPO,
    };
  };
  const cacheDir = (repo) => path.join(storage, 'models', ...repo.split('/'));
  const downloaded = async () => {
    const current = source();
    return hasModelFiles(current.folder || cacheDir(current.repo), MODEL_FILES);
  };

  ipc.handle('nli:status', async () => {
    const state = client.getState();
    return {
      ...state,
      source: source(),
      defaultRepo: DEFAULT_REPO,
      downloaded: state.ready || (await downloaded()),
    };
  });
  ipc.handle('nli:setRepo', async (_e, repo) => {
    if (typeof repo !== 'string') {
      throw new Error('Invalid model repository.');
    }
    const clean = repo.trim() || DEFAULT_REPO;
    if (!REPO_PATTERN.test(clean)) {
      throw new Error('Enter a Hugging Face model ID such as owner/model-name.');
    }
    if (client.getState().busy) {
      throw new Error('Wait for the current model task to finish.');
    }
    client.setState({ busy: true });
    try {
      await withModelPathsLock(async () => {
        await writeConfig({ nliModel: { repo: clean } });
        await client.stop('Model not loaded.', true);
      });
    } finally {
      client.setState({ busy: false });
    }
    return source();
  });
  ipc.handle('nli:chooseFolder', async () => {
    if (client.getState().busy) {
      throw new Error('Wait for the current model task to finish.');
    }
    client.setState({ busy: true });
    try {
      return await withModelPathsLock(async () => {
        const result = await dialog.showOpenDialog(getWindow(), {
          title: 'Choose a converted Political DEBATE ONNX folder',
          properties: ['openDirectory'],
        });
        if (result.canceled || !result.filePaths[0]) {
          return null;
        }
        const folder = result.filePaths[0];
        if (!(await hasModelFiles(folder, MODEL_FILES))) {
          throw new Error(
            `That folder must contain ${MODEL_FILES.join(', ')}. Run scripts/convert-political-debate.py to create it.`
          );
        }
        await writeConfig({ nliModel: { folder } });
        await client.stop('Model not loaded.', true);
        return source();
      });
    } finally {
      client.setState({ busy: false });
    }
  });
  ipc.handle('nli:load', async () => {
    const state = client.getState();
    if (state.busy) {
      throw new Error('The Political DEBATE model is busy. Please wait for it to finish.');
    }
    if (state.ready) {
      return { ready: true };
    }
    client.setState({ busy: true });
    let message;
    try {
      const current = source();
      const online = !current.folder && !(await downloaded());
      client.setState({ detail: online ? 'Starting download...' : 'Loading model...' });
      message = {
        type: 'load',
        source: current,
        storage,
        online,
        token: online ? await readToken() : '',
      };
    } finally {
      client.setState({ busy: false });
    }
    const result = await client.request(message);
    client.setState({ ready: true, detail: 'Model ready. Analysis runs locally.' });
    return result;
  });
  ipc.handle('nli:unload', async () => {
    await client.unload({ busyError: 'Wait for the current model task to finish.' });
    return { ready: false };
  });
  ipc.handle('nli:cacheSize', () => cache.size());
  ipc.handle('nli:removeCache', async () => {
    await client.unload({
      busyError: 'Wait for the current model task to finish.',
      afterTerminate: () => cache.remove(source().folder),
    });
  });
  async function analyze(payload) {
    const valid = validateAnalysis(payload);
    if (!client.getState().ready) {
      throw new Error('Load the Political DEBATE model first.');
    }
    const result = await client.request({ type: 'analyze', ...valid });
    client.setState({ detail: 'Model ready. Analysis runs locally.' });
    return result;
  }
  ipc.handle('nli:analyze', async (_e, payload) => analyze(payload));
  app.on('before-quit', () => client.terminateOnQuit());
  return { status: client.status, analyze };
}

module.exports = { registerNli, validateAnalysis, DEFAULT_REPO, REPO_PATTERN };
