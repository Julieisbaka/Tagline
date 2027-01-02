const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const {
  formatProgress,
  withTransformersEnv,
  bindWorkerQueue,
} = require('../electron/mlWorkerSupport.cjs');

test('withTransformersEnv deletes inherited HF tokens and configures cache-backed vs local folder paths', async (t) => {
  const previousToken = process.env.HF_TOKEN;
  const previousAccessToken = process.env.HF_ACCESS_TOKEN;
  t.after(() => {
    if (previousToken === undefined) {
      delete process.env.HF_TOKEN;
    } else {
      process.env.HF_TOKEN = previousToken;
    }
    if (previousAccessToken === undefined) {
      delete process.env.HF_ACCESS_TOKEN;
    } else {
      process.env.HF_ACCESS_TOKEN = previousAccessToken;
    }
  });

  process.env.HF_TOKEN = 'leaked-token';
  process.env.HF_ACCESS_TOKEN = 'leaked-access-token';

  const cacheEnv = {};
  const fakeFetch = async () => ({ ok: true });
  const cacheResult = await withTransformersEnv(
    {
      storage: path.join('data', 'semantic'),
      online: true,
      timeoutMs: 180000,
      loadTransformers: async () => ({ env: cacheEnv }),
      fetcher: fakeFetch,
    },
    async ({ env, allowRemoteModels }) => {
      assert.equal(process.env.HF_TOKEN, undefined);
      assert.equal(process.env.HF_ACCESS_TOKEN, undefined);
      assert.equal(env.allowLocalModels, true);
      assert.equal(env.allowRemoteModels, true);
      assert.equal(allowRemoteModels, true);
      assert.equal(env.cacheDir, path.join('data', 'semantic', 'models'));
      assert.equal(env.localModelPath, path.join('data', 'semantic', 'models'));
      assert.notEqual(env.fetch, fakeFetch);
      return 'cache-ok';
    }
  );
  assert.equal(cacheResult, 'cache-ok');
  assert.equal(cacheEnv.allowRemoteModels, false);
  assert.equal(cacheEnv.fetch, fakeFetch);

  const localEnv = { cacheDir: 'untouched' };
  const folder = path.join('custom', 'models', 'political-debate');
  await withTransformersEnv(
    {
      folder,
      online: true,
      timeoutMs: 600000,
      loadTransformers: async () => ({ env: localEnv }),
      fetcher: fakeFetch,
    },
    async ({ env, allowRemoteModels }) => {
      assert.equal(env.allowLocalModels, true);
      assert.equal(env.allowRemoteModels, false);
      assert.equal(allowRemoteModels, false);
      assert.equal(env.localModelPath, path.dirname(folder));
      assert.equal(env.cacheDir, 'untouched');
    }
  );
  assert.equal(localEnv.allowRemoteModels, false);
  assert.equal(localEnv.fetch, fakeFetch);
});

test('withTransformersEnv strips inherited authorization headers and pins Bearer tokens to huggingface.co', async () => {
  const calls = [];
  const fakeFetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true };
  };
  const env = {};

  await withTransformersEnv(
    {
      storage: 'cache',
      online: true,
      token: 'hf_secret_123',
      timeoutMs: 5000,
      loadTransformers: async () => ({ env }),
      fetcher: fakeFetch,
    },
    async () => {
      await env.fetch('https://huggingface.co/owner/model/resolve/main/config.json', {
        headers: { Authorization: 'Bearer inherited', 'X-Custom': 'keep' },
      });
      await env.fetch('https://cdn-lfs.huggingface.co/files/model.onnx', {
        headers: { Authorization: 'Bearer inherited', 'X-Custom': 'keep' },
      });
      await env.fetch('https://example.com/model.onnx', {
        headers: { authorization: 'Bearer inherited' },
      });
    }
  );

  assert.equal(calls.length, 3);
  assert.equal(calls[0].options.headers.get('authorization'), 'Bearer hf_secret_123');
  assert.equal(calls[0].options.headers.get('x-custom'), 'keep');
  assert.equal(calls[1].options.headers.get('authorization'), null);
  assert.equal(calls[1].options.headers.get('x-custom'), 'keep');
  assert.equal(calls[2].options.headers.get('authorization'), null);

  calls.length = 0;
  await withTransformersEnv(
    {
      storage: 'cache',
      online: true,
      token: '',
      timeoutMs: 5000,
      loadTransformers: async () => ({ env }),
      fetcher: fakeFetch,
    },
    async () => {
      await env.fetch('https://huggingface.co/owner/model/resolve/main/config.json', {
        headers: { Authorization: 'Bearer inherited' },
      });
    }
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers.get('authorization'), null);
});

test('withTransformersEnv wires AbortSignal.timeout and composes caller AbortSignal', async () => {
  const signals = [];
  const fakeFetch = async (_url, options) => {
    signals.push(options.signal);
    return { ok: true };
  };
  const env = {};

  await withTransformersEnv(
    {
      storage: 'cache',
      online: true,
      timeoutMs: 5000,
      loadTransformers: async () => ({ env }),
      fetcher: fakeFetch,
    },
    async () => {
      await env.fetch('https://huggingface.co/model');
      const controller = new AbortController();
      await env.fetch('https://huggingface.co/model', { signal: controller.signal });
      assert.equal(signals[1].aborted, false);
      controller.abort(new Error('caller cancelled'));
      assert.equal(signals[1].aborted, true);
      assert.match(signals[1].reason.message, /caller cancelled/);
    }
  );

  assert.equal(signals.length, 2);
  assert.ok(signals[0] instanceof AbortSignal);
  assert.equal(signals[0].aborted, false);

  let timedOutSignal;
  await withTransformersEnv(
    {
      storage: 'cache',
      online: true,
      timeoutMs: 20,
      loadTransformers: async () => ({ env }),
      fetcher: async (_url, options) => {
        timedOutSignal = options.signal;
        await new Promise((resolve) => setTimeout(resolve, 60));
        return { ok: true };
      },
    },
    async () => {
      await env.fetch('https://huggingface.co/slow');
    }
  );
  assert.equal(timedOutSignal.aborted, true);
  assert.equal(timedOutSignal.reason.name, 'TimeoutError');
});

test('withTransformersEnv restores env.allowRemoteModels and env.fetch on failure', async () => {
  const env = {};
  const fakeFetch = async () => ({ ok: true });

  await assert.rejects(
    withTransformersEnv(
      {
        storage: 'cache',
        online: true,
        timeoutMs: 5000,
        loadTransformers: async () => ({ env }),
        fetcher: fakeFetch,
      },
      async () => {
        assert.equal(env.allowRemoteModels, true);
        assert.notEqual(env.fetch, fakeFetch);
        throw new Error('download boom');
      }
    ),
    /download boom/
  );

  assert.equal(env.allowRemoteModels, false);
  assert.equal(env.fetch, fakeFetch);
});

test('formatProgress and progress_callback format progress and status messages consistently', async () => {
  assert.equal(
    formatProgress({ status: 'progress', file: 'model.onnx', progress: 42.6 }, 'fallback'),
    'Downloading model.onnx: 43%'
  );
  assert.equal(
    formatProgress({ status: 'progress', file: 'model.onnx' }, 'fallback'),
    'Downloading model.onnx: 0%'
  );
  assert.equal(
    formatProgress({ status: 'ready', file: 'tokenizer.json' }, 'fallback'),
    'ready: tokenizer.json'
  );
  assert.equal(
    formatProgress({ status: 'initiate' }, 'Xenova/all-MiniLM-L6-v2'),
    'initiate: Xenova/all-MiniLM-L6-v2'
  );

  const reported = [];
  await withTransformersEnv(
    {
      storage: 'cache',
      online: false,
      timeoutMs: 5000,
      report: (detail) => reported.push(detail),
      fallbackLabel: 'repo/model',
      loadTransformers: async () => ({ env: {} }),
      fetcher: async () => ({ ok: true }),
    },
    async ({ progress_callback }) => {
      progress_callback({ status: 'initiate' });
      progress_callback({ status: 'progress', file: 'weights.onnx', progress: 99.4 });
      progress_callback({ status: 'done', file: 'weights.onnx' });
    }
  );

  assert.deepEqual(reported, [
    'initiate: repo/model',
    'Downloading weights.onnx: 99%',
    'done: weights.onnx',
  ]);
});

test('bindWorkerQueue serializes messages, forwards progress, and isolates errors', async () => {
  const port = new EventEmitter();
  const posted = [];
  const pending = new Map();
  port.postMessage = (message) => {
    posted.push(message);
    if (!message.progress) {
      const resolve = pending.get(message.id);
      if (resolve) {
        pending.delete(message.id);
        resolve(message);
      }
    }
  };

  const events = [];
  bindWorkerQueue(port, {
    errorPrefix: 'Worker failed',
    handle: async (message, report) => {
      events.push(`start:${message.id}`);
      report(`working:${message.id}`);
      if (message.delay) {
        await new Promise((resolve) => setTimeout(resolve, message.delay));
      }
      if (message.fail) {
        events.push(`fail:${message.id}`);
        throw new Error(message.fail);
      }
      events.push(`end:${message.id}`);
      return `ok:${message.id}`;
    },
  });

  const send = (message) =>
    new Promise((resolve) => {
      pending.set(message.id, resolve);
      port.emit('message', message);
    });

  const [first, second, third] = await Promise.all([
    send({ id: 1, delay: 25 }),
    send({ id: 2, fail: 'bad input' }),
    send({ id: 3 }),
  ]);

  assert.deepEqual(events, ['start:1', 'end:1', 'start:2', 'fail:2', 'start:3', 'end:3']);
  assert.deepEqual(first, { id: 1, result: 'ok:1' });
  assert.deepEqual(second, { id: 2, error: 'Worker failed: bad input' });
  assert.deepEqual(third, { id: 3, result: 'ok:3' });
  assert.deepEqual(posted, [
    { id: 1, progress: 'working:1' },
    { id: 1, result: 'ok:1' },
    { id: 2, progress: 'working:2' },
    { id: 2, error: 'Worker failed: bad input' },
    { id: 3, progress: 'working:3' },
    { id: 3, result: 'ok:3' },
  ]);
});
