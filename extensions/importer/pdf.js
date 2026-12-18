import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { WorkerMessageHandler } from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { documentResult, requireBytes } from './document.js';

// Use PDF.js's supported in-process worker handler inside the extension's existing sandbox worker.
globalThis.pdfjsWorker = { WorkerMessageHandler };

export async function importPdf(source) {
  requireBytes(source);
  const task = getDocument({
    data: source.slice(),
    isEvalSupported: false,
    useWasm: false,
    useWorkerFetch: false,
    disableFontFace: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    stopAtErrors: true,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 1000) {
      throw new Error('PDF imports are limited to 1,000 pages.');
    }
    const content = [];
    let length = 0;
    let emptyPages = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const reader = page.streamTextContent().getReader();
      let line = '';
      let hasText = false;
      const flush = () => {
        if (line.trim()) {
          content.push({ type: 'paragraph', content: [{ type: 'text', text: line }] });
          hasText = true;
        }
        line = '';
      };
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) {
            break;
          }
          for (const item of value.items) {
            if (typeof item.str !== 'string') {
              continue;
            }
            length += item.str.length;
            if (length > 1_000_000) {
              throw new Error('PDF text exceeds the 1,000,000 character import limit.');
            }
            line += item.str;
            if (item.hasEOL) {
              flush();
            }
          }
        }
        flush();
      } finally {
        await reader.cancel();
        reader.releaseLock();
        page.cleanup();
      }
      if (!hasText) {
        emptyPages++;
      }
    }
    if (!content.length) {
      throw new Error(
        'This PDF contains no extractable text. Scanned PDFs require OCR outside Tagline.'
      );
    }
    const warnings = new Set([
      'PDF text was extracted in file reading order. Columns, line breaks, tables, links, images, and formatting may not match the page; verify quotations against the original.',
    ]);
    if (emptyPages) {
      warnings.add(
        `${emptyPages} page(s) contained no extractable text and were omitted. Scanned pages require OCR outside Tagline.`
      );
    }
    return documentResult(content, warnings);
  } finally {
    await task.destroy();
  }
}
