const path = require('node:path');
const fs = require('node:fs/promises');

async function hasModelFiles(dir, files) {
  try {
    await Promise.all(files.map((file) => fs.access(path.join(dir, file))));
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

function createMlWorkerClient({
  Worker,
  workerPath,
  workerOptions,
  initialDetail,
  busyMessage,
  exitMessage,
  readyDetail = '',
  setReadyOnReply = true,
  failOnIdleExit = true,
}) {
  let worker = null;
  let sequence = 0;
  let state = { busy: false, ready: false, detail: initialDetail, error: '' };
  const pending = new Map();

  function stop(detail = 'Model not loaded.', busy = false) {
    const instance = worker;
    worker = null;
    for (const task of pending.values()) {
      task.reject(new Error('The model was unloaded.'));
    }
    pending.clear();
    state = { busy, ready: false, detail, error: '' };
    if (instance) {
      return instance.terminate();
    }
  }

  function ensureWorker() {
    if (worker) {
      return;
    }
    worker =
      workerOptions === undefined ? new Worker(workerPath) : new Worker(workerPath, workerOptions);
    const instance = worker;
    const fail = (error) => {
      if (worker !== instance) {
        return;
      }
      worker = null;
      state = { ...state, busy: false, ready: false, error: error.message };
      for (const task of pending.values()) {
        task.reject(error);
      }
      pending.clear();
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
        if (setReadyOnReply) {
          state = { ...state, ready: true, detail: readyDetail };
        }
        task.resolve(message.result);
      }
    });
    worker.on('error', fail);
    worker.on('exit', (code) => {
      if (worker !== instance) {
        return;
      }
      if (failOnIdleExit || pending.size > 0) {
        fail(new Error(exitMessage(code)));
        return;
      }
      state = { ...state, ready: false };
      worker = null;
    });
  }

  function request(message) {
    if (state.busy) {
      throw new Error(busyMessage);
    }
    ensureWorker();
    state = { ...state, busy: true, error: '' };
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      try {
        worker.postMessage({ ...message, id });
      } catch (error) {
        pending.delete(id);
        state = { ...state, busy: pending.size > 0, error: error.message };
        reject(error);
      }
    });
  }

  async function unload({ busyError = busyMessage, afterTerminate } = {}) {
    if (state.busy) {
      throw new Error(busyError);
    }
    state = { ...state, busy: true };
    try {
      await stop('Model not loaded.', true);
      if (afterTerminate) {
        await afterTerminate();
      }
    } finally {
      state = { ...state, busy: false };
    }
  }

  function terminateOnQuit() {
    return stop();
  }

  return {
    getState: () => ({ ...state }),
    setState: (patch) => {
      state = { ...state, ...patch };
    },
    status: () => ({ ready: state.ready, busy: state.busy }),
    request,
    stop,
    unload,
    terminateOnQuit,
  };
}

module.exports = { createMlWorkerClient, hasModelFiles };
