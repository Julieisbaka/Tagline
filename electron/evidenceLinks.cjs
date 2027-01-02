const https = require('node:https');
const http = require('node:http');
const { publicLookup, validateUrl } = require('./citationMetadata.cjs');
const { createAbortError, isAbortError } = require('./networkOperations.cjs');

const MAX_URLS = 500;
const MAX_CONCURRENT = 4;
const MAX_REDIRECTS = 4;
const MAX_ARCHIVE_BYTES = 1024 * 1024;
const USER_AGENT = 'Tagline/0.0.1 EvidenceCheckup';
const DEAD_STATUSES = new Set([404, 410]);

/**
 * Send one request and resolve with the final response status, following redirects.
 * @param {URL} url - The URL to request; must already pass validateUrl.
 * @param {string} method - HTTP method, HEAD or GET.
 * @param {number} timeoutMs - Request timeout in milliseconds.
 * @param {number} [redirects] - Redirects already followed.
 * @param {AbortSignal} [signal] - Optional abort signal.
 * @returns {Promise<number>} - The HTTP status code.
 */
function probe(url, method, timeoutMs, redirects = 0, signal) {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) {
        return;
      }
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const request = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method,
        headers: { 'User-Agent': USER_AGENT, Accept: '*/*' },
        lookup: publicLookup,
      },
      (response) => {
        response.resume();
        if (signal?.aborted) {
          request.destroy(createAbortError());
          return finish(reject, createAbortError());
        }
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
          if (redirects >= MAX_REDIRECTS) {
            return finish(reject, new Error('too many redirects'));
          }
          try {
            finish(
              resolve,
              probe(
                validateUrl(new URL(response.headers.location, url).href),
                method,
                timeoutMs,
                redirects + 1,
                signal
              )
            );
          } catch (error) {
            finish(reject, error);
          }
          return;
        }
        finish(resolve, response.statusCode);
      }
    );
    const onAbort = () => {
      const error = createAbortError();
      request.destroy(error);
      finish(reject, error);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    request.setTimeout(timeoutMs, () =>
      request.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }))
    );
    request.on('error', (error) => {
      finish(reject, signal?.aborted ? createAbortError() : error);
    });
    request.on('close', () => {
      signal?.removeEventListener('abort', onAbort);
    });
    request.end();
  });
}

/**
 * Fetch the closest Wayback Machine snapshot of a URL, if one exists.
 * @param {string} address - The original URL.
 * @param {number} timeoutMs - Request timeout in milliseconds.
 * @param {AbortSignal} [signal] - Optional abort signal.
 * @returns {Promise<string>} - The archived snapshot URL, or an empty string.
 */
function archiveSnapshot(address, timeoutMs, signal) {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  const api = new URL('https://archive.org/wayback/available');
  api.searchParams.set('url', address);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) {
        return;
      }
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const request = https.get(
      api,
      { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } },
      (response) => {
        if (signal?.aborted) {
          request.destroy(createAbortError());
          return finish(reject, createAbortError());
        }
        if (response.statusCode !== 200) {
          response.resume();
          return finish(resolve, '');
        }
        const chunks = [];
        let received = 0;
        let truncated = false;
        response.on('data', (chunk) => {
          if (truncated || signal?.aborted) {
            return;
          }
          received += chunk.length;
          if (received > MAX_ARCHIVE_BYTES) {
            truncated = true;
            response.resume();
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on('error', () => {
          if (signal?.aborted) {
            finish(reject, createAbortError());
          } else {
            finish(resolve, '');
          }
        });
        response.on('end', () => {
          if (signal?.aborted) {
            return finish(reject, createAbortError());
          }
          if (truncated) {
            return finish(resolve, '');
          }
          try {
            const closest = JSON.parse(Buffer.concat(chunks).toString('utf8')).archived_snapshots
              ?.closest;
            const archived =
              closest?.available && typeof closest.url === 'string' ? closest.url : '';
            finish(resolve, archived.startsWith('https://web.archive.org/') ? archived : '');
          } catch {
            finish(resolve, '');
          }
        });
      }
    );
    const onAbort = () => {
      const error = createAbortError();
      request.destroy(error);
      finish(reject, error);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    request.setTimeout(timeoutMs, () => request.destroy());
    request.on('error', () => {
      if (signal?.aborted) {
        finish(reject, createAbortError());
      } else {
        finish(resolve, '');
      }
    });
    request.on('close', () => {
      signal?.removeEventListener('abort', onAbort);
    });
  });
}

/**
 * Check whether one cited URL still resolves.
 * @param {string} address - The cited URL.
 * @param {object} options - Timeout, archive-fallback, and abort signal settings.
 * @returns {Promise<object>} - `{ status, reason?, archiveUrl? }` where status is ok, dead, unverified, or skipped.
 */
async function checkUrl(address, { timeoutMs, archiveFallback, signal }) {
  if (signal?.aborted) {
    throw createAbortError();
  }
  let url;
  try {
    url = validateUrl(address);
  } catch (error) {
    return { status: 'skipped', reason: error.message };
  }
  try {
    let status = await probe(url, 'HEAD', timeoutMs, 0, signal);
    if ([405, 501].includes(status)) {
      status = await probe(url, 'GET', timeoutMs, 0, signal);
    }
    if (status >= 200 && status < 400) {
      return { status: 'ok' };
    }
    if (DEAD_STATUSES.has(status)) {
      const archiveUrl = archiveFallback ? await archiveSnapshot(address, timeoutMs, signal) : '';
      return { status: 'dead', reason: `HTTP ${status}`, archiveUrl };
    }
    return { status: 'unverified', reason: `HTTP ${status}` };
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) {
      throw createAbortError();
    }
    if (error.code === 'ENOTFOUND') {
      const archiveUrl = archiveFallback ? await archiveSnapshot(address, timeoutMs, signal) : '';
      return { status: 'dead', reason: 'domain not found', archiveUrl };
    }
    return { status: 'unverified', reason: error.message };
  }
}

/**
 * Check a list of cited URLs with bounded concurrency.
 * @param {string[]} urls - Citation URLs to check.
 * @param {object} [options] - `timeoutSeconds` (1–60), `archiveFallback`, `signal`, `onProgress`, `operationId`.
 * @returns {Promise<object>} - Map of URL to check result.
 */
async function checkLinks(urls, options = {}) {
  if (
    !Array.isArray(urls) ||
    urls.some((value) => typeof value !== 'string' || value.length > 2048)
  ) {
    throw new Error('Link check expects a list of URLs.');
  }
  const { signal, onProgress, operationId } = options;
  if (signal?.aborted) {
    throw createAbortError();
  }
  const unique = [...new Set(urls)].slice(0, MAX_URLS);
  const timeoutSeconds = Math.min(
    60,
    Math.max(1, Math.round(Number(options.timeoutSeconds) || 10))
  );
  const settings = {
    timeoutMs: timeoutSeconds * 1000,
    archiveFallback: options.archiveFallback !== false,
    signal,
  };
  const results = {};
  const total = unique.length;
  let completed = 0;
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      if (signal?.aborted) {
        throw createAbortError();
      }
      const address = unique[next++];
      results[address] = await checkUrl(address, settings);
      if (signal?.aborted) {
        throw createAbortError();
      }
      completed += 1;
      onProgress?.({ operationId, completed, total, currentUrl: address });
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT, unique.length) }, worker));
  return results;
}

module.exports = { checkLinks, checkUrl, probe, archiveSnapshot };
