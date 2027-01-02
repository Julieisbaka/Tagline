const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.join(__dirname, '..');

function makeMockCanvasContext() {
  const calls = [];
  const record =
    (name) =>
    (...args) =>
      calls.push([name, ...args]);
  return {
    calls,
    strokeStyle: '',
    lineWidth: 1,
    save: record('save'),
    restore: record('restore'),
    beginPath: record('beginPath'),
    closePath: record('closePath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    rect: record('rect'),
    arc: record('arc'),
    ellipse: record('ellipse'),
    stroke: record('stroke'),
  };
}

test('buildGraph attaches semantic categories, distinct shapes, colors, and link counts', async () => {
  const { buildGraph, NODE_CATEGORIES } = await import('../src/lib/vault/graphView.js');
  const index = {
    paths: ['Case.tagdoc', 'DA.tagdoc', 'Scout.tagdoc', 'Notes.tagdoc', 'Asset.png'],
    tags: {
      aff: ['Case.tagdoc'],
      neg: ['DA.tagdoc'],
      opponent: ['Scout.tagdoc'],
    },
    links: {
      'Case.tagdoc': ['DA.tagdoc', 'Notes.tagdoc'],
      'DA.tagdoc': ['Scout.tagdoc'],
    },
  };

  const graph = buildGraph(index, null, false, true);
  assert.equal(graph.nodes.length, 4);
  assert.equal(graph.edges.length, 3);

  const byId = Object.fromEntries(graph.nodes.map((node) => [node.id, node]));
  assert.equal(byId['Case.tagdoc'].category, 'aff');
  assert.equal(byId['Case.tagdoc'].shape, 'triangle');
  assert.equal(byId['Case.tagdoc'].color, '--aff');
  assert.equal(byId['Case.tagdoc'].degree, 2);

  assert.equal(byId['DA.tagdoc'].category, 'neg');
  assert.equal(byId['DA.tagdoc'].shape, 'square');
  assert.equal(byId['DA.tagdoc'].color, '--neg');
  assert.equal(byId['DA.tagdoc'].degree, 2);

  assert.equal(byId['Scout.tagdoc'].category, 'opponent');
  assert.equal(byId['Scout.tagdoc'].shape, 'diamond');
  assert.equal(byId['Scout.tagdoc'].color, '--warning');
  assert.equal(byId['Scout.tagdoc'].degree, 1);

  assert.equal(byId['Notes.tagdoc'].category, 'default');
  assert.equal(byId['Notes.tagdoc'].shape, 'circle');
  assert.equal(byId['Notes.tagdoc'].color, '--text-muted');
  assert.equal(byId['Notes.tagdoc'].degree, 1);

  const symbols = new Set(Object.values(NODE_CATEGORIES).map((entry) => entry.symbol));
  assert.equal(symbols.size, 4, 'every node category has a unique non-color legend symbol');
});

test('drawNodeShape renders distinct paths per category and drawFocusRing avoids ctx.arc', async () => {
  const { drawNodeShape, drawFocusRing } = await import('../src/lib/vault/graphView.js');

  const triCtx = makeMockCanvasContext();
  drawNodeShape(triCtx, 'triangle', 10, 20, 6);
  assert.ok(triCtx.calls.some(([name]) => name === 'moveTo'));
  assert.equal(triCtx.calls.filter(([name]) => name === 'lineTo').length, 2);
  assert.ok(triCtx.calls.some(([name]) => name === 'closePath'));
  assert.equal(triCtx.calls.filter(([name]) => name === 'arc').length, 0);

  const sqCtx = makeMockCanvasContext();
  drawNodeShape(sqCtx, 'square', 10, 20, 6);
  assert.equal(sqCtx.calls.filter(([name]) => name === 'rect').length, 1);
  assert.equal(sqCtx.calls.filter(([name]) => name === 'arc').length, 0);

  const diaCtx = makeMockCanvasContext();
  drawNodeShape(diaCtx, 'diamond', 10, 20, 6);
  assert.ok(diaCtx.calls.some(([name]) => name === 'moveTo'));
  assert.equal(diaCtx.calls.filter(([name]) => name === 'lineTo').length, 3);
  assert.ok(diaCtx.calls.some(([name]) => name === 'closePath'));
  assert.equal(diaCtx.calls.filter(([name]) => name === 'arc').length, 0);

  const circleCtx = makeMockCanvasContext();
  drawNodeShape(circleCtx, 'circle', 10, 20, 6);
  assert.deepEqual(circleCtx.calls[1], ['arc', 10, 20, 6, 0, Math.PI * 2]);

  const ringCtx = makeMockCanvasContext();
  drawFocusRing(ringCtx, 10, 20, 6, 1, '#ffffff');
  assert.equal(ringCtx.calls.filter(([name]) => name === 'ellipse').length, 1);
  assert.equal(ringCtx.calls.filter(([name]) => name === 'arc').length, 0);
  assert.equal(ringCtx.calls.filter(([name]) => name === 'stroke').length, 1);
});

test('applyGraphViewAction handles pan, zoom clamping [0.2, 4], and reset', async () => {
  const { applyGraphViewAction, PAN_STEP, ZOOM_MAX, ZOOM_MIN } =
    await import('../src/lib/vault/graphView.js');

  let view = { x: 0, y: 0, k: 1 };
  let res = applyGraphViewAction(view, 'pan-up');
  assert.equal(res.changed, true);
  assert.deepEqual(res.next, { x: 0, y: PAN_STEP, k: 1 });

  res = applyGraphViewAction(res.next, 'pan-down');
  assert.deepEqual(res.next, { x: 0, y: 0, k: 1 });

  res = applyGraphViewAction(res.next, 'pan-left');
  assert.deepEqual(res.next, { x: PAN_STEP, y: 0, k: 1 });

  res = applyGraphViewAction(res.next, 'pan-right');
  assert.deepEqual(res.next, { x: 0, y: 0, k: 1 });

  // Clamp zoom in to ZOOM_MAX (4)
  view = { x: 10, y: -10, k: 3.8 };
  res = applyGraphViewAction(view, 'zoom-in');
  assert.equal(res.changed, true);
  assert.equal(res.next.k, ZOOM_MAX);
  const atMax = applyGraphViewAction(res.next, 'zoom-in');
  assert.equal(atMax.changed, false);
  assert.deepEqual(atMax.next, res.next);

  // Clamp zoom out to ZOOM_MIN (0.2)
  view = { x: 10, y: -10, k: 0.21 };
  res = applyGraphViewAction(view, 'zoom-out');
  assert.equal(res.changed, true);
  assert.equal(res.next.k, ZOOM_MIN);
  const atMin = applyGraphViewAction(res.next, 'zoom-out');
  assert.equal(atMin.changed, false);
  assert.deepEqual(atMin.next, res.next);

  // Reset restores origin and 1x scale
  const reset = applyGraphViewAction({ x: 40, y: -20, k: 2 }, 'reset');
  assert.equal(reset.changed, true);
  assert.deepEqual(reset.next, { x: 0, y: 0, k: 1 });
  assert.equal(applyGraphViewAction(reset.next, 'reset').changed, false);
});

test('graphShortcutAction maps keyboard shortcuts and ignores modifiers or text inputs', async () => {
  const { graphShortcutAction } = await import('../src/lib/vault/graphView.js');

  assert.equal(graphShortcutAction({ key: '+' }), 'zoom-in');
  assert.equal(graphShortcutAction({ key: '=' }), 'zoom-in');
  assert.equal(graphShortcutAction({ key: '-' }), 'zoom-out');
  assert.equal(graphShortcutAction({ key: '_' }), 'zoom-out');
  assert.equal(graphShortcutAction({ key: '0' }), 'reset');
  assert.equal(graphShortcutAction({ key: 'ArrowUp' }), 'pan-up');
  assert.equal(graphShortcutAction({ key: 'ArrowDown' }), 'pan-down');
  assert.equal(graphShortcutAction({ key: 'ArrowLeft' }), 'pan-left');
  assert.equal(graphShortcutAction({ key: 'ArrowRight' }), 'pan-right');

  assert.equal(graphShortcutAction({ key: '+', ctrlKey: true }), null);
  assert.equal(graphShortcutAction({ key: 'ArrowUp', metaKey: true }), null);
  assert.equal(graphShortcutAction({ key: '0', altKey: true }), null);
  assert.equal(graphShortcutAction({ key: '+', target: { tagName: 'INPUT', type: 'text' } }), null);
  assert.equal(graphShortcutAction({ key: '-', target: { tagName: 'TEXTAREA' } }), null);
  assert.equal(
    graphShortcutAction({ key: 'ArrowLeft', target: { tagName: 'INPUT', type: 'checkbox' } }),
    'pan-left'
  );
});

test('formatGraphAriaLabel reports visible node and link counts accurately', async () => {
  const { formatGraphAriaLabel } = await import('../src/lib/vault/graphView.js');
  assert.equal(formatGraphAriaLabel(0, 0), 'Vault graph with 0 nodes and 0 links');
  assert.equal(formatGraphAriaLabel(1, 0), 'Vault graph with 1 node and 0 links');
  assert.equal(formatGraphAriaLabel(3, 1), 'Vault graph with 3 nodes and 1 link');
  assert.equal(formatGraphAriaLabel(5, 8), 'Vault graph with 5 nodes and 8 links');
});

test('GraphView renders accessible canvas semantics, controls, legend shapes, and empty state', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createServer } = await import('vite');

  const server = await createServer({
    root,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    plugins: [
      {
        name: 'ssr-i18n-stub',
        enforce: 'pre',
        load(id) {
          if (id.endsWith('/src/lib/i18n/i18n.js')) {
            return `export function useI18n() {
              return {
                locale: 'en',
                t: (m, v = {}) => m.replace(/\\{(\\w+)\\}/g, (x, k) => (v[k] === undefined ? x : String(v[k]))),
              };
            }`;
          }
          return null;
        },
      },
    ],
  });
  try {
    const { default: GraphView } = await server.ssrLoadModule('/src/components/GraphView.jsx');

    const populatedHtml = renderToStaticMarkup(
      createElement(GraphView, {
        index: {
          paths: ['Case.tagdoc', 'DA.tagdoc', 'Scout.tagdoc'],
          tags: {
            aff: ['Case.tagdoc'],
            neg: ['DA.tagdoc'],
            opponent: ['Scout.tagdoc'],
          },
          links: {
            'Case.tagdoc': ['DA.tagdoc'],
          },
        },
        activePath: 'Case.tagdoc',
        onOpen: () => {},
      })
    );

    assert.match(
      populatedHtml,
      /<canvas[^>]*role="img"[^>]*aria-label="Vault graph with 3 nodes and 1 link"/
    );
    for (const label of [
      'Zoom in',
      'Zoom out',
      'Pan up',
      'Pan down',
      'Pan left',
      'Pan right',
      'Reset view',
    ]) {
      assert.match(
        populatedHtml,
        new RegExp(`<button[^>]*type="button"[^>]*aria-label="${label}"`),
        `expected single-pointer button for ${label}`
      );
    }
    assert.match(populatedHtml, /▲<\/span> #aff/);
    assert.match(populatedHtml, /■<\/span> #neg/);
    assert.match(populatedHtml, /◆<\/span> #opponent/);
    assert.match(populatedHtml, /●<\/span> Note/);
    assert.match(
      populatedHtml,
      /<button[^>]*type="button"[^>]*aria-expanded="false"[^>]*>Nodes \(3\)<\/button>/
    );

    const emptyHtml = renderToStaticMarkup(
      createElement(GraphView, {
        index: { paths: [], tags: {}, links: {} },
        activePath: null,
        onOpen: () => {},
      })
    );
    assert.match(
      emptyHtml,
      /<canvas[^>]*role="img"[^>]*aria-label="Vault graph with 0 nodes and 0 links"/
    );
    assert.match(
      emptyHtml,
      /<button[^>]*aria-label="Zoom in"[^>]*disabled=""/,
      'zoom control is disabled when graph is empty'
    );
    assert.match(
      emptyHtml,
      /<button[^>]*aria-label="Pan up"[^>]*disabled=""/,
      'pan control is disabled when graph is empty'
    );
    assert.match(
      emptyHtml,
      /<button[^>]*aria-label="Reset view"[^>]*disabled=""/,
      'reset control is disabled when graph is empty'
    );
  } finally {
    await server.close();
  }
});

test('GraphView wires node list focus highlighting and keyboard activation to onOpen', async () => {
  const source = await fs.readFile(path.join(root, 'src', 'components', 'GraphView.jsx'), 'utf8');
  assert.match(source, /onFocus=\{\(\) => setFocusedNodeId\(n\.id\)\}/);
  assert.match(
    source,
    /onClick=\{\(e\) => onOpen\(n\.path \|\| n\.id, e\.ctrlKey \|\| e\.metaKey\)\}/
  );
  assert.match(source, /const focus = hover\?\.id \|\| focusedNodeRef\.current;/);
  assert.match(source, /if \(isActive \|\| isFocused\)/);
  assert.match(source, /No documents to display in the graph\./);
});
