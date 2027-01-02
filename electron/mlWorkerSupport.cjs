const path = require('node:path');

const HUGGINGFACE_ORIGIN = 'https://huggingface.co';
const defaultLoadTransformers = () => import('@huggingface/transformers');

function formatProgress(progress, fallbackLabel) {
  return progress.status === 'progress'
    ? `Downloading ${progress.file}: ${Math.round(progress.progress || 0)}%`
    : `${progress.status}: ${progress.file || fallbackLabel}`;
}

function createProgressCallback(report, fallbackLabel) {
  return (progress) => report(formatProgress(progress, fallbackLabel));
}

async function withTransformersEnv(
  {
    storage,
    folder,
    online = false,
    token = '',
    timeoutMs,
    report,
    fallbackLabel = '',
    loadTransformers = defaultLoadTransformers,
    fetcher = globalThis.fetch,
  },
  work
) {
  const transformers = await loadTransformers();
  const { env } = transformers;
  // Do not use credentials inherited from the environment.
  delete process.env.HF_TOKEN;
  delete process.env.HF_ACCESS_TOKEN;
  env.allowLocalModels = true;
  if (folder) {
    env.localModelPath = path.dirname(folder);
    env.allowRemoteModels = false;
  } else {
    const modelsDir = path.join(storage, 'models');
    env.cacheDir = modelsDir;
    env.localModelPath = modelsDir;
    env.allowRemoteModels = Boolean(online);
  }
  env.fetch = async (url, options = {}) => {
    const headers = new Headers(options.headers);
    headers.delete('authorization');
    // Only send a user token to the actual Hugging Face origin.
    if (token && new URL(url).origin === HUGGINGFACE_ORIGIN) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    return fetcher(url, { ...options, headers, signal });
  };
  const progress_callback = report ? createProgressCallback(report, fallbackLabel) : undefined;
  try {
    return await work({
      transformers,
      env,
      allowRemoteModels: env.allowRemoteModels,
      progress_callback,
    });
  } finally {
    env.allowRemoteModels = false;
    env.fetch = fetcher;
  }
}

function bindWorkerQueue(parentPort, { errorPrefix, handle }) {
  let queue = Promise.resolve();
  parentPort.on('message', (message) => {
    queue = queue.then(async () => {
      const report = (detail) => parentPort.postMessage({ id: message.id, progress: detail });
      try {
        const result = await handle(message, report);
        parentPort.postMessage({ id: message.id, result });
      } catch (error) {
        parentPort.postMessage({
          id: message.id,
          error: `${errorPrefix}: ${error.message}`,
        });
      }
    });
  });
}

module.exports = {
  formatProgress,
  createProgressCallback,
  withTransformersEnv,
  bindWorkerQueue,
};
