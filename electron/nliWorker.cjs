const { parentPort } = require('node:worker_threads');
const path = require('node:path');
const { chunkPremise, softmax, MAX_POSITIONS } = require('./nliMath.cjs');
const { withTransformersEnv, bindWorkerQueue } = require('./mlWorkerSupport.cjs');

let loaded = null;

async function load({ source, storage, token, online }, report) {
  if (loaded) {
    return loaded.info;
  }
  const id = source.folder ? path.basename(source.folder) : source.repo;
  return withTransformersEnv(
    {
      storage,
      folder: source.folder,
      online,
      token,
      timeoutMs: 600000,
      report,
      fallbackLabel: id,
    },
    async ({
      transformers: { AutoTokenizer, AutoModelForSequenceClassification },
      allowRemoteModels,
      progress_callback,
    }) => {
      const options = {
        local_files_only: !allowRemoteModels,
        progress_callback,
      };
      const tokenizer = await AutoTokenizer.from_pretrained(id, options);
      const model = await AutoModelForSequenceClassification.from_pretrained(id, {
        ...options,
        dtype: 'q8',
        device: 'cpu',
      });
      const labels = Object.entries(model.config.id2label || {});
      const entailment = labels.find(([, label]) => String(label).toLowerCase() === 'entailment');
      if (labels.length !== 2 || !entailment) {
        await model.dispose?.();
        throw new Error('This model is not a two-label entailment classifier.');
      }
      loaded = {
        tokenizer,
        model,
        entailment: Number(entailment[0]),
        info: { ready: true, model: source.folder || source.repo },
      };
      return loaded.info;
    }
  );
}

async function analyze({ premise, hypotheses }, report) {
  if (!loaded) {
    throw new Error('Load the model first.');
  }
  const { tokenizer, model, entailment } = loaded;
  const count = (text) => tokenizer.encode(text, { add_special_tokens: false }).length;
  const longest = Math.max(...hypotheses.map(count));
  if (longest > 128) {
    throw new Error('Hypotheses must be at most 128 tokens.');
  }
  const { chunks, truncated } = chunkPremise(premise, count, MAX_POSITIONS - longest - 4);
  const results = [];
  for (const [i, hypothesis] of hypotheses.entries()) {
    const scores = [];
    for (let start = 0; start < chunks.length; start += 8) {
      report(`Hypothesis ${i + 1} / ${hypotheses.length}: passage ${start + 1} / ${chunks.length}`);
      const batch = chunks.slice(start, start + 8);
      const inputs = tokenizer(batch, {
        text_pair: batch.map(() => hypothesis),
        padding: true,
        truncation: true,
        max_length: MAX_POSITIONS,
      });
      const { logits } = await model(inputs);
      const width = logits.dims[1];
      for (let row = 0; row < batch.length; row++) {
        scores.push(
          softmax(Array.from(logits.data.slice(row * width, row * width + width)))[entailment]
        );
      }
    }
    const best = scores.reduce((top, score, index) => (score > scores[top] ? index : top), 0);
    results.push({
      hypothesis,
      entailment: scores[best],
      passage: chunks[best],
      passageIndex: best,
      scores,
    });
  }
  return { results, passages: chunks.length, truncated };
}

bindWorkerQueue(parentPort, {
  errorPrefix: 'Political DEBATE model failed',
  handle: (message, report) =>
    message.type === 'analyze' ? analyze(message, report) : load(message, report),
});
