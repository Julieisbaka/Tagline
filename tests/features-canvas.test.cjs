const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tagdoc, paragraph, wikiLink } = require('./helpers/tagdoc.cjs');

test('argument-map relations are JSON Canvas edges and do not affect note links', async () => {
  const { createArgumentEdge, parseCanvas, serializeCanvas } =
    await import('../src/lib/canvas/canvas.js');
  const { extractLinks } = await import('../src/lib/vault/vault.js');
  const nodes = [
    { id: 'claim', type: 'text', x: 0, y: 0, width: 280, height: 180, text: 'Claim [[Evidence]]' },
    { id: 'evidence', type: 'text', x: 320, y: 0, width: 280, height: 180, text: 'Evidence' },
  ];
  for (const [relation, label, color] of [
    ['supports', 'Supports', '4'],
    ['answers', 'Answers', '2'],
    ['contradicts', 'Contradicts', '1'],
  ]) {
    const canvas = {
      nodes,
      edges: [createArgumentEdge('claim', 'evidence', relation, `${relation}-edge`)],
    };
    const [edge] = parseCanvas(serializeCanvas(canvas)).edges;
    assert.deepEqual(edge, {
      id: `${relation}-edge`,
      fromNode: 'claim',
      toNode: 'evidence',
      fromSide: 'right',
      toSide: 'left',
      toEnd: 'arrow',
      label,
      color,
    });
  }
  assert.deepEqual(extractLinks('Claim [[Evidence]]'), ['Evidence']);
  assert.throws(
    () => createArgumentEdge('claim', 'evidence', 'unknown'),
    /Unsupported argument relation/
  );
});

test('vault indexing preserves link resolution precedence with indexed path lookups', async () => {
  const { buildIndex, resolveLink } = await import('../src/lib/vault/vault.js');
  const { EMPTY_FLOW } = await import('../electron/flow.mjs');
  const { EMPTY_CANVAS } = await import('../src/lib/canvas/canvas.js');
  const targets = [
    'folder/exact.tagdoc',
    'exact',
    'shared',
    'first/shared',
    'SHARED.TAGDOC',
    'plain',
    'name',
    'name.flow',
    'tail/x',
    'missing',
  ];
  const contents = {
    'Source.tagdoc': tagdoc(targets.map((target) => paragraph([wikiLink(target)]))),
    'First/Shared.tagdoc': tagdoc(),
    'Shared.tagdoc': tagdoc(),
    'Folder/Exact.tagdoc': tagdoc(),
    'exact.tagdoc': tagdoc(),
    'first/shared.flow': EMPTY_FLOW,
    'second/shared.canvas': EMPTY_CANVAS,
    'plain.canvas': EMPTY_CANVAS,
    'a/name.tagdoc': tagdoc(),
    'name.flow': EMPTY_FLOW,
    'tail/x.tagdoc': tagdoc(),
  };
  const paths = Object.keys(contents);
  const expected = [
    ...new Set(targets.map((target) => resolveLink(target, paths)).filter(Boolean)),
  ];
  const index = buildIndex(contents);
  assert.deepEqual(index.links['Source.tagdoc'], expected);
  assert.deepEqual(index.unresolved.missing, ['Source.tagdoc']);
  for (const resolved of expected) {
    assert.deepEqual(index.backlinks[resolved], ['Source.tagdoc']);
  }
});

test('vault tags come from note metadata only', async () => {
  const { buildIndex } = await import('../src/lib/vault/vault.js');
  const index = buildIndex({
    'Metadata.tagdoc': tagdoc('#legacy #AFF', { tags: ['Aff', '#NEG', 'aff'] }),
    'Inline.tagdoc': tagdoc('#impact'),
  });
  assert.deepEqual(index.tags.aff, ['Metadata.tagdoc']);
  assert.deepEqual(index.tags.neg, ['Metadata.tagdoc']);
  assert.equal(index.tags.legacy, undefined);
  assert.equal(index.tags.impact, undefined);
});

test('JSON Canvas validates spec fields and round-trips unknown properties', async () => {
  const { EMPTY_CANVAS, parseCanvas, serializeCanvas, createCanvasNode } =
    await import('../src/lib/canvas/canvas.js');
  const canvas = parseCanvas(
    JSON.stringify({
      nodes: [
        {
          id: 'a',
          type: 'text',
          x: -20,
          y: 5,
          width: 280,
          height: 180,
          text: '**Claim**',
          pluginData: { keep: true },
        },
        {
          id: 'b',
          type: 'link',
          x: 320,
          y: 5,
          width: 280,
          height: 180,
          url: 'https://example.com',
          color: '6',
        },
        {
          id: 'c',
          type: 'file',
          x: 640,
          y: 5,
          width: 280,
          height: 180,
          file: 'Note.tagdoc',
          subpath: '',
        },
      ],
      edges: [
        {
          id: 'edge',
          fromNode: 'a',
          toNode: 'b',
          fromSide: 'right',
          toSide: 'left',
          toEnd: 'arrow',
          label: 'supports',
        },
      ],
    })
  );
  const serialized = serializeCanvas(canvas);
  assert.equal(parseCanvas(serialized).nodes[0].pluginData.keep, true);
  assert.equal(parseCanvas(serialized).edges[0].label, 'supports');
  assert.equal('subpath' in parseCanvas(serialized).nodes[2], false);
  assert.deepEqual(parseCanvas(EMPTY_CANVAS), { nodes: [], edges: [] });
  assert.equal(createCanvasNode('group', 0, 'group').type, 'group');
  for (const invalid of [
    '{"nodes":[{"id":"x","type":"text","x":0,"y":0,"width":0,"height":10,"text":""}]}',
    '{"nodes":[{"id":"x","type":"file","x":0,"y":0,"width":10,"height":10,"file":""}],"edges":[{"id":"e","fromNode":"x","toNode":"missing"}]}',
    '{"nodes":[{"id":"x","type":"other","x":0,"y":0,"width":10,"height":10}]}',
    '{"nodes":[{"id":"x","type":"file","x":0,"y":0,"width":10,"height":10,"file":"Note.tagdoc","subpath":"bad"}]}',
  ]) {
    assert.throws(() => parseCanvas(invalid));
  }
});

test('canvas extension helpers share resolution, suggestion and movement behavior without file access', async () => {
  const { ExtensionHost } = await import('../src/lib/extensions/extensions.js');
  const host = new ExtensionHost(
    { id: 'canvas-test', permissions: [], contributes: { commands: [] } },
    '',
    {}
  );
  const call = (name, ...args) => host.handle(`helpers.canvas.${name}`, args);
  const paths = ['Cards/Evidence.tagdoc', 'Round.flow', 'Map.canvas', 'OtherEvidence.tagdoc'];
  assert.deepEqual(await call('resolveLink', '[[Round.flow#Speech|Round]]', paths), {
    type: 'file',
    path: 'Round.flow',
    heading: 'Speech',
    label: 'Round',
  });
  assert.deepEqual(await call('resolveLink', 'https://example.com', paths), {
    type: 'web',
    url: 'https://example.com/',
  });
  for (const target of ['missing.tagdoc', 'javascript:alert(1)', 'file:///secret']) {
    assert.equal(await call('resolveLink', target, paths), null);
  }
  assert.deepEqual(await call('suggestFiles', paths, 'evidence', 1), ['Cards/Evidence.tagdoc']);
  const id = await call('createId');
  assert.ok(typeof id === 'string' && id.length > 0);
  assert.notEqual(await call('createId'), id);
  const node = {
    id,
    type: 'text',
    x: 5,
    y: 8,
    width: 100,
    height: 100,
    text: 'Claim',
    custom: 'keep',
  };
  const data = { nodes: [node, { ...node, id: 'other' }], edges: [], metadata: { keep: true } };
  const moved = await call('moveNodes', data, [id], 40, -20);
  assert.deepEqual(moved.nodes[0], { ...node, x: 45, y: -12 });
  assert.deepEqual(moved.nodes[1], data.nodes[1]);
  assert.deepEqual(moved.metadata, data.metadata);
  assert.equal(data.nodes[0].x, 5, 'pure helper never mutates its input');
  for (const limit of [0, -1, 1.5, 1001]) {
    await assert.rejects(call('suggestFiles', paths, '', limit), /limit/);
  }
  await assert.rejects(call('resolveLink', 'Round.flow', [null]), /Paths/);
  await assert.rejects(call('resolveLink', null, paths), /Link target/);
  await assert.rejects(call('moveNodes', data, [id], 1.5, 0), /safe integers/);
  await assert.rejects(call('moveNodes', { nodes: {} }, [], 0, 0), /arrays/);
  await assert.rejects(call('moveNodes', data, [id], Number.MAX_SAFE_INTEGER, 0), /integer/);
});
