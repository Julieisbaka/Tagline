const { test } = require('node:test');
const assert = require('node:assert/strict');

test('platform settings provide complete localized instructions', () => {
  for (const target of ['win32', 'darwin', 'linux']) {
    const copy = require(`../src/platform/${target}.json`);
    assert.deepEqual(Object.keys(copy).sort(), ['en']);
    assert.deepEqual(
      Object.keys(copy.en).sort(),
      [
        'applyCssShortcut',
        'flowAssociation',
        'installButton',
        'installing',
        'installInstructions',
        'manualUninstall',
        'manualUninstallKeep',
        'manualUninstallRemove',
        'manualUpdate',
        'updates',
      ].sort()
    );
    for (const [key, value] of Object.entries(copy.en)) {
      assert.equal(typeof value, 'string');
      assert.equal(
        Boolean(value.trim()),
        !(key.startsWith('manualUninstall') && target === 'win32')
      );
    }
  }
});
