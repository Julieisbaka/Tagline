const { Worker } = require('node:worker_threads');
const path = require('node:path');
const { modelCache } = require('./modelCache.cjs');
const { createMlWorkerClient, hasModelFiles } = require('./mlWorkerClient.cjs');
const { createMainFrameIpc } = require('./main/ipcGuard.cjs');

const MODEL = 'Xenova/long-t5-tglobal-base-16384-book-summary';
const MODEL_FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  path.join('onnx', 'encoder_model_quantized.onnx'),
  path.join('onnx', 'decoder_model_merged_quantized.onnx'),
];

function registerSummarization({ app, ipcMain, readConfig, assertMainFrameSender }) {
  const ipc = createMainFrameIpc(ipcMain, assertMainFrameSender, 'Summarization');
  const storage = path.join(app.getPath('userData'), 'summarization');
  const modelDir = path.join(storage, 'models', ...MODEL.split('/'));
  const cache = modelCache(app.getPath('userData'), 'summarization');
  const client = createMlWorkerClient({
    Worker,
    workerPath: path.join(__dirname, 'summarizationWorker.cjs'),
    workerOptions: { workerData: { storage, model: MODEL } },
    initialDetail: 'Model not downloaded yet.',
    busyMessage: 'A summary model task is already running. Please wait.',
    exitMessage: (code) => `Summary worker exited (${code}).`,
    readyDetail: 'Model ready. Summaries run locally.',
    setReadyOnReply: true,
    failOnIdleExit: true,
  });

  ipc.handle('summary:status', async () => {
    const state = client.getState();
    return {
      ...state,
      downloaded: state.ready || (await hasModelFiles(modelDir, MODEL_FILES)),
      model: MODEL,
    };
  });
  ipc.handle('summary:cacheSize', () => cache.size());
  ipc.handle('summary:manage', async (_e, remove) => {
    if (typeof remove !== 'boolean') {
      throw new Error('Invalid model operation.');
    }
    await client.unload({
      busyError: 'Wait for the summary task to finish.',
      afterTerminate: remove ? () => cache.remove(readConfig().nliModel?.folder) : undefined,
    });
  });
  ipc.handle('summary:load', async () => {
    const state = client.getState();
    if (state.busy) {
      throw new Error('A summary model task is already running. Please wait.');
    }
    if (state.ready) {
      return { ready: true, model: MODEL };
    }
    return client.request({ type: 'load' });
  });
  async function summarize(content) {
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('There is no document text to summarize.');
    }
    if (content.length > 500000) {
      throw new Error('The document is too long to summarize (500,000 characters maximum).');
    }
    if (!client.getState().ready) {
      throw new Error('Download and load the summary model first.');
    }
    return client.request({ type: 'summarize', content });
  }
  ipc.handle('summary:run', async (_event, content) => summarize(content));
  app.on('before-quit', () => {
    client.terminateOnQuit();
  });
  return { status: client.status, summarize };
}

module.exports = { registerSummarization, MODEL };
