const { parentPort, workerData } = require('node:worker_threads');
const { withTransformersEnv, bindWorkerQueue } = require('./mlWorkerSupport.cjs');

const MODEL = workerData.model;
const MAX_INPUT_TOKENS = 16384;
let summarizer;

async function getSummarizer(report) {
  if (summarizer) {
    return summarizer;
  }
  return withTransformersEnv(
    {
      storage: workerData.storage,
      online: true,
      timeoutMs: 600000,
      report,
      fallbackLabel: MODEL,
    },
    async ({ transformers: { pipeline }, progress_callback }) => {
      summarizer = await pipeline('summarization', MODEL, {
        dtype: 'q8',
        device: 'cpu',
        progress_callback,
      });
      return summarizer;
    }
  );
}

async function summarize(content, report) {
  const { model, tokenizer } = await getSummarizer(report);
  report('Summarizing document locally...');
  const taskPrefix = model.config.task_specific_params?.summarization?.prefix || '';
  const text = taskPrefix + (model.config.prefix || '') + content;
  // Pipeline generation options do not reach the tokenizer. Bound encoder inputs explicitly.
  let inputs = tokenizer(text, {
    padding: true,
    truncation: true,
    max_length: MAX_INPUT_TOKENS,
  });
  const globalBlockSize = model.config.global_block_size ?? 16;
  // Transient-global attention creates floor(sequence_length / block_size) global tokens.
  // Its ONNX reshape cannot handle zero global tokens, so pad only short inputs.
  if (inputs.input_ids.dims[1] < globalBlockSize) {
    inputs = tokenizer(text, {
      padding: 'max_length',
      truncation: true,
      max_length: globalBlockSize,
    });
  }
  const result = await model.generate({ ...inputs, max_new_tokens: 512 });
  const summary = tokenizer.batch_decode(result, { skip_special_tokens: true })[0];
  if (typeof summary !== 'string' || !summary.trim()) {
    throw new Error('The model returned an empty summary.');
  }
  return summary.trim();
}

bindWorkerQueue(parentPort, {
  errorPrefix: 'Document summarization failed',
  handle: async (message, report) => {
    if (message.type === 'summarize') {
      return summarize(message.content, report);
    }
    await getSummarizer(report);
    return { ready: true, model: MODEL };
  },
});
