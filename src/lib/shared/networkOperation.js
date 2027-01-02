let fallbackCounter = 0;

export function createOperationId(prefix = 'net') {
  const safePrefix = String(prefix || 'net').replace(/[^a-zA-Z0-9_-]/g, '') || 'net';
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${safePrefix}-${globalThis.crypto.randomUUID()}`;
  }
  fallbackCounter += 1;
  return `${safePrefix}-${Date.now().toString(36)}-${fallbackCounter}`;
}

export function isAbortError(error) {
  if (!error) {
    return false;
  }
  if (error.name === 'AbortError' || error.code === 'ABORT_ERR') {
    return true;
  }
  const message = typeof error.message === 'string' ? error.message : String(error);
  return /\bAbortError\b|Operation canceled/i.test(message);
}

export function cancelOperation(operationId) {
  if (!operationId) {
    return Promise.resolve(false);
  }
  const cancel = globalThis.window?.api?.cancelNetworkOperation;
  if (typeof cancel !== 'function') {
    return Promise.resolve(false);
  }
  return Promise.resolve(cancel(operationId)).catch(() => false);
}

export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) {
    return '0 B';
  }
  if (value < 1024) {
    return `${Math.round(value)} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatUrlHost(url) {
  if (!url || typeof url !== 'string') {
    return '';
  }
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}
