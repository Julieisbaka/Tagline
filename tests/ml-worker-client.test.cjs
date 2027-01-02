const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { createMlWorkerClient, hasModelFiles } = require('../electron/mlWorkerClient.cjs');

function createFakeWorkerClass() {
  const instances = [];
  class FakeWorker extends EventEmitter {
    constructor(...args) {
      super();
      this.args = args;
      this.messages = [];
      this.terminated = 0;
      this.terminatePromise = null;
      instances.push(this);
    }
    postMessage(message) {
      this.messages.push(message);
    }
    terminate() {
      this.terminated++;
      return this.terminatePromise || Promise.resolve();
    }
  }
  return { FakeWorker, instances };
}

test('hasModelFiles returns true when all files exist, false on ENOENT, and rethrows other errors', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-ml-files-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const files = ['config.json', path.join('onnx', 'model.onnx')];
  assert.equal(await hasModelFiles(root, files), false);

  await fs.mkdir(path.join(root, 'onnx'), { recursive: true });
  await fs.writeFile(path.join(root, 'config.json'), '{}');
  assert.equal(await hasModelFiles(root, files), false);

  await fs.writeFile(path.join(root, 'onnx', 'model.onnx'), 'weights');
  assert.equal(await hasModelFiles(root, files), true);

  // Using a regular file as the directory triggers ENOTDIR (non-ENOENT) and must rethrow.
  const regularFile = path.join(root, 'not-a-dir');
  await fs.writeFile(regularFile, 'plain file');
  await assert.rejects(hasModelFiles(regularFile, ['config.json']), (error) => {
    assert.notEqual(error.code, 'ENOENT');
    return true;
  });
});

test('createMlWorkerClient lazily spawns workers, forwards or omits options, tracks progress, and rejects while busy', async () => {
  const { FakeWorker, instances } = createFakeWorkerClass();
  const client = createMlWorkerClient({
    Worker: FakeWorker,
    workerPath: '/fake/worker.cjs',
    workerOptions: { workerData: { storage: '/tmp/store' } },
    initialDetail: 'Not downloaded.',
    busyMessage: 'Worker is busy.',
    exitMessage: (code) => `Worker exited (${code}).`,
    readyDetail: 'Worker ready.',
    setReadyOnReply: true,
    failOnIdleExit: false,
  });

  assert.equal(instances.length, 0);
  assert.deepEqual(client.getState(), {
    busy: false,
    ready: false,
    detail: 'Not downloaded.',
    error: '',
  });

  const first = client.request({ type: 'load' });
  assert.equal(instances.length, 1);
  assert.deepEqual(instances[0].args, [
    '/fake/worker.cjs',
    { workerData: { storage: '/tmp/store' } },
  ]);
  assert.deepEqual(instances[0].messages, [{ type: 'load', id: 1 }]);
  assert.deepEqual(client.status(), { ready: false, busy: true });

  assert.throws(() => client.request({ type: 'embed' }), /Worker is busy\./);

  instances[0].emit('message', { progress: 'Downloading 50%' });
  assert.equal(client.getState().detail, 'Downloading 50%');
  assert.equal(client.getState().busy, true);

  instances[0].emit('message', { id: 1, result: { ok: true } });
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual(client.getState(), {
    busy: false,
    ready: true,
    detail: 'Worker ready.',
    error: '',
  });

  // Omitting workerOptions invokes new Worker(workerPath) with a single argument.
  const { FakeWorker: NoOptsWorker, instances: noOptsInstances } = createFakeWorkerClass();
  const noOptsClient = createMlWorkerClient({
    Worker: NoOptsWorker,
    workerPath: '/fake/nli.cjs',
    initialDetail: 'Model not loaded.',
    busyMessage: 'Busy.',
    exitMessage: (code) => `Exited (${code}).`,
    setReadyOnReply: false,
    failOnIdleExit: true,
  });
  const req = noOptsClient.request({ type: 'load' });
  assert.deepEqual(noOptsInstances[0].args, ['/fake/nli.cjs']);
  noOptsInstances[0].emit('message', { id: 1, result: { loaded: true } });
  assert.deepEqual(await req, { loaded: true });
  // setReadyOnReply: false leaves ready untouched.
  assert.equal(noOptsClient.getState().ready, false);
  assert.equal(noOptsClient.getState().detail, 'Model not loaded.');
});

test('createMlWorkerClient handles reply errors and both failOnIdleExit modes', async () => {
  // Mode 1: failOnIdleExit = false (embeddings behavior)
  const { FakeWorker: IdleOkWorker, instances: idleOkInstances } = createFakeWorkerClass();
  const idleOkClient = createMlWorkerClient({
    Worker: IdleOkWorker,
    workerPath: '/fake/embed.cjs',
    initialDetail: 'Initial.',
    busyMessage: 'Busy.',
    exitMessage: (code) => `Embed exited (${code}).`,
    readyDetail: 'Ready.',
    setReadyOnReply: true,
    failOnIdleExit: false,
  });

  const errReq = idleOkClient.request({ type: 'load' });
  idleOkInstances[0].emit('message', { id: 1, error: 'Download failed' });
  await assert.rejects(errReq, /Download failed/);
  assert.deepEqual(idleOkClient.getState(), {
    busy: false,
    ready: false,
    detail: 'Initial.',
    error: 'Download failed',
  });

  const okReq = idleOkClient.request({ type: 'load' });
  idleOkInstances[0].emit('message', { id: 2, result: { ready: true } });
  await okReq;
  assert.equal(idleOkClient.getState().ready, true);

  // Idle exit clears ready without setting error.
  idleOkInstances[0].emit('exit', 0);
  assert.deepEqual(idleOkClient.getState(), {
    busy: false,
    ready: false,
    detail: 'Ready.',
    error: '',
  });

  // Exit while a request is pending still fails and rejects the pending request.
  const inflight = idleOkClient.request({ type: 'search' });
  assert.equal(idleOkInstances.length, 2);
  idleOkInstances[1].emit('exit', 137);
  await assert.rejects(inflight, /Embed exited \(137\)\./);
  assert.equal(idleOkClient.getState().error, 'Embed exited (137).');
  assert.equal(idleOkClient.getState().busy, false);

  // Mode 2: failOnIdleExit = true (NLI / summarization behavior)
  const { FakeWorker: FailIdleWorker, instances: failIdleInstances } = createFakeWorkerClass();
  const failIdleClient = createMlWorkerClient({
    Worker: FailIdleWorker,
    workerPath: '/fake/summary.cjs',
    initialDetail: 'Initial.',
    busyMessage: 'Busy.',
    exitMessage: (code) => `Summary exited (${code}).`,
    readyDetail: 'Summary ready.',
    setReadyOnReply: true,
    failOnIdleExit: true,
  });

  const loadReq = failIdleClient.request({ type: 'load' });
  failIdleInstances[0].emit('message', { id: 1, result: { ready: true } });
  await loadReq;
  assert.equal(failIdleClient.getState().ready, true);

  failIdleInstances[0].emit('exit', 1);
  assert.deepEqual(failIdleClient.getState(), {
    busy: false,
    ready: false,
    detail: 'Summary ready.',
    error: 'Summary exited (1).',
  });
});

test('createMlWorkerClient ignores stale worker events after stop or error', async () => {
  const { FakeWorker, instances } = createFakeWorkerClass();
  const client = createMlWorkerClient({
    Worker: FakeWorker,
    workerPath: '/fake/worker.cjs',
    initialDetail: 'Initial.',
    busyMessage: 'Busy.',
    exitMessage: (code) => `Exited (${code}).`,
    readyDetail: 'Ready.',
    setReadyOnReply: true,
    failOnIdleExit: true,
  });

  const first = client.request({ type: 'load' });
  const staleWorker = instances[0];
  await client.stop('Stopped.');
  await assert.rejects(first, /The model was unloaded\./);
  assert.equal(staleWorker.terminated, 1);

  // Start a new worker and verify stale events from the old worker are ignored.
  const second = client.request({ type: 'load' });
  assert.equal(instances.length, 2);
  staleWorker.emit('message', { progress: 'Stale progress' });
  staleWorker.emit('message', { id: 2, error: 'Stale error' });
  staleWorker.emit('error', new Error('Stale crash'));
  staleWorker.emit('exit', 9);
  assert.equal(client.getState().busy, true);
  assert.equal(client.getState().error, '');
  assert.equal(client.getState().detail, 'Stopped.');

  instances[1].emit('message', { id: 2, result: 'ok' });
  assert.equal(await second, 'ok');
  assert.equal(client.getState().ready, true);

  // Active worker error rejects pending request and clears worker reference.
  const third = client.request({ type: 'run' });
  instances[1].emit('error', new Error('Worker crashed'));
  await assert.rejects(third, /Worker crashed/);
  assert.equal(client.getState().busy, false);
  assert.equal(client.getState().ready, false);
  assert.equal(client.getState().error, 'Worker crashed');
});

test('createMlWorkerClient unload sequences termination before afterTerminate and clears busy in finally', async () => {
  const { FakeWorker, instances } = createFakeWorkerClass();
  const client = createMlWorkerClient({
    Worker: FakeWorker,
    workerPath: '/fake/worker.cjs',
    initialDetail: 'Initial.',
    busyMessage: 'Busy.',
    exitMessage: (code) => `Exited (${code}).`,
    readyDetail: 'Ready.',
    setReadyOnReply: true,
    failOnIdleExit: false,
  });

  // Safe terminateOnQuit before any worker is spawned.
  client.terminateOnQuit();

  const loadReq = client.request({ type: 'load' });
  await assert.rejects(
    client.unload({ busyError: 'Wait for current task.' }),
    /Wait for current task\./
  );
  instances[0].emit('message', { id: 1, result: { ready: true } });
  await loadReq;

  const events = [];
  let resolveTerminate;
  instances[0].terminatePromise = new Promise((resolve) => {
    resolveTerminate = () => {
      events.push('terminated');
      resolve();
    };
  });

  const unloadPromise = client.unload({
    busyError: 'Wait for current task.',
    afterTerminate: async () => {
      events.push('afterTerminate');
      assert.equal(client.getState().busy, true);
      assert.equal(client.getState().ready, false);
      assert.equal(client.getState().detail, 'Model not loaded.');
    },
  });

  assert.equal(client.getState().busy, true);
  assert.deepEqual(events, []);
  await assert.rejects(client.unload({ busyError: 'Already unloading.' }), /Already unloading\./);

  resolveTerminate();
  await unloadPromise;
  assert.deepEqual(events, ['terminated', 'afterTerminate']);
  assert.deepEqual(client.getState(), {
    busy: false,
    ready: false,
    detail: 'Model not loaded.',
    error: '',
  });

  // Busy is cleared in finally even if afterTerminate throws.
  await assert.rejects(
    client.unload({
      afterTerminate: async () => {
        throw new Error('Cache removal failed');
      },
    }),
    /Cache removal failed/
  );
  assert.equal(client.getState().busy, false);

  // terminateOnQuit terminates an active worker.
  const nextReq = client.request({ type: 'load' });
  instances[1].emit('message', { id: 2, result: { ready: true } });
  await nextReq;
  client.terminateOnQuit();
  assert.equal(instances[1].terminated, 1);
  assert.equal(client.getState().ready, false);
});
