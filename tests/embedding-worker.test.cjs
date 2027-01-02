const { test } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const {
  digest,
  chunksFor,
  cosine,
  lexicalAffinity,
  tokenizeQueryTerms,
  lexicalAffinityForTerms,
} = require('../electron/embeddingMath.cjs');

const WORKER_FILE = path.join(__dirname, '..', 'electron', 'embeddingWorker.cjs');
const MODEL = 'Xenova/all-MiniLM-L6-v2';

function deterministicVector(text, dims = 8) {
  const hex = digest(text);
  const raw = [];
  let normSq = 0;
  for (let i = 0; i < dims; i++) {
    const byte = parseInt(hex.slice(i * 4, i * 4 + 4), 16);
    const val = byte / 32767.5 - 1;
    raw.push(val);
    normSq += val * val;
  }
  const norm = Math.sqrt(normSq) || 1;
  return raw.map((v) => v / norm);
}

async function createWorkerHarness(storage) {
  const port = new EventEmitter();
  const replies = [];
  const progressMessages = [];
  const embedCalls = [];
  const fsStats = {
    readFile: 0,
    writeFile: 0,
    rename: 0,
    mkdir: 0,
    writtenPaths: [],
    renamedPairs: [],
  };
  const resetStats = () => {
    fsStats.readFile = 0;
    fsStats.writeFile = 0;
    fsStats.rename = 0;
    fsStats.mkdir = 0;
    fsStats.writtenPaths.length = 0;
    fsStats.renamedPairs.length = 0;
    embedCalls.length = 0;
    progressMessages.length = 0;
  };

  port.postMessage = (reply) => {
    if (reply.progress) {
      progressMessages.push(reply.progress);
    } else {
      replies.push(reply);
    }
  };

  const fsSpy = {
    ...fs,
    readFile: async (...args) => {
      fsStats.readFile++;
      return fs.readFile(...args);
    },
    writeFile: async (filePath, ...rest) => {
      fsStats.writeFile++;
      fsStats.writtenPaths.push(filePath);
      return fs.writeFile(filePath, ...rest);
    },
    rename: async (from, to) => {
      fsStats.rename++;
      fsStats.renamedPairs.push([from, to]);
      return fs.rename(from, to);
    },
    mkdir: async (...args) => {
      fsStats.mkdir++;
      return fs.mkdir(...args);
    },
  };

  const transformersStub = {
    env: {},
    pipeline: async () => async (text) => {
      embedCalls.push(text);
      return { data: new Float32Array(deterministicVector(text)) };
    },
  };

  const source = (await fs.readFile(WORKER_FILE, 'utf8')).replace(
    "await import('@huggingface/transformers')",
    'transformersStub'
  );
  const localRequire = createRequire(WORKER_FILE);
  const warnings = [];
  vm.runInNewContext(source, {
    require: (name) => {
      if (name === 'node:worker_threads') {
        return { parentPort: port, workerData: { storage } };
      }
      if (name === 'node:fs/promises') {
        return fsSpy;
      }
      return localRequire(name);
    },
    transformersStub,
    console: { ...console, warn: (msg) => warnings.push(msg) },
    process: { env: {} },
    globalThis: { fetch: () => {} },
    Headers,
    AbortSignal,
    URL,
  });

  let nextId = 0;
  const send = (message) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const origPost = port.postMessage;
      port.postMessage = (reply) => {
        origPost(reply);
        if (reply.id === id && !reply.progress) {
          port.postMessage = origPost;
          if (reply.error) {
            reject(new Error(reply.error));
          } else {
            resolve(structuredClone(reply.result));
          }
        }
      };
      port.emit('message', { ...message, id });
    });

  return { send, fsStats, resetStats, embedCalls, progressMessages, warnings };
}

function baselineSearch(query, documents, maxResults = 200) {
  const queryVector = Array.from(new Float32Array(deterministicVector(query)));
  const matches = [];
  for (const [file, content] of Object.entries(documents)) {
    const chunks = chunksFor(content);
    const vectors = chunks.map((chunk) =>
      Array.from(new Float32Array(deterministicVector(chunk.text)))
    );
    const fileTitle = path
      .basename(file)
      .replace(/\.(tagdoc|flow|canvas|json)$/i, '')
      .replace(/_/g, ' ');
    let best = null;
    chunks.forEach((chunk, i) => {
      const score = cosine(queryVector, vectors[i]);
      const rank =
        score +
        0.08 * lexicalAffinity(query, chunk.text) +
        0.04 * lexicalAffinity(query, fileTitle);
      if (!best || rank > best.rank) {
        best = { path: file, score, rank, line: chunk.line, text: chunk.text.slice(0, 300) };
      }
    });
    if (best) {
      matches.push(best);
    }
  }
  return matches
    .sort((a, b) => b.rank - a.rank || a.path.localeCompare(b.path))
    .slice(0, maxResults);
}

test('pre-tokenized lexical affinity matches lexicalAffinity identically', () => {
  const pairs = [
    ['grid grid infrastructure', 'Grid upgrades and infrastructure'],
    ['electricite', 'électricité et réseau'],
    ['', 'some non-empty text'],
    ['query terms', ''],
    ['   ---   ', 'punctuation only'],
    ['Renewable Energy 2026!', '2026 renewable solar energy grid'],
  ];
  for (const [query, text] of pairs) {
    const terms = tokenizeQueryTerms(query);
    assert.equal(lexicalAffinityForTerms(terms, text), lexicalAffinity(query, text));
  }
});

test('warm-cache searches perform zero disk reads and zero disk writes after initial load', async (t) => {
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-embed-cache-'));
  t.after(() => fs.rm(storage, { recursive: true, force: true }));

  const vault = '/vaults/policy-debate';
  const documents = {};
  for (let i = 0; i < 20; i++) {
    documents[`Note_${i}.tagdoc`] = `Topic ${i} discusses grid transmission and energy policy.`;
  }

  const worker1 = await createWorkerHarness(storage);
  // Cold search: reads once (ENOENT), embeds 1 query + 20 notes, writes atomically once.
  const firstResults = await worker1.send({
    type: 'search',
    vault,
    query: 'grid transmission',
    documents,
  });
  assert.equal(firstResults.length, 20);
  assert.equal(worker1.fsStats.readFile, 1);
  assert.equal(worker1.fsStats.writeFile, 1);
  assert.equal(worker1.fsStats.rename, 1);
  assert.equal(worker1.embedCalls.length, 21);

  const indexFile = path.join(storage, 'indexes', `${digest(vault)}.json`);
  assert.equal(worker1.fsStats.writtenPaths[0], `${indexFile}.tmp`);
  assert.deepEqual(worker1.fsStats.renamedPairs[0], [`${indexFile}.tmp`, indexFile]);

  // Second search in same worker with unchanged documents: 0 disk reads, 0 disk writes, 0 note embeds.
  worker1.resetStats();
  const secondResults = await worker1.send({
    type: 'search',
    vault,
    query: 'energy policy',
    documents,
  });
  assert.equal(secondResults.length, 20);
  assert.equal(worker1.fsStats.readFile, 0);
  assert.equal(worker1.fsStats.writeFile, 0);
  assert.equal(worker1.fsStats.rename, 0);
  assert.equal(worker1.embedCalls.length, 1); // Only the query itself
  assert.ok(
    worker1.progressMessages.length < 20,
    `Expected throttled progress reports, got ${worker1.progressMessages.length}`
  );

  // Fresh worker after restart: reads once from disk, validates once, performs 0 writes.
  const worker2 = await createWorkerHarness(storage);
  const thirdResults = await worker2.send({
    type: 'search',
    vault,
    query: 'energy policy',
    documents,
  });
  assert.deepEqual(thirdResults, secondResults);
  assert.equal(worker2.fsStats.readFile, 1);
  assert.equal(worker2.fsStats.writeFile, 0);
  assert.equal(worker2.fsStats.rename, 0);
  assert.equal(worker2.embedCalls.length, 1);

  // Subsequent search on fresh worker: 0 reads, 0 writes.
  worker2.resetStats();
  const fourthResults = await worker2.send({
    type: 'search',
    vault,
    query: 'grid transmission',
    documents,
  });
  assert.deepEqual(fourthResults, firstResults);
  assert.equal(worker2.fsStats.readFile, 0);
  assert.equal(worker2.fsStats.writeFile, 0);
  assert.equal(worker2.fsStats.rename, 0);
  assert.equal(worker2.embedCalls.length, 1);
});

test('filtered searches preserve all unfiltered notes in memory and on disk', async (t) => {
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-embed-filter-'));
  t.after(() => fs.rm(storage, { recursive: true, force: true }));

  const vault = '/vaults/filtered';
  const fullDocs = {
    'Grid.tagdoc': 'Electric grid transmission infrastructure.',
    'Solar.tagdoc': 'Solar panels reduce carbon emissions.',
    'Food.tagdoc': 'Chocolate brownies with butter and sugar.',
  };

  const worker = await createWorkerHarness(storage);
  await worker.send({ type: 'search', vault, query: 'grid', documents: fullDocs });

  // Clean filtered search with only Grid.tagdoc
  worker.resetStats();
  const filteredResults = await worker.send({
    type: 'search',
    vault,
    query: 'grid',
    documents: { 'Grid.tagdoc': fullDocs['Grid.tagdoc'] },
  });
  assert.deepEqual(
    filteredResults.map((r) => r.path),
    ['Grid.tagdoc']
  );
  assert.equal(worker.fsStats.readFile, 0);
  assert.equal(worker.fsStats.writeFile, 0);

  // Follow-up unfiltered search must still have Solar.tagdoc and Food.tagdoc cached
  worker.resetStats();
  await worker.send({ type: 'search', vault, query: 'solar', documents: fullDocs });
  assert.equal(worker.embedCalls.length, 1);
  assert.equal(worker.fsStats.writeFile, 0);

  // Filtered search where the single filtered note IS edited -> dirty write must retain unfiltered notes
  worker.resetStats();
  const editedGrid = 'Updated electric grid modernization plan.';
  await worker.send({
    type: 'search',
    vault,
    query: 'modernization',
    documents: { 'Grid.tagdoc': editedGrid },
  });
  assert.equal(worker.embedCalls.length, 2); // query + edited Grid.tagdoc
  assert.equal(worker.fsStats.writeFile, 1);
  assert.equal(worker.fsStats.rename, 1);

  const indexFile = path.join(storage, 'indexes', `${digest(vault)}.json`);
  const persisted = JSON.parse(await fs.readFile(indexFile, 'utf8'));
  assert.equal(persisted.model, MODEL);
  assert.deepEqual(Object.keys(persisted.documents).sort(), [
    'Food.tagdoc',
    'Grid.tagdoc',
    'Solar.tagdoc',
  ]);
  assert.equal(persisted.documents['Grid.tagdoc'].hash, digest(editedGrid));
  assert.equal(persisted.documents['Solar.tagdoc'].hash, digest(fullDocs['Solar.tagdoc']));
  assert.equal(persisted.documents['Food.tagdoc'].hash, digest(fullDocs['Food.tagdoc']));
});

test('editing one note re-embeds only that note and switching vaults evicts the previous vault cache', async (t) => {
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-embed-switch-'));
  t.after(() => fs.rm(storage, { recursive: true, force: true }));

  const vaultA = '/vaults/a';
  const vaultB = '/vaults/b';
  const docsA = {
    'Alpha.tagdoc': 'Alpha policy evidence.',
    'Beta.tagdoc': 'Beta climate evidence.',
  };
  const docsB = {
    'Gamma.tagdoc': 'Gamma economics evidence.',
  };

  const worker = await createWorkerHarness(storage);
  await worker.send({ type: 'search', vault: vaultA, query: 'policy', documents: docsA });

  // Edit one note in vault A
  worker.resetStats();
  const updatedDocsA = { ...docsA, 'Beta.tagdoc': 'Beta updated renewable evidence.' };
  await worker.send({ type: 'search', vault: vaultA, query: 'renewable', documents: updatedDocsA });
  assert.equal(worker.embedCalls.length, 2); // query + Beta.tagdoc only
  assert.equal(worker.fsStats.readFile, 0);
  assert.equal(worker.fsStats.writeFile, 1);
  assert.equal(worker.fsStats.rename, 1);

  // Switch to vault B -> loads vault B, replaces in-memory cache
  worker.resetStats();
  await worker.send({ type: 'search', vault: vaultB, query: 'economics', documents: docsB });
  assert.equal(worker.fsStats.readFile, 1);
  assert.equal(worker.fsStats.writeFile, 1);

  // Switch back to vault A -> must reload vault A from disk (single active vault in memory), 0 note re-embeds, 0 writes
  worker.resetStats();
  await worker.send({ type: 'search', vault: vaultA, query: 'renewable', documents: updatedDocsA });
  assert.equal(worker.fsStats.readFile, 1);
  assert.equal(worker.fsStats.writeFile, 0);
  assert.equal(worker.embedCalls.length, 1); // query only
});

test('corrupt index recovery marks cache dirty and atomically persists a valid index', async (t) => {
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-embed-corrupt-'));
  t.after(() => fs.rm(storage, { recursive: true, force: true }));

  const vault = '/vaults/corrupt';
  const indexDir = path.join(storage, 'indexes');
  const indexFile = path.join(indexDir, `${digest(vault)}.json`);
  await fs.mkdir(indexDir, { recursive: true });
  await fs.writeFile(indexFile, '{not valid json');

  const worker = await createWorkerHarness(storage);
  const docs = { 'Case.tagdoc': 'Climate resilience policy.' };
  const results = await worker.send({ type: 'search', vault, query: 'climate', documents: docs });
  assert.equal(results.length, 1);
  assert.equal(worker.fsStats.writeFile, 1);
  assert.equal(worker.fsStats.rename, 1);
  assert.ok(worker.warnings.some((w) => /Rebuilding invalid semantic index/.test(w)));

  const repaired = JSON.parse(await fs.readFile(indexFile, 'utf8'));
  assert.equal(repaired.model, MODEL);
  assert.ok(repaired.documents['Case.tagdoc']);

  worker.resetStats();
  await worker.send({ type: 'search', vault, query: 'climate', documents: docs });
  assert.equal(worker.fsStats.readFile, 0);
  assert.equal(worker.fsStats.writeFile, 0);
});

test('optimized search matches baseline score, rank, line, snippet, and tie-breaking identically', async (t) => {
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-embed-parity-'));
  t.after(() => fs.rm(storage, { recursive: true, force: true }));

  const vault = '/vaults/parity';
  const longBody = Array.from({ length: 220 }, (_, i) => `word${i} transmission grid`).join(' ');
  const documents = {
    'B_Tie.tagdoc': 'Identical content for tie breaking.',
    'A_Tie.tagdoc': 'Identical content for tie breaking.',
    'Résumé_Énergie.tagdoc': `First line\nÉlectricité et réseau\n${longBody}`,
    'Flow_Notes.flow':
      'Speaker 1 argued political capital matters.\nSpeaker 2 extended grid impact.',
  };

  const worker = await createWorkerHarness(storage);
  for (const query of ['electricite transmission', 'identical tie', 'political capital']) {
    const expected = baselineSearch(query, documents);
    const actual = await worker.send({ type: 'search', vault, query, documents });
    assert.deepEqual(actual, expected, `Parity mismatch for unfiltered query: ${query}`);
  }

  // Filtered subset parity
  const subset = {
    'Résumé_Énergie.tagdoc': documents['Résumé_Énergie.tagdoc'],
    'Flow_Notes.flow': documents['Flow_Notes.flow'],
  };
  const expectedFiltered = baselineSearch('grid impact', subset);
  const actualFiltered = await worker.send({
    type: 'search',
    vault,
    query: 'grid impact',
    documents: subset,
  });
  assert.deepEqual(actualFiltered, expectedFiltered);
});
