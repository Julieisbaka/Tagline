const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const CODEMIRROR_PACKAGES = /node_modules[\\/](?:@codemirror|@lezer|@uiw)[\\/]/;

test('startup bundle excludes @codemirror, @lezer, and @uiw from initial index.html chunks', async () => {
  const { build, loadConfigFromFile } = await import('vite');
  const root = path.resolve(__dirname, '..');
  const loaded = await loadConfigFromFile(
    { command: 'build', mode: 'production' },
    path.join(root, 'vite.config.mjs')
  );
  assert.ok(loaded?.config, 'Expected vite.config.mjs to load');

  let indexHtml = '';
  const chunks = new Map();
  const inspectPlugin = {
    name: 'inspect-codemirror-startup-bundle',
    enforce: 'post',
    generateBundle(_options, bundle) {
      if (bundle['index.html']?.type === 'asset') {
        indexHtml = String(bundle['index.html'].source);
      }
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === 'chunk') {
          chunks.set(fileName, {
            imports: item.imports,
            modules: Object.keys(item.modules || {}),
          });
        }
      }
    },
  };

  await build({
    ...loaded.config,
    root,
    configFile: false,
    logLevel: 'silent',
    build: {
      ...loaded.config.build,
      write: false,
    },
    plugins: [...(loaded.config.plugins || []), inspectPlugin],
  });

  assert.ok(indexHtml.length > 0, 'Expected Vite build to emit index.html');
  const initialRefs = [...indexHtml.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.js)"/g)].map(
    (match) => match[1]
  );
  assert.ok(initialRefs.length > 0, 'Expected initial JS chunks in index.html');

  const visited = new Set();
  const queue = [...initialRefs];
  while (queue.length) {
    const fileName = queue.shift();
    if (visited.has(fileName)) {
      continue;
    }
    visited.add(fileName);
    const chunk = chunks.get(fileName);
    assert.ok(chunk, `Expected chunk ${fileName} in build output`);
    const leaked = chunk.modules.filter((modId) => CODEMIRROR_PACKAGES.test(modId));
    assert.deepEqual(
      leaked,
      [],
      `Initial startup chunk ${fileName} must not include CodeMirror/Lezer/@uiw modules`
    );
    for (const imported of chunk.imports) {
      queue.push(imported);
    }
  }

  const codemirrorChunks = [...chunks.entries()].filter(([fileName]) =>
    fileName.includes('vendor-codemirror')
  );
  assert.equal(codemirrorChunks.length, 1, 'Expected a dedicated vendor-codemirror chunk');
  const [codemirrorChunkName, codemirrorChunk] = codemirrorChunks[0];
  assert.ok(
    !visited.has(codemirrorChunkName),
    `Dedicated chunk ${codemirrorChunkName} must not be loaded on startup`
  );
  assert.ok(
    codemirrorChunk.modules.some((modId) => /node_modules[\\/]@codemirror[\\/]/.test(modId)),
    'Expected vendor-codemirror chunk to contain @codemirror modules'
  );
  assert.ok(
    codemirrorChunk.modules.some((modId) => /node_modules[\\/]@lezer[\\/]/.test(modId)),
    'Expected vendor-codemirror chunk to contain @lezer modules'
  );
  assert.ok(
    codemirrorChunk.modules.some((modId) => /node_modules[\\/]@uiw[\\/]/.test(modId)),
    'Expected vendor-codemirror chunk to contain @uiw modules'
  );
});
