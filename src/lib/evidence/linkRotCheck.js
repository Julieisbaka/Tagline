/** Run a background/manual link check and record its attempt and outcome. */

import { DEFAULT_CHECKUP, citedUrls, scanCards, vaultHealthReport } from './evidenceCheckup.js';
import {
  classifyLinkResults,
  finishFailure,
  finishSuccess,
  readLinkRotState,
  startAttempt,
  writeLinkRotState,
} from './linkRotState.js';

export const INCONCLUSIVE_MESSAGE =
  'No conclusive link results; the cited sites may be temporarily unreachable.';

/**
 * Check the cited URLs of a vault once. A run with only unverified results is
 * treated as a temporary/network failure, not as a clean bill of health.
 * @returns {Promise<object>} `{ summary, results, reportPath }`.
 */
export async function runLinkRotCheck({
  contents,
  createFile,
  settings = DEFAULT_CHECKUP,
  checkLinks,
  now = new Date(),
  isCanceled = () => false,
  t = (text) => text,
}) {
  const cards = scanCards(contents);
  const urls = citedUrls(cards);
  if (!urls.length) {
    return { cards, results: {}, summary: classifyLinkResults(), reportPath: '' };
  }
  const options = { ...DEFAULT_CHECKUP, ...settings };
  const results = await checkLinks(urls, {
    timeoutSeconds: options.linkTimeoutSeconds,
    archiveFallback: options.archiveFallback,
  });
  const summary = classifyLinkResults(urls, results);
  if (isCanceled()) {
    throw Object.assign(new Error('Background link check was canceled.'), { kind: 'canceled' });
  }
  if (summary.inconclusive) {
    throw Object.assign(new Error(t(INCONCLUSIVE_MESSAGE)), { kind: 'network' });
  }
  const reportPath = await createFile(
    `Vault health report ${now.toISOString().slice(0, 10)}.tagdoc`,
    vaultHealthReport(cards, results, now)
  );
  return { cards, results, summary, reportPath };
}

/**
 * Run a check while persisting the attempt and final status. Manual calls use
 * this too, so they retry immediately even inside the background cooldown.
 */
export async function runRecordedLinkRotCheck({
  vaultKey,
  readState = readLinkRotState,
  writeState = writeLinkRotState,
  shouldRecord = () => true,
  ...options
}) {
  const record = (next) => {
    if (shouldRecord()) {
      writeState(next);
    }
  };
  record(startAttempt(readState(), vaultKey, Date.now()));
  try {
    const outcome = await runLinkRotCheck(options);
    record(finishSuccess(readState(), vaultKey, Date.now(), outcome.summary));
    return outcome;
  } catch (error) {
    record(
      finishFailure(readState(), vaultKey, Date.now(), {
        error: error.message,
        kind: error.kind,
      })
    );
    throw error;
  }
}
