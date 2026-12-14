const { test } = require('node:test');
const assert = require('node:assert/strict');

test('pinned note and folder paths follow file and folder renames without changing siblings', async () => {
  const { renameFavorites, removeFavorites } = await import('../src/lib/vault/useFavorites.js');
  const paths = [
    'Folder',
    'Folder/Note.tagdoc',
    'Folder/Nested/Other.tagdoc',
    'Folder2/Note.tagdoc',
  ];
  assert.deepEqual(renameFavorites(paths, 'Folder', 'Moved'), [
    'Moved',
    'Moved/Note.tagdoc',
    'Moved/Nested/Other.tagdoc',
    'Folder2/Note.tagdoc',
  ]);
  assert.deepEqual(renameFavorites(paths, 'Folder/Note.tagdoc', 'Folder/Renamed.tagdoc'), [
    'Folder',
    'Folder/Renamed.tagdoc',
    'Folder/Nested/Other.tagdoc',
    'Folder2/Note.tagdoc',
  ]);
  assert.deepEqual(removeFavorites(paths, 'Folder'), ['Folder2/Note.tagdoc']);
  assert.deepEqual(paths, [
    'Folder',
    'Folder/Note.tagdoc',
    'Folder/Nested/Other.tagdoc',
    'Folder2/Note.tagdoc',
  ]);
});

test('pins read results tell missing, saved and corrupted files apart', async () => {
  const { parsePinsResult } = await import('../src/lib/vault/useFavorites.js');
  assert.deepEqual(parsePinsResult(null), {
    favorites: null,
    pinnedTabs: null,
    corrupted: false,
  });
  assert.deepEqual(parsePinsResult({ favorites: ['a.tagdoc'], pinnedTabs: ['b.tagdoc'] }), {
    favorites: ['a.tagdoc'],
    pinnedTabs: ['b.tagdoc'],
    corrupted: false,
  });
  assert.deepEqual(parsePinsResult({ favorites: [], pinnedTabs: [], corrupted: true }), {
    favorites: [],
    pinnedTabs: [],
    corrupted: true,
  });
});

test('pin failures report read and write errors separately', async () => {
  const { pinErrorDetail } = await import('../src/lib/vault/useFavorites.js');
  const error = new Error('disk gone');
  assert.equal(pinErrorDetail('load', error), 'Could not load pinned items: disk gone');
  assert.equal(pinErrorDetail('save', error), 'Could not save pinned items: disk gone');
});

test('pin writes drop entries the writer rejects and cap the list', async () => {
  const { sanitizePinPaths } = await import('../src/lib/vault/useFavorites.js');
  assert.deepEqual(
    sanitizePinPaths([
      'a.tagdoc',
      '',
      '  ',
      '/abs.tagdoc',
      'C:/win.tagdoc',
      'a\\b.tagdoc',
      '../up.tagdoc',
      'a/../b.tagdoc',
    ]),
    ['a.tagdoc']
  );
  assert.deepEqual(sanitizePinPaths(['a.tagdoc', 'a.tagdoc', ' b.tagdoc ']), [
    'a.tagdoc',
    'b.tagdoc',
  ]);
  assert.deepEqual(sanitizePinPaths(['a.tagdoc', 'b.tagdoc', 'c.tagdoc'], 2), [
    'b.tagdoc',
    'c.tagdoc',
  ]);
});
