const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('changing speech stops prep timers without clearing their remaining time', async () => {
  const source = await fs.promises.readFile(
    path.join(__dirname, '..', 'src', 'components', 'Timer.jsx'),
    'utf8'
  );
  const body = source.match(/const selectSpeech = \(i\) => \{([\s\S]*?)\n  \};/)?.[1];
  assert.ok(body, 'selectSpeech should exist');
  assert.match(body, /aff\.stop\(\)/);
  assert.match(body, /neg\.stop\(\)/);
  assert.doesNotMatch(body, /aff\.reset\(/);
  assert.doesNotMatch(body, /neg\.reset\(/);
  assert.match(body, /main\.reset\(/);
});

test('timer state restores only valid values for the active format', async () => {
  const { normalizeTimerState } = await import('../src/lib/speech/timerState.js');
  const format = {
    prep: 8,
    speeches: [
      ['1AC', 8],
      ['1NC', 10],
    ],
  };

  assert.deepEqual(
    normalizeTimerState(
      {
        format: 'highschool',
        speech: 1,
        remaining: 321,
        affRemaining: 99,
        negRemaining: 0,
      },
      'highschool',
      format
    ),
    {
      format: 'highschool',
      speech: 1,
      remaining: 321,
      affRemaining: 99,
      negRemaining: 0,
    }
  );
  assert.deepEqual(
    normalizeTimerState(
      {
        format: 'college',
        speech: 1,
        remaining: 10,
        affRemaining: 10,
      },
      'highschool',
      format
    ),
    {
      format: 'highschool',
      speech: 0,
      remaining: 480,
      affRemaining: 480,
      negRemaining: 480,
    }
  );
});
