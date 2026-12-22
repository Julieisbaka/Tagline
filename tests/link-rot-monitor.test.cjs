const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tagdoc, heading, text } = require('./helpers/tagdoc.cjs');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-11-29T12:00:00Z');
const KEY = '/vault';

test('linkRot state validates records', async () => {
  const state = await import('../src/lib/evidence/linkRotState.js');
  const normalized = state.normalizeLinkRotState({
    enabled: 'yes',
    vaults: {
      [KEY]: {
        status: 'bogus',
        attemptedAt: 'not a time',
        completedAt: NOW - DAY,
        failureKind: 'network',
        deadCount: -2,
      },
    },
  });
  assert.equal(normalized.enabled, false);
  assert.equal(normalized.vaults[KEY].status, 'idle');
  assert.equal(normalized.vaults[KEY].attemptedAt, 0);
  assert.equal(normalized.vaults[KEY].completedAt, NOW - DAY);
  assert.equal(normalized.vaults[KEY].failureKind, 'network');
  assert.equal(normalized.vaults[KEY].deadCount, 0);
  assert.equal(state.normalizeRetryCooldownMs(0), HOUR);
  assert.equal(state.normalizeRetryCooldownMs(999), 168 * HOUR);
});

test('background scheduling follows an explicit cooldown and weekly interval', async () => {
  const s = await import('../src/lib/evidence/linkRotState.js');
  const policy = { intervalMs: 7 * DAY, cooldownMs: HOUR };
  const fresh = s.normalizeLinkRotState({});
  assert.equal(s.shouldRunBackgroundCheck(fresh, KEY, NOW, policy), true);
  assert.equal(s.shouldRunBackgroundCheck(fresh, '', NOW, policy), false);

  const completed = s.finishSuccess(fresh, KEY, NOW - DAY);
  assert.equal(s.shouldRunBackgroundCheck(completed, KEY, NOW), false);
  assert.equal(s.shouldRunBackgroundCheck(completed, KEY, NOW + 6 * DAY), true);

  const failed = s.finishFailure(completed, KEY, NOW, { error: 'offline' });
  assert.equal(s.shouldRunBackgroundCheck(failed, KEY, NOW + 30 * 60 * 1000), false);
  assert.equal(s.shouldRunBackgroundCheck(failed, KEY, NOW + HOUR), true);

  const running = s.startAttempt(failed, KEY, NOW);
  assert.equal(s.shouldRunBackgroundCheck(running, KEY, NOW + 2 * HOUR), false);

  const interrupted = s.reconcileStaleRuns(running, NOW + 10 * 60 * 1000);
  assert.equal(interrupted.vaults[KEY].status, 'failed');
  assert.equal(interrupted.vaults[KEY].failureKind, 'canceled');
  assert.equal(s.shouldRunBackgroundCheck(interrupted, KEY, NOW + 10 * 60 * 1000 + HOUR), true);
});

test('attempts, completions, failures and cancellation update the right timestamps', async () => {
  const s = await import('../src/lib/evidence/linkRotState.js');
  const original = s.normalizeLinkRotState({ vaults: { [KEY]: { completedAt: NOW - 7 * DAY } } });
  const attempted = s.startAttempt(original, KEY, NOW);
  assert.equal(attempted.vaults[KEY].status, 'running');
  assert.equal(attempted.vaults[KEY].attemptedAt, NOW);
  assert.equal(attempted.vaults[KEY].completedAt, NOW - 7 * DAY);

  const failed = s.finishFailure(attempted, KEY, NOW + 1000, {
    error: 'timed out',
    kind: 'network',
  });
  assert.equal(failed.vaults[KEY].status, 'failed');
  assert.equal(failed.vaults[KEY].failedAt, NOW + 1000);
  assert.equal(failed.vaults[KEY].completedAt, NOW - 7 * DAY);

  const succeeded = s.finishSuccess(failed, KEY, NOW + 2000, { dead: 2, unverified: 1 });
  assert.equal(succeeded.vaults[KEY].status, 'completed');
  assert.equal(succeeded.vaults[KEY].completedAt, NOW + 2000);
  assert.equal(succeeded.vaults[KEY].deadCount, 2);
  assert.equal(succeeded.vaults[KEY].unverifiedCount, 1);

  const canceled = s.cancelAttempt(s.startAttempt(succeeded, KEY, NOW + 3000), KEY, NOW + 4000);
  assert.equal(canceled.vaults[KEY].status, 'failed');
  assert.equal(canceled.vaults[KEY].failureKind, 'canceled');
  assert.equal(canceled.vaults[KEY].failedAt, NOW + 4000);
  assert.equal(canceled.vaults[KEY].completedAt, NOW + 2000);
  assert.equal(s.cancelAttempt(succeeded, KEY, NOW + 5000), succeeded);

  const cleared = s.clearVaultStatus(canceled, KEY);
  assert.equal(s.getVaultRecord(cleared, KEY).status, 'idle');
});

test('classifyLinkResults separates temporary failures from confirmed dead links', async () => {
  const { classifyLinkResults } = await import('../src/lib/evidence/linkRotState.js');
  const urls = ['https://example.com/ok', 'https://example.com/gone', 'https://example.com/slow'];
  const mixed = classifyLinkResults(urls, {
    [urls[0]]: { status: 'ok' },
    [urls[1]]: { status: 'dead', reason: 'HTTP 404' },
    [urls[2]]: { status: 'unverified', reason: 'timed out' },
  });
  assert.deepEqual(mixed, {
    total: 3,
    ok: 1,
    dead: 1,
    unverified: 1,
    skipped: 0,
    inconclusive: false,
  });
  const offline = classifyLinkResults(urls, {
    [urls[0]]: { status: 'unverified' },
    [urls[1]]: { status: 'unverified' },
    [urls[2]]: { status: 'unverified' },
  });
  assert.equal(offline.inconclusive, true);
  const skipped = classifyLinkResults([urls[0]], { [urls[0]]: { status: 'skipped' } });
  assert.equal(skipped.inconclusive, false);
});

test('runLinkRotCheck reports dead links but treats all-unverified runs as failures', async () => {
  const { runLinkRotCheck } = await import('../src/lib/evidence/linkRotCheck.js');
  const contents = {
    'a.tagdoc': tagdoc([
      {
        type: 'card',
        content: [
          heading('One', 4),
          {
            type: 'citation',
            attrs: { author: 'Smith', year: '2020', url: 'https://example.com/gone' },
            content: [text('Smith 2020')],
          },
        ],
      },
      {
        type: 'card',
        content: [
          heading('Two', 4),
          {
            type: 'citation',
            attrs: { author: 'Jones', year: '2021', url: 'https://example.com/slow' },
            content: [text('Jones 2021')],
          },
        ],
      },
    ]),
  };
  const urls = ['https://example.com/gone', 'https://example.com/slow'];
  const created = [];
  const createFile = async (name, text) => {
    created.push({ name, text });
    return `reports/${name}`;
  };
  const dead = await runLinkRotCheck({
    contents,
    createFile,
    checkLinks: async () => ({
      [urls[0]]: { status: 'dead', reason: 'HTTP 404' },
      [urls[1]]: { status: 'unverified', reason: 'timed out' },
    }),
    now: new Date(NOW),
  });
  assert.deepEqual(dead.summary, {
    total: 2,
    ok: 0,
    dead: 1,
    unverified: 1,
    skipped: 0,
    inconclusive: false,
  });
  assert.equal(created.length, 1);
  assert.equal(created[0].name, 'Vault health report 2026-11-29.tagdoc');
  assert.equal(JSON.parse(created[0].text).type, 'tagline-document');
  assert.ok(created[0].text.includes(urls[0]));

  created.length = 0;
  await assert.rejects(
    runLinkRotCheck({
      contents,
      createFile,
      checkLinks: async () => ({
        [urls[0]]: { status: 'unverified' },
        [urls[1]]: { status: 'unverified' },
      }),
    }),
    (error) => error.kind === 'network' && /temporarily unreachable/.test(error.message)
  );
  assert.equal(created.length, 0);

  const empty = await runLinkRotCheck({ contents: {}, createFile, checkLinks: async () => ({}) });
  assert.equal(empty.summary.total, 0);
  assert.equal(empty.reportPath, '');
});

test('manual checks bypass the cooldown and cancellation is never overwritten', async () => {
  const s = await import('../src/lib/evidence/linkRotState.js');
  const { runRecordedLinkRotCheck } = await import('../src/lib/evidence/linkRotCheck.js');
  let state = s.finishFailure(s.normalizeLinkRotState({ enabled: true }), KEY, NOW, {
    error: 'offline',
    kind: 'network',
  });
  const readState = () => state;
  const writeState = (next) => {
    state = next;
  };
  const contents = {
    'a.tagdoc': tagdoc([
      {
        type: 'card',
        content: [
          heading('One', 4),
          {
            type: 'citation',
            attrs: { author: 'Smith', year: '2020', url: 'https://example.com/a' },
            content: [text('Smith 2020')],
          },
        ],
      },
    ]),
  };
  const outcome = await runRecordedLinkRotCheck({
    vaultKey: KEY,
    contents,
    readState,
    writeState,
    createFile: async (name) => name,
    checkLinks: async () => ({ 'https://example.com/a': { status: 'ok' } }),
  });
  assert.equal(outcome.summary.dead, 0);
  assert.equal(state.vaults[KEY].status, 'completed');
  assert.ok(state.vaults[KEY].completedAt > 0);

  state = s.startAttempt(state, KEY, Date.now());
  let canceled = true;
  await assert.rejects(
    runRecordedLinkRotCheck({
      vaultKey: KEY,
      contents,
      readState,
      writeState,
      isCanceled: () => canceled,
      shouldRecord: () => !canceled,
      checkLinks: async () => ({ 'https://example.com/a': { status: 'ok' } }),
    }),
    (error) => error.kind === 'canceled'
  );
  assert.equal(state.vaults[KEY].status, 'running');
  canceled = true;
  state = s.cancelAttempt(state, KEY, Date.now());
  assert.equal(state.vaults[KEY].status, 'failed');
  assert.equal(state.vaults[KEY].failureKind, 'canceled');
});
