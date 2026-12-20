const { performance } = require('node:perf_hooks');

function rejectAfter(ms, message) {
  let timer;
  const promise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return { promise, cancel: () => clearTimeout(timer) };
}

// A condition that never settles must still hit the deadline. Awaiting it
// directly lets one hung executeJavaScript pin the process until an outer kill.
async function waitFor(
  condition,
  { timeout = 10000, interval = 20, message = 'Timed out', details } = {}
) {
  const deadline = performance.now() + timeout;
  let lastError;
  while (performance.now() < deadline) {
    const remaining = deadline - performance.now();
    const limit = rejectAfter(remaining, `${message}: condition did not settle`);
    const pending = Promise.resolve().then(condition);
    pending.catch(() => {});
    try {
      const value = await Promise.race([pending, limit.promise]);
      if (value) {
        return value;
      }
    } catch (error) {
      lastError = error;
      if (performance.now() >= deadline) {
        break;
      }
    } finally {
      limit.cancel();
    }
    const after = deadline - performance.now();
    if (after <= 0) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(interval, after)));
  }

  let diagnostic = '';
  if (details) {
    const limit = rejectAfter(1000, 'timed out');
    try {
      diagnostic = await Promise.race([Promise.resolve().then(details), limit.promise]);
    } catch (error) {
      diagnostic = `\nCould not collect diagnostics: ${error.message}`;
    } finally {
      limit.cancel();
    }
  }
  throw new Error(`${message}${diagnostic}`, { cause: lastError });
}

function rendererWait(js, { timeout = 10000, details } = {}) {
  return (code, label = code) =>
    waitFor(() => js(code), {
      timeout,
      message: `Timed out: ${label}`,
      details: details && (() => details(code)),
    });
}

module.exports = { waitFor, rendererWait };
