const { test } = require('node:test');
const assert = require('node:assert/strict');

test('timer presets copy and paste as JSON', async () => {
  const { presetFromJson, presetToJson } = await import('../src/lib/speech/timerPresets.js');
  const preset = {
    label: 'Policy',
    prep: 3,
    speeches: [
      ['1AC', 8],
      ['1NC', 8],
    ],
  };
  assert.deepEqual(presetFromJson(presetToJson(preset)), preset);
  assert.throws(() => presetFromJson('not json'), /not valid/);
  assert.throws(() => presetFromJson('{}'), /missing/);
  assert.throws(
    () => presetFromJson(JSON.stringify({ name: 'X', prep: 1, speeches: [['A', 0]] })),
    /invalid speech/
  );
});

test('extension timer presets use namespaced IDs and exclude disabled or failed extensions', async () => {
  const { extensionTimerPresets } = await import('../src/lib/speech/timerPresets.js');
  assert.deepEqual(
    extensionTimerPresets([
      {
        id: 'debate-tools',
        name: 'Debate Tools',
        enabled: true,
        contributes: {
          timerPresets: [
            {
              id: 'policy',
              label: 'Policy round',
              prep: 8,
              speeches: [{ label: '1AC', minutes: 8 }],
            },
          ],
        },
      },
      { id: 'disabled', enabled: false, contributes: { timerPresets: [{ id: 'hidden' }] } },
      {
        id: 'broken',
        enabled: true,
        error: 'failed',
        contributes: { timerPresets: [{ id: 'hidden' }] },
      },
    ]),
    [
      {
        id: 'ext:debate-tools:policy',
        label: 'Debate Tools: Policy round',
        prep: 8,
        speeches: [['1AC', 8]],
        extensionId: 'debate-tools',
      },
    ]
  );
});
