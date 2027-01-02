const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  digest,
  chunksFor,
  cosine,
  lexicalAffinity,
  parseEmbeddingCache,
  validCachedVectors,
} = require('./embeddingMath.cjs');
const { withTransformersEnv, bindWorkerQueue } = require('./mlWorkerSupport.cjs');

const MODEL = 'Xenova/all-MiniLM-L6-v2';
let pipelinePromise;
let extractor;

async function loadModel(token, online, report) {
  if (extractor) {
    return extractor;
  }
  if (pipelinePromise) {
    return pipelinePromise;
  }
  pipelinePromise = withTransformersEnv(
    {
      storage: workerData.storage,
      online,
      token,
      timeoutMs: 180000,
      report,
      fallbackLabel: MODEL,
    },
    async ({ transformers: { pipeline }, progress_callback }) => {
      extractor = await pipeline('feature-extraction', MODEL, {
        dtype: 'q8',
        device: 'cpu',
        local_files_only: !online,
        progress_callback,
      });
      return extractor;
    }
  );
  try {
    return await pipelinePromise;
  } finally {
    pipelinePromise = null;
  }
}

async function embed(model, text) {
  const result = await model(text, { pooling: 'mean', normalize: true });
  return Array.from(result.data);
}

async function search({ query, documents, vault, maxResults = 200 }, report) {
  const model = await loadModel('', false, report);
  const indexDir = path.join(workerData.storage, 'indexes');
  const indexFile = path.join(indexDir, `${digest(vault)}.json`);
  let cache = {};
  let saved;
  try {
    saved = await fs.readFile(indexFile, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') {
      throw new Error(`Cannot read semantic index: ${e.message}`);
    }
  }
  if (saved !== undefined) {
    try {
      cache = parseEmbeddingCache(saved, MODEL);
    } catch (error) {
      console.warn(`Rebuilding invalid semantic index: ${error.message}`);
      report('Rebuilding invalid semantic index.');
    }
  }
  const nextCache = {};
  const queryVector = await embed(model, query);
  const matches = [];
  let count = 0;
  for (const [file, content] of Object.entries(documents)) {
    const chunks = chunksFor(content);
    const hash = digest(content);
    const entry = Object.hasOwn(cache, file) ? cache[file] : null;
    const cached = validCachedVectors(entry, hash, chunks.length, queryVector.length)
      ? entry
      : null;
    if (entry?.hash === hash && !cached) {
      console.warn(`Rebuilding invalid cached vectors for ${file}`);
    }
    const vectors = cached ? cached.vectors : [];
    if (!cached) {
      for (const chunk of chunks) {
        vectors.push(await embed(model, chunk.text));
      }
    }
    nextCache[file] = { hash, vectors };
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
    report(`Indexed ${++count} / ${Object.keys(documents).length} notes locally`);
  }
  await fs.mkdir(indexDir, { recursive: true });
  await fs.writeFile(indexFile + '.tmp', JSON.stringify({ model: MODEL, documents: nextCache }));
  await fs.rename(indexFile + '.tmp', indexFile);
  return matches
    .sort((a, b) => b.rank - a.rank || a.path.localeCompare(b.path))
    .slice(0, maxResults);
}

bindWorkerQueue(parentPort, {
  errorPrefix: 'Local embeddings failed',
  handle: async (message, report) => {
    if (message.type === 'search') {
      return search(message, report);
    }
    if (message.type === 'embed') {
      if (!extractor) {
        throw new Error('Load the embedding model first.');
      }
      return embed(extractor, message.text);
    }
    await loadModel(message.token || '', message.type === 'download', report);
    return { ready: true, model: MODEL };
  },
});
