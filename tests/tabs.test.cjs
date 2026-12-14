const { test } = require('node:test');
const assert = require('node:assert/strict');

test('workspace tabs restore only valid vault-relative paths and known tab kinds', async () => {
  const { restoreTabs } = await import('../src/lib/vault/useTabs.js');
  const restored = restoreTabs({
    tabs: [
      { id: 'one', kind: 'file', path: 'Folder/Note.tagdoc', stale: true },
      { id: 'graph', kind: 'graph' },
    ],
    activeId: 'graph',
  });
  assert.deepEqual(restored, {
    tabs: [
      { id: 'one', kind: 'file', path: 'Folder/Note.tagdoc' },
      { id: 'graph', kind: 'graph' },
    ],
    activeId: 'graph',
    warning: null,
  });
  for (const saved of [
    null,
    { tabs: {} },
    { tabs: [{ id: 'one', kind: 'unknown' }], activeId: null },
    { tabs: [{ id: 'one', kind: 'file', path: '../outside.tagdoc' }], activeId: null },
    { tabs: [{ id: 'one', kind: 'file', path: 'C:\\outside.tagdoc' }], activeId: null },
    {
      tabs: [
        { id: 'same', kind: 'graph' },
        { id: 'same', kind: 'file', path: 'Note.tagdoc' },
      ],
      activeId: null,
    },
    {
      tabs: [
        { id: 'one', kind: 'graph' },
        { id: 'two', kind: 'graph' },
      ],
      activeId: null,
    },
  ]) {
    assert.throws(() => restoreTabs(saved));
  }
});

test('workspace tabs recover when the saved active ID no longer exists', async () => {
  const { restoreTabs } = await import('../src/lib/vault/useTabs.js');
  const expected = {
    tabs: [{ id: 'one', kind: 'file', path: 'Note.tagdoc' }],
    activeId: 'one',
    warning: 'The saved active tab was unavailable; the first open tab was selected.',
  };
  assert.deepEqual(
    restoreTabs({
      tabs: [{ id: 'one', kind: 'file', path: 'Note.tagdoc' }],
      activeId: 'deleted',
    }),
    expected
  );
  assert.deepEqual(
    restoreTabs({
      tabs: [{ id: 'one', kind: 'file', path: 'Note.tagdoc' }],
      activeId: '',
    }),
    expected
  );
});

test('workspace tabs drop persisted pinned flags (pins live in .tagline/pins.json)', async () => {
  const { restoreTabs } = await import('../src/lib/vault/useTabs.js');
  assert.deepEqual(
    restoreTabs({
      tabs: [
        { id: 'one', kind: 'file', path: 'Note.tagdoc', pinned: true },
        { id: 'two', kind: 'file', path: 'Other.tagdoc', pinned: false },
      ],
      activeId: 'one',
    }).tabs,
    [
      { id: 'one', kind: 'file', path: 'Note.tagdoc' },
      { id: 'two', kind: 'file', path: 'Other.tagdoc' },
    ]
  );
});

test('workspace tabs restore and update per-tab split layout metadata', async () => {
  const { patchTabMetadata, restoreTabs } = await import('../src/lib/vault/useTabs.js');
  const restored = restoreTabs({
    tabs: [
      {
        id: 'one',
        kind: 'file',
        path: 'Note.tagdoc',
        split: true,
        splitPosition: 64.4,
        previewScrollTop: 125.5,
      },
    ],
    activeId: 'one',
  });
  assert.deepEqual(restored.tabs, [
    {
      id: 'one',
      kind: 'file',
      path: 'Note.tagdoc',
      split: true,
      splitPosition: 64,
      previewScrollTop: 125.5,
    },
  ]);
  const invalid = restoreTabs({
    tabs: [
      {
        id: 'one',
        kind: 'file',
        path: 'Note.tagdoc',
        split: 'yes',
        splitPosition: 100,
        previewScrollTop: -10,
      },
    ],
    activeId: 'one',
  });
  assert.deepEqual(invalid.tabs, [
    {
      id: 'one',
      kind: 'file',
      path: 'Note.tagdoc',
      splitPosition: 80,
      previewScrollTop: 0,
    },
  ]);

  const next = patchTabMetadata(restored.tabs, 'one', {
    split: false,
    splitPosition: 22,
    path: 'Do-not-replace.tagdoc',
  });
  assert.deepEqual(next, [
    {
      id: 'one',
      kind: 'file',
      path: 'Note.tagdoc',
      split: false,
      splitPosition: 22,
      previewScrollTop: 125.5,
    },
  ]);
  assert.notEqual(next, restored.tabs);
  assert.equal(restored.tabs[0].split, true);
  assert.equal(
    patchTabMetadata(restored.tabs, 'one', {
      split: true,
      splitPosition: 64,
    }),
    restored.tabs
  );
});

test('tabs reorder by destination index without mutating the existing order', async () => {
  const { reorderTabs } = await import('../src/lib/vault/useTabs.js');
  const tabs = [{ id: 'one' }, { id: 'two' }, { id: 'three' }];
  assert.deepEqual(reorderTabs(tabs, 'one', 2), [{ id: 'two' }, { id: 'three' }, { id: 'one' }]);
  assert.deepEqual(tabs, [{ id: 'one' }, { id: 'two' }, { id: 'three' }]);
  assert.deepEqual(reorderTabs(tabs, 'three', 0), [{ id: 'three' }, { id: 'one' }, { id: 'two' }]);
  assert.equal(reorderTabs(tabs, 'missing', 0), tabs);
});

test('openPathTabs never appends the same path twice across successive calls', async () => {
  const { openPathTabs } = await import('../src/lib/vault/useTabs.js');
  let state = { tabs: [], activeId: null };

  // Simulate several callers (pinned restore, URI, MCP) opening the same file
  // before React commits a re-render: each call uses the freshest list.
  for (let i = 0; i < 3; i += 1) {
    const result = openPathTabs(state.tabs, state.activeId, 'Note.tagdoc', false, true);
    state = { tabs: result.tabs, activeId: result.activeId };
  }

  assert.equal(state.tabs.length, 1);
  assert.equal(state.tabs[0].path, 'Note.tagdoc');
  assert.equal(state.tabs.filter((t) => t.path === 'Note.tagdoc').length, 1);
  assert.equal(state.activeId, state.tabs[0].id);
});

test('openPathTabs reuses an existing tab and replaces the active file tab', async () => {
  const { openPathTabs } = await import('../src/lib/vault/useTabs.js');

  const reused = openPathTabs(
    [
      { id: 'one', kind: 'file', path: 'Note.tagdoc' },
      { id: 'two', kind: 'file', path: 'Other.tagdoc' },
    ],
    'one',
    'Other.tagdoc',
    false,
    true
  );
  assert.equal(reused.tabs.length, 2);
  assert.equal(reused.activeId, 'two');
  assert.equal(reused.added, null);
  assert.equal(reused.replaced, null);

  const replaced = openPathTabs(
    [{ id: 'one', kind: 'file', path: 'Note.tagdoc' }],
    'one',
    'New.tagdoc'
  );
  assert.deepEqual(replaced.tabs, [{ id: 'one', kind: 'file', path: 'New.tagdoc' }]);
  assert.equal(replaced.replaced, 'one');
  assert.equal(replaced.activeId, 'one');
});

test('openPathTabs forces a new tab with a stable supplied id', async () => {
  const { openPathTabs } = await import('../src/lib/vault/useTabs.js');
  const result = openPathTabs(
    [{ id: 'one', kind: 'file', path: 'Note.tagdoc' }],
    'one',
    'Other.tagdoc',
    true,
    true,
    'fixed-id'
  );
  assert.deepEqual(result.tabs, [
    { id: 'one', kind: 'file', path: 'Note.tagdoc' },
    { id: 'fixed-id', kind: 'file', path: 'Other.tagdoc' },
  ]);
  assert.equal(result.activeId, 'fixed-id');
  assert.equal(result.added.id, 'fixed-id');
});
