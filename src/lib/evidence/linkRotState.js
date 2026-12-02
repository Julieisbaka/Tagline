/**
 * State model for the opt-in weekly background link check.
 *
 * Each vault keeps a separate record so a failed or interrupted check can be
 * retried after a short cooldown instead of waiting for the next weekly run.
 * Only a successful run updates the completed timestamp.
 */

export const LINK_ROT_KEY = 'tagline.linkRot';
export const LINK_ROT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_RETRY_COOLDOWN_MS = 60 * 60 * 1000;
export const RUN_STALE_MS = 5 * 60 * 1000;
export const LINK_ROT_STATUSES = ['idle', 'running', 'failed', 'completed'];
const FAILURE_KINDS = ['network', 'error', 'canceled'];
const CHANGE_EVENT = 'tagline:linkrot-change';

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const timestamp = (value) => {
  const time = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(time) && time > 0 ? time : 0;
};
const count = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
};

/** Convert the configured retry cooldown in hours (1–168) to milliseconds. */
export function normalizeRetryCooldownMs(hours) {
  const value = Number(hours);
  if (!Number.isFinite(value) || value <= 0) {
    return DEFAULT_RETRY_COOLDOWN_MS;
  }
  return Math.min(168, Math.max(1, value)) * 60 * 60 * 1000;
}

function normalizeRecord(value) {
  const source = isObject(value) ? value : {};
  return {
    status: LINK_ROT_STATUSES.includes(source.status) ? source.status : 'idle',
    attemptedAt: timestamp(source.attemptedAt ?? source.attempted ?? source.last),
    completedAt: timestamp(source.completedAt ?? source.completed),
    failedAt: timestamp(source.failedAt ?? source.failed),
    error: typeof source.error === 'string' ? source.error : '',
    failureKind: FAILURE_KINDS.includes(source.failureKind) ? source.failureKind : '',
    deadCount: count(source.deadCount),
    unverifiedCount: count(source.unverifiedCount),
  };
}

/**
 * Validate persisted state and migrate the old single `last` timestamp, which
 * was written before the check ran and therefore could represent a failure.
 */
export function normalizeLinkRotState(raw = {}) {
  const source = isObject(raw) ? raw : {};
  const stored = isObject(source.vaults) ? source.vaults : {};
  const vaults = {};
  for (const [key, value] of Object.entries(stored)) {
    vaults[key] = normalizeRecord(value);
  }
  if (!Object.keys(stored).length && isObject(source.last)) {
    for (const [key, value] of Object.entries(source.last)) {
      vaults[key] = normalizeRecord({ attemptedAt: value });
    }
  }
  return { enabled: source.enabled === true, vaults };
}

/** A run left as `running` by a previous session cannot still be in flight. */
export function reconcileStaleRuns(state, nowMs = Date.now(), staleMs = RUN_STALE_MS) {
  const vaults = {};
  let changed = false;
  for (const [key, record] of Object.entries(state?.vaults || {})) {
    if (record.status === 'running' && nowMs - record.attemptedAt > staleMs) {
      vaults[key] = {
        ...record,
        status: 'failed',
        failureKind: 'canceled',
        failedAt: record.attemptedAt || nowMs,
        error: 'Background link check was interrupted.',
      };
      changed = true;
    } else {
      vaults[key] = record;
    }
  }
  return changed ? { ...state, vaults } : state;
}

let cachedRaw = null;
let cachedState = null;

/** Read the current state; return a stable snapshot for React subscriptions. */
export function readLinkRotState() {
  let raw = null;
  try {
    raw = globalThis.localStorage?.getItem(LINK_ROT_KEY) ?? null;
  } catch {
    // Storage can be unavailable in private contexts; keep an in-memory state.
  }
  if (raw === cachedRaw && cachedState) {
    return cachedState;
  }
  let parsed = {};
  if (raw !== null) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  }
  cachedRaw = raw;
  cachedState = reconcileStaleRuns(normalizeLinkRotState(parsed));
  return cachedState;
}

/** Persist state and notify subscribers in this window and other windows. */
export function writeLinkRotState(next) {
  const state = normalizeLinkRotState(next);
  const raw = JSON.stringify(state);
  cachedRaw = raw;
  cachedState = state;
  try {
    globalThis.localStorage?.setItem(LINK_ROT_KEY, raw);
  } catch {
    // Keep the in-memory state even when storage is unavailable.
  }
  if (
    typeof globalThis.window?.dispatchEvent === 'function' &&
    typeof globalThis.Event === 'function'
  ) {
    globalThis.window.dispatchEvent(new globalThis.Event(CHANGE_EVENT));
  }
  return state;
}

/** Subscribe to link-rot state changes (same window and other windows). */
export function subscribeLinkRot(listener) {
  const local = () => listener();
  const remote = (event) => {
    if (event.key === LINK_ROT_KEY) {
      listener();
    }
  };
  globalThis.window?.addEventListener?.(CHANGE_EVENT, local);
  globalThis.window?.addEventListener?.('storage', remote);
  return () => {
    globalThis.window?.removeEventListener?.(CHANGE_EVENT, local);
    globalThis.window?.removeEventListener?.('storage', remote);
  };
}

export function getVaultRecord(state, key) {
  return state?.vaults?.[key] || normalizeRecord();
}

function setVaultRecord(state, key, record) {
  const current = normalizeLinkRotState(state);
  return { ...current, vaults: { ...current.vaults, [key]: record } };
}

/**
 * Decide whether the background scheduler may start a check. A failure or
 * cancellation is retried after the configured cooldown; a completed check
 * waits for the weekly interval. Manual checks bypass this policy.
 */
export function shouldRunBackgroundCheck(
  state,
  key,
  nowMs = Date.now(),
  { intervalMs = LINK_ROT_INTERVAL_MS, cooldownMs = DEFAULT_RETRY_COOLDOWN_MS } = {}
) {
  if (!key) {
    return false;
  }
  const record = getVaultRecord(state, key);
  if (record.status === 'running') {
    return false;
  }
  if (record.status === 'failed') {
    const since = record.failedAt || record.attemptedAt;
    return !since || nowMs - since >= cooldownMs;
  }
  const since = record.completedAt || record.attemptedAt;
  return !since || nowMs - since >= intervalMs;
}

/** Record that a check started. The completed timestamp is left untouched. */
export function startAttempt(state, key, nowMs = Date.now()) {
  const record = getVaultRecord(state, key);
  return setVaultRecord(state, key, {
    ...record,
    status: 'running',
    attemptedAt: nowMs,
    failedAt: 0,
    error: '',
    failureKind: '',
  });
}

/** Only a successful run updates the completed timestamp. */
export function finishSuccess(state, key, nowMs = Date.now(), summary = {}) {
  const record = getVaultRecord(state, key);
  return setVaultRecord(state, key, {
    ...record,
    status: 'completed',
    completedAt: nowMs,
    failedAt: 0,
    error: '',
    failureKind: '',
    deadCount: summary.dead || 0,
    unverifiedCount: summary.unverified || 0,
  });
}

/** Failed runs keep the last completed timestamp and become retryable. */
export function finishFailure(
  state,
  key,
  nowMs = Date.now(),
  { error = '', kind = 'error', summary } = {}
) {
  const record = getVaultRecord(state, key);
  return setVaultRecord(state, key, {
    ...record,
    status: 'failed',
    failedAt: nowMs,
    error: String(error),
    failureKind: FAILURE_KINDS.includes(kind) ? kind : 'error',
    ...(summary ? { deadCount: summary.dead || 0, unverifiedCount: summary.unverified || 0 } : {}),
  });
}

/** A vault switch or unmount cancels an in-flight attempt, making it retryable. */
export function cancelAttempt(state, key, nowMs = Date.now()) {
  const record = getVaultRecord(state, key);
  if (record.status !== 'running') {
    return state;
  }
  return setVaultRecord(state, key, {
    ...record,
    status: 'failed',
    failedAt: nowMs,
    failureKind: 'canceled',
    error: 'Background link check was canceled by a vault switch.',
  });
}

/** Clear the visible status for a vault without disabling monitoring. */
export function clearVaultStatus(state, key) {
  if (!key || !state?.vaults?.[key]) {
    return state;
  }
  const vaults = { ...state.vaults };
  delete vaults[key];
  return { ...state, vaults };
}

/** Separate inconclusive network results from confirmed dead links. */
export function classifyLinkResults(urls = [], results = {}) {
  const summary = {
    total: urls.length,
    ok: 0,
    dead: 0,
    unverified: 0,
    skipped: 0,
    inconclusive: false,
  };
  for (const url of urls) {
    const status = results?.[url]?.status;
    if (status === 'ok') {
      summary.ok += 1;
    } else if (status === 'dead') {
      summary.dead += 1;
    } else if (status === 'skipped') {
      summary.skipped += 1;
    } else {
      summary.unverified += 1;
    }
  }
  summary.inconclusive =
    summary.total > 0 && summary.unverified > 0 && summary.ok + summary.dead === 0;
  return summary;
}
