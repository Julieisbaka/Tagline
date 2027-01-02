function createAbortError(message = 'Operation canceled.') {
  return Object.assign(new Error(message), { name: 'AbortError', code: 'ABORT_ERR' });
}

function isAbortError(error) {
  return Boolean(error && (error.name === 'AbortError' || error.code === 'ABORT_ERR'));
}

function normalizeOperationId(value) {
  if (value === undefined || value === null || value === '') {
    return '';
  }
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) {
    throw new Error('Invalid operation ID.');
  }
  return value;
}

function createOperationRegistry() {
  const operations = new Map();

  function register(operationId, sender) {
    const id = normalizeOperationId(operationId);
    if (!id) {
      return { operationId: '', signal: undefined, cleanup: () => {} };
    }
    const existing = operations.get(id);
    if (existing) {
      operations.delete(id);
      existing.controller.abort(createAbortError());
    }
    const controller = new AbortController();
    operations.set(id, { controller, sender });
    return {
      operationId: id,
      signal: controller.signal,
      cleanup: () => {
        if (operations.get(id)?.controller === controller) {
          operations.delete(id);
        }
      },
    };
  }

  function cancel(operationId) {
    const id = normalizeOperationId(operationId);
    if (!id) {
      return false;
    }
    const entry = operations.get(id);
    if (!entry) {
      return false;
    }
    operations.delete(id);
    entry.controller.abort(createAbortError());
    return true;
  }

  function cancelAll() {
    for (const [id, entry] of operations.entries()) {
      operations.delete(id);
      entry.controller.abort(createAbortError());
    }
  }

  function has(operationId) {
    return operations.has(operationId);
  }

  function emitProgress(sender, payload) {
    if (!sender || (typeof sender.isDestroyed === 'function' && sender.isDestroyed())) {
      return;
    }
    sender.send('network:progress', payload);
  }

  return {
    register,
    cancel,
    cancelAll,
    has,
    emitProgress,
  };
}

module.exports = {
  createAbortError,
  isAbortError,
  normalizeOperationId,
  createOperationRegistry,
};
