const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tagdoc, heading, paragraph, wikiLink } = require('./helpers/tagdoc.cjs');

const sampleTree = [
  {
    type: 'folder',
    name: 'Aff',
    path: 'Aff',
    children: [
      { type: 'file', name: '1AC.tagdoc', path: 'Aff/1AC.tagdoc' },
      {
        type: 'folder',
        name: 'Blocks',
        path: 'Aff/Blocks',
        children: [{ type: 'file', name: 'T.tagdoc', path: 'Aff/Blocks/T.tagdoc' }],
      },
    ],
  },
  {
    type: 'folder',
    name: 'Empty',
    path: 'Empty',
    children: [],
  },
  { type: 'file', name: 'Overview.tagdoc', path: 'Overview.tagdoc' },
];

test('nextRovingIndex handles ArrowUp, ArrowDown, Home, End, clamping, and looping', async () => {
  const { nextRovingIndex } = await import('../src/lib/ui/useRovingTabIndex.js');

  assert.equal(nextRovingIndex(0, 'ArrowDown', 3), 1);
  assert.equal(nextRovingIndex(2, 'ArrowDown', 3), 2);
  assert.equal(nextRovingIndex(2, 'ArrowDown', 3, { loop: true }), 0);

  assert.equal(nextRovingIndex(2, 'ArrowUp', 3), 1);
  assert.equal(nextRovingIndex(0, 'ArrowUp', 3), 0);
  assert.equal(nextRovingIndex(0, 'ArrowUp', 3, { loop: true }), 2);

  assert.equal(nextRovingIndex(2, 'Home', 3), 0);
  assert.equal(nextRovingIndex(0, 'End', 3), 2);

  assert.equal(nextRovingIndex(0, 'ArrowDown', 0), -1);
  assert.equal(nextRovingIndex(0, 'Enter', 3), -1);
});

test('resolveTabStopId prefers focused item, then preferred active item, then first item', async () => {
  const { resolveTabStopId } = await import('../src/lib/ui/useRovingTabIndex.js');

  assert.equal(resolveTabStopId(['a', 'b', 'c'], 'b', 'c'), 'b');
  assert.equal(resolveTabStopId(['a', 'b', 'c'], 'missing', 'c'), 'c');
  assert.equal(resolveTabStopId(['a', 'b', 'c'], null, 'c'), 'c');
  assert.equal(resolveTabStopId(['a', 'b', 'c'], null, 'missing'), 'a');
  assert.equal(resolveTabStopId([], null, null), null);
});

test('flattenVisibleTree and resolveTreeKeyAction support full WAI-ARIA tree navigation', async () => {
  const { flattenVisibleTree, resolveTreeKeyAction } =
    await import('../src/lib/ui/useRovingTabIndex.js');

  // Collapsed state: only top-level items are visible
  const collapsed = flattenVisibleTree(sampleTree, new Set());
  assert.deepEqual(
    collapsed.map((e) => e.path),
    ['Aff', 'Empty', 'Overview.tagdoc']
  );

  // ArrowRight on collapsed folder expands it
  assert.deepEqual(resolveTreeKeyAction(collapsed, 'Aff', 'ArrowRight'), {
    type: 'expand',
    path: 'Aff',
  });
  // ArrowRight on file is a no-op
  assert.equal(resolveTreeKeyAction(collapsed, 'Overview.tagdoc', 'ArrowRight'), null);
  // ArrowLeft on collapsed top-level folder is a no-op
  assert.equal(resolveTreeKeyAction(collapsed, 'Aff', 'ArrowLeft'), null);

  // Expanded Aff & Empty
  const expanded = flattenVisibleTree(sampleTree, new Set(['Aff', 'Empty']));
  assert.deepEqual(
    expanded.map((e) => e.path),
    ['Aff', 'Aff/1AC.tagdoc', 'Aff/Blocks', 'Empty', 'Overview.tagdoc']
  );

  // ArrowRight on expanded folder with children moves to first child
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff', 'ArrowRight'), {
    type: 'focus',
    path: 'Aff/1AC.tagdoc',
  });
  // ArrowRight on expanded empty folder is a no-op
  assert.equal(resolveTreeKeyAction(expanded, 'Empty', 'ArrowRight'), null);

  // ArrowLeft on expanded folder collapses it
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff', 'ArrowLeft'), {
    type: 'collapse',
    path: 'Aff',
  });
  // ArrowLeft on child file or collapsed child folder moves focus to parent folder
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff/1AC.tagdoc', 'ArrowLeft'), {
    type: 'focus',
    path: 'Aff',
  });
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff/Blocks', 'ArrowLeft'), {
    type: 'focus',
    path: 'Aff',
  });

  // Linear movement
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff', 'ArrowDown'), {
    type: 'focus',
    path: 'Aff/1AC.tagdoc',
  });
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff/1AC.tagdoc', 'ArrowUp'), {
    type: 'focus',
    path: 'Aff',
  });
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff/1AC.tagdoc', 'End'), {
    type: 'focus',
    path: 'Overview.tagdoc',
  });
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Overview.tagdoc', 'Home'), {
    type: 'focus',
    path: 'Aff',
  });

  // Activation and context menu shortcuts
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff/1AC.tagdoc', 'Enter'), {
    type: 'activate',
    path: 'Aff/1AC.tagdoc',
  });
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff', ' '), {
    type: 'activate',
    path: 'Aff',
  });
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff/1AC.tagdoc', 'F10', { shiftKey: true }), {
    type: 'contextmenu',
    path: 'Aff/1AC.tagdoc',
  });
  assert.equal(resolveTreeKeyAction(expanded, 'Aff/1AC.tagdoc', 'F10', { shiftKey: false }), null);
  assert.deepEqual(resolveTreeKeyAction(expanded, 'Aff/1AC.tagdoc', 'ContextMenu'), {
    type: 'contextmenu',
    path: 'Aff/1AC.tagdoc',
  });
});

test('moveDestinations lists valid non-drag target folders and excludes self, descendants, and current parent', async () => {
  const { moveDestinations } = await import('../src/lib/vault/folderPaths.js');

  // Root file can move into any folder, not vault root
  assert.deepEqual(moveDestinations(sampleTree, { type: 'file', path: 'Overview.tagdoc' }), [
    'Aff',
    'Aff/Blocks',
    'Empty',
  ]);

  // Nested file can move to vault root or any other folder, excluding its current parent
  assert.deepEqual(moveDestinations(sampleTree, { type: 'file', path: 'Aff/1AC.tagdoc' }), [
    '',
    'Aff/Blocks',
    'Empty',
  ]);

  // Root folder cannot move into vault root (current parent), itself, or its descendants
  assert.deepEqual(moveDestinations(sampleTree, { type: 'folder', path: 'Aff' }), ['Empty']);

  // Nested folder can move to vault root or sibling folders, excluding its current parent and itself
  assert.deepEqual(moveDestinations(sampleTree, { type: 'folder', path: 'Aff/Blocks' }), [
    '',
    'Empty',
  ]);

  // Vault with no folders has no move destinations for a root file
  assert.deepEqual(
    moveDestinations([{ type: 'file', name: 'Only.tagdoc', path: 'Only.tagdoc' }], {
      type: 'file',
      path: 'Only.tagdoc',
    }),
    []
  );
});

test('FileTree and RightPanel render compliant ARIA tree roles, roving tabIndex, and semantic buttons', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createServer } = await import('vite');

  const prevLocalStorage = global.localStorage;
  global.localStorage = {
    getItem: (key) => (key === 'expanded' ? JSON.stringify(['Aff']) : null),
    setItem() {},
  };

  const server = await createServer({
    server: { middlewareMode: true },
    logLevel: 'silent',
  });
  try {
    const { default: FileTree } = await server.ssrLoadModule('/src/components/layout/FileTree.jsx');
    const { default: RightPanel } = await server.ssrLoadModule(
      '/src/components/layout/RightPanel.jsx'
    );

    const treeHtml = renderToStaticMarkup(
      createElement(FileTree, {
        tree: sampleTree,
        activePath: 'Aff/1AC.tagdoc',
        onOpen() {},
        onContext() {},
        onDropMove() {},
      })
    );

    assert.match(treeHtml, /role="tree"/);
    assert.match(treeHtml, /role="group"[^>]*aria-label="Aff"/);
    assert.match(treeHtml, /role="treeitem"[^>]*aria-expanded="true"[^>]*data-tree-path="Aff"/);
    // Active item receives tabIndex="0" and aria-selected="true"; other items receive tabIndex="-1"
    const activeMatch = treeHtml.match(/<div[^>]*data-tree-path="Aff\/1AC\.tagdoc"[^>]*>/);
    assert.ok(activeMatch, 'active treeitem rendered');
    assert.match(activeMatch[0], /tabIndex="0"|tabindex="0"/i);
    assert.match(activeMatch[0], /aria-selected="true"/);

    const overviewMatch = treeHtml.match(/<div[^>]*data-tree-path="Overview\.tagdoc"[^>]*>/);
    assert.ok(overviewMatch, 'inactive treeitem rendered');
    assert.match(overviewMatch[0], /tabIndex="-1"|tabindex="-1"/i);
    assert.match(overviewMatch[0], /aria-selected="false"/);

    // RightPanel backlinks: linked & unlinked mentions render as semantic <button type="button"> in <ul><li>
    const targetDoc = tagdoc([heading('Claim', 1), paragraph('Target content')]);
    const linkedDoc = tagdoc([paragraph([wikiLink('Target')])]);
    const unlinkedDoc = tagdoc([paragraph('Unlinked mention of Target here.')]);

    const panelHtml = renderToStaticMarkup(
      createElement(RightPanel, {
        activePath: 'Target.tagdoc',
        content: targetDoc,
        contents: {
          'Target.tagdoc': targetDoc,
          'Linked.tagdoc': linkedDoc,
          'Unlinked.tagdoc': unlinkedDoc,
        },
        index: {
          paths: ['Target.tagdoc', 'Linked.tagdoc', 'Unlinked.tagdoc'],
          backlinks: { 'Target.tagdoc': ['Linked.tagdoc'] },
          tags: { aff: ['Target.tagdoc'] },
        },
        settings: { hideFlowExtension: true, format: 'cx', timerPresets: [] },
        extensions: { surfaces: [], timerPresets: [] },
        onOpen() {},
        onJump() {},
        onTagClick() {},
        updateSettings() {},
      })
    );

    assert.match(panelHtml, /<ul[^>]*class="panel-list"[^>]*aria-label="Linked mentions"/);
    assert.match(
      panelHtml,
      /<button type="button"[^>]*class="backlink"[^>]*title="Linked\.tagdoc"/
    );
    assert.match(panelHtml, /<ul[^>]*class="panel-list"[^>]*aria-label="Unlinked mentions"/);
    assert.match(
      panelHtml,
      /<button type="button"[^>]*class="backlink"[^>]*title="Unlinked\.tagdoc"/
    );
    // Ensure no clickable div.backlink remains
    assert.doesNotMatch(panelHtml, /<div[^>]*class="backlink"/);
  } finally {
    await server.close();
    global.localStorage = prevLocalStorage;
  }
});
