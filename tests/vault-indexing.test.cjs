const test = require('node:test');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { tagdoc, paragraph, text, wikiLink } = require('./helpers/tagdoc.cjs');

function makeFlow(cells) {
  return JSON.stringify({
    version: 1,
    sheets: [
      {
        name: 'Sheet 1',
        columns: ['1AC', '1NC'],
        rows: cells,
      },
    ],
  });
}

function makeCanvas(nodes) {
  return JSON.stringify({ nodes, edges: [] });
}

test('createLinkResolver matches resolveLink precedence across all path and target shapes', async () => {
  const { createLinkResolver, resolveLink } = await import('../src/lib/vault/vault.js');
  const paths = [
    'README.md',
    'data.json',
    'FolderA/Card.tagdoc',
    'FolderB/Card.tagdoc',
    'Card.tagdoc',
    'Deep/Sub/Folder/Evidence.tagdoc',
    'Other/Sub/Folder/Evidence.tagdoc',
    'Rounds/Round1.flow',
    'Rounds/Round1.tagdoc',
    'Boards/Map.canvas',
    'CaseSensitive/MixedCase.TAGDOC',
  ];
  const resolve = createLinkResolver(paths);
  const targets = [
    // Exact path matches (case-insensitive, with whitespace)
    'FolderB/Card.tagdoc',
    '  folderb/card.tagdoc  ',
    'Rounds/Round1.tagdoc',
    'Rounds/Round1.flow',
    'casesensitive/mixedcase.tagdoc',
    // Exact extensionless matches (root beats earlier nested suffix)
    'Card',
    'card',
    'FolderA/Card',
    'FolderB/Card',
    'Rounds/Round1',
    'Boards/Map',
    // Slash-delimited suffix and duplicate basename tie-breaking in paths order
    'Evidence',
    'Folder/Evidence',
    'Sub/Folder/Evidence',
    'Other/Sub/Folder/Evidence',
    'MixedCase',
    'Round1',
    // Cross-extension fallback matches resolveLink
    'Boards/Map.tagdoc',
    // Non-document files and unresolved targets
    'README',
    'README.md',
    'data.json',
    'MissingNote',
    '',
    '   ',
    '.tagdoc',
  ];

  for (const target of targets) {
    assert.equal(
      resolve(target),
      resolveLink(target, paths),
      `Mismatch for target ${JSON.stringify(target)}`
    );
  }
});

test('updateIndex matches buildIndex across single-note edits for tagdoc, flow, and canvas', async () => {
  const { buildIndex, updateIndex } = await import('../src/lib/vault/vault.js');
  let contents = {
    'A/First.tagdoc': tagdoc([paragraph([wikiLink('Second'), text(' '), wikiLink('MissingA')])], {
      tags: ['aff', 'policy'],
    }),
    'B/Second.tagdoc': tagdoc([paragraph([wikiLink('Third'), text(' '), wikiLink('First')])], {
      tags: ['neg', 'policy'],
    }),
    'C/Third.tagdoc': tagdoc([paragraph([wikiLink('First')])], { tags: ['aff'] }),
    'Rounds/R1.flow': makeFlow([['[[First]] and [[MissingFlow]]', '[[Second]]']]),
    'Boards/B1.canvas': makeCanvas([
      { id: 'n1', type: 'file', file: 'A/First.tagdoc' },
      { id: 'n2', type: 'text', text: 'See [[Third]] and [[MissingCanvas]]' },
    ]),
    'Notes.md': 'Ignored [[First]]',
  };

  let incremental = buildIndex(contents);
  assert.deepEqual(incremental, buildIndex(contents));

  const edits = [
    // Edit first note: reorder links, add link to Third, remove MissingA, change tags
    [
      'A/First.tagdoc',
      tagdoc(
        [
          paragraph([
            wikiLink('Third'),
            text(' '),
            wikiLink('Second'),
            text(' '),
            wikiLink('NewU'),
          ]),
        ],
        { tags: ['neg', 'k'] }
      ),
    ],
    // Edit middle note: remove all links and tags
    ['B/Second.tagdoc', tagdoc([paragraph([text('Plain prose without links')])], { tags: [] })],
    // Edit middle note: prose-only edit (no link/tag changes)
    ['B/Second.tagdoc', tagdoc([paragraph([text('More plain prose')])], { tags: [] })],
    // Edit last tagdoc: link back to Second and share unresolved target with First
    [
      'C/Third.tagdoc',
      tagdoc([paragraph([wikiLink('Second'), text(' '), wikiLink('NewU')])], {
        tags: ['aff', 'k'],
      }),
    ],
    // Edit flow: change cell links
    ['Rounds/R1.flow', makeFlow([['[[Third]]', '[[NewU]]']])],
    // Edit canvas: change file and text node links
    [
      'Boards/B1.canvas',
      makeCanvas([
        { id: 'n1', type: 'file', file: 'B/Second.tagdoc' },
        { id: 'n2', type: 'text', text: 'Now [[First]]' },
      ]),
    ],
    // Edit first note again to verify path-order insertion at front of backlinks/tags/unresolved
    [
      'A/First.tagdoc',
      tagdoc([paragraph([wikiLink('Second'), text(' '), wikiLink('NewU')])], {
        tags: ['aff', 'k'],
      }),
    ],
  ];

  for (const [changedPath, nextContent] of edits) {
    contents = { ...contents, [changedPath]: nextContent };
    incremental = updateIndex(incremental, contents, changedPath);
    const fresh = buildIndex(contents);
    assert.deepEqual(incremental, fresh, `Incremental index diverged after editing ${changedPath}`);
  }
});

test('updateIndex does not mutate previousIndex and preserves React memoization semantics', async () => {
  const { buildIndex, updateIndex } = await import('../src/lib/vault/vault.js');
  const contents1 = {
    'A.tagdoc': tagdoc([paragraph([wikiLink('B')])], { tags: ['aff'] }),
    'B.tagdoc': tagdoc([paragraph([wikiLink('A')])], { tags: ['neg'] }),
  };
  const index1 = buildIndex(contents1);
  const snapshot1 = structuredClone(index1);

  // Prose-only edit with no link/tag change returns the same index reference
  const contents2 = {
    ...contents1,
    'A.tagdoc': tagdoc([paragraph([text('Updated prose '), wikiLink('B')])], { tags: ['aff'] }),
  };
  const index2 = updateIndex(index1, contents2, 'A.tagdoc');
  assert.equal(index2, index1);

  // Structural edit produces new references for changed maps/arrays without mutating index1
  const contents3 = {
    ...contents2,
    'A.tagdoc': tagdoc([paragraph([wikiLink('Missing')])], { tags: ['policy'] }),
  };
  const index3 = updateIndex(index2, contents3, 'A.tagdoc');
  assert.notEqual(index3, index1);
  assert.notEqual(index3.links, index1.links);
  assert.notEqual(index3.backlinks, index1.backlinks);
  assert.notEqual(index3.tags, index1.tags);
  assert.notEqual(index3.unresolved, index1.unresolved);
  assert.deepEqual(index1, snapshot1);
  assert.deepEqual(index3, buildIndex(contents3));
});

test('malformed tagdoc still emits console.warn and indexes zero links and tags', async () => {
  const { buildIndex, updateIndex } = await import('../src/lib/vault/vault.js');
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (message) => warnings.push(String(message));
  try {
    const valid = {
      'Good.tagdoc': tagdoc([paragraph([wikiLink('Bad')])], { tags: ['aff'] }),
      'Bad.tagdoc': tagdoc([paragraph([wikiLink('Good')])], { tags: ['neg'] }),
    };
    const index1 = buildIndex(valid);
    assert.equal(warnings.length, 0);

    const broken = { ...valid, 'Bad.tagdoc': '{ invalid json' };
    const index2 = updateIndex(index1, broken, 'Bad.tagdoc');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Could not index Bad\.tagdoc/);
    assert.deepEqual(index2.links['Bad.tagdoc'], []);
    assert.equal(index2.backlinks['Good.tagdoc'], undefined);
    assert.equal(index2.tags.neg, undefined);

    // Calling buildIndex on the broken vault also emits console.warn
    const index3 = buildIndex(broken);
    assert.equal(warnings.length, 2);
    assert.deepEqual(index2, index3);
  } finally {
    console.warn = originalWarn;
  }
});

test('updateIndex falls back cleanly on missing metadata, new paths, or deleted paths', async () => {
  const { buildIndex, updateIndex } = await import('../src/lib/vault/vault.js');
  const base = {
    'A.tagdoc': tagdoc([paragraph([wikiLink('B')])]),
    'B.tagdoc': tagdoc([paragraph([text('B')])]),
  };
  const index = buildIndex(base);

  // Null previousIndex
  assert.deepEqual(updateIndex(null, base, 'A.tagdoc'), buildIndex(base));

  // Cloned plain object without WeakMap metadata
  assert.deepEqual(updateIndex(structuredClone(index), base, 'A.tagdoc'), buildIndex(base));

  // Newly added path
  const added = { ...base, 'C.tagdoc': tagdoc([paragraph([wikiLink('A')])]) };
  assert.deepEqual(updateIndex(index, added, 'C.tagdoc'), buildIndex(added));

  // Deleted path
  const deleted = { 'A.tagdoc': base['A.tagdoc'] };
  assert.deepEqual(updateIndex(index, deleted, 'B.tagdoc'), buildIndex(deleted));
});

test('backlinkSnippets and rewrite helpers accept precomputed link resolvers', async () => {
  const {
    backlinkSnippets,
    createLinkResolver,
    rewriteFlowLinks,
    rewriteLinks,
    rewriteTagDocumentLinks,
  } = await import('../src/lib/vault/vault.js');
  const paths = ['Evidence/Card.tagdoc', 'Notes/Source.tagdoc', 'Rounds/R1.flow'];
  const resolver = createLinkResolver(paths);

  const doc = tagdoc([paragraph([text('Cite '), wikiLink('Card', { alias: 'Smith 24' })])]);
  assert.deepEqual(backlinkSnippets(doc, 'Notes/Source.tagdoc', 'Evidence/Card.tagdoc', resolver), [
    'Cite Smith 24',
  ]);

  assert.equal(
    rewriteLinks(
      'See [[Card#Impact|Smith]]',
      'Evidence/Card.tagdoc',
      'Evidence/New.tagdoc',
      resolver
    ),
    'See [[Evidence/New#Impact|Smith]]'
  );

  const rewrittenDoc = rewriteTagDocumentLinks(
    doc,
    'Evidence/Card.tagdoc',
    'Evidence/New.tagdoc',
    resolver
  );
  assert.match(rewrittenDoc, /"target": "Evidence\/New"/);

  const flow = makeFlow([['Read [[Card]]', '']]);
  const rewrittenFlow = rewriteFlowLinks(
    flow,
    'Evidence/Card.tagdoc',
    'Evidence/New.tagdoc',
    resolver
  );
  assert.match(rewrittenFlow, /\[\[Evidence\/New\.tagdoc\]\]/);
});

test('indexing and incremental updates scale linearly on multi-hundred-note vaults', async () => {
  const { buildIndex, updateIndex } = await import('../src/lib/vault/vault.js');

  function makeSyntheticVault(count, linksPerNote = 15) {
    const contents = {};
    for (let i = 0; i < count; i++) {
      const path = `Folder${i % 10}/Note_${i}.tagdoc`;
      const parts = [text(`Argument ${i} `)];
      for (let j = 0; j < linksPerNote; j++) {
        parts.push(wikiLink(`Note_${(i + j + 1) % count}`));
        parts.push(text(' '));
      }
      contents[path] = tagdoc([paragraph(parts)], { tags: [`tag-${i % 12}`, 'policy'] });
    }
    return contents;
  }

  function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  const smallVault = makeSyntheticVault(100, 15);
  const largeVault = makeSyntheticVault(400, 15);

  // Warmup
  const smallIndex = buildIndex(smallVault);
  let largeIndex = buildIndex(largeVault);

  // Measure full buildIndex with cached docs (tests O(N * L) link resolution vs O(N^2 * L))
  const smallTimes = [];
  const largeTimes = [];
  for (let i = 0; i < 7; i++) {
    const t0 = performance.now();
    buildIndex(smallVault);
    smallTimes.push(performance.now() - t0);

    const t1 = performance.now();
    buildIndex(largeVault);
    largeTimes.push(performance.now() - t1);
  }
  const smallMedian = median(smallTimes);
  const largeMedian = median(largeTimes);
  // 4x vault size: linear is ~4x, quadratic would be ~16x; allow generous CI headroom
  assert.ok(
    largeMedian < Math.max(smallMedian * 9, 40),
    `Expected near-linear buildIndex scaling: 100-note=${smallMedian.toFixed(2)}ms, 400-note=${largeMedian.toFixed(2)}ms`
  );

  // Measure incremental updateIndex on 400-note vault
  const incTimes = [];
  const editPath = 'Folder0/Note_0.tagdoc';
  let currentContents = largeVault;
  for (let i = 0; i < 9; i++) {
    const nextContents = {
      ...currentContents,
      [editPath]: tagdoc(
        [
          paragraph([
            text(`Edit ${i} `),
            wikiLink(`Note_${(i + 1) % 400}`),
            wikiLink(`Note_${(i + 2) % 400}`),
          ]),
        ],
        { tags: [`edited-${i % 3}`, 'policy'] }
      ),
    };
    const t0 = performance.now();
    largeIndex = updateIndex(largeIndex, nextContents, editPath);
    incTimes.push(performance.now() - t0);
    currentContents = nextContents;
  }
  const incMedian = median(incTimes);
  assert.ok(
    incMedian < 10,
    `Expected incremental updateIndex to stay fast on 400 notes, got ${incMedian.toFixed(2)}ms`
  );
  assert.deepEqual(largeIndex, buildIndex(currentContents));
  assert.ok(smallIndex.paths.length === 100);
});
