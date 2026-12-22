import { parsePins, serializePins } from '../../electron/pinsFile.cjs';
import { importMarkdown } from './documentImport.js';
import { parseTagDocument, serializeTagDocument } from '../../src/lib/editor/tagDocument.js';
import { dirName } from '../../src/lib/vault/vault.js';
import { parseCanvas } from '../../electron/canvas.mjs';
import { parseFlow } from '../../electron/flow.mjs';
import { sha256 } from '@noble/hashes/sha256';

export const REPORT = '.tagline/extensions/importer/markdown-to-json.json';
const ORIGINALS = '.tagline/extensions/importer/markdown-originals';
const encoder = new TextEncoder();
const decode = (base64) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
const encode = (bytes) => {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  }
  return btoa(binary);
};
const text = (base64) =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(decode(base64));
const hash = async (value) =>
  [...sha256(value)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
function normalize(value) {
  const parts = [];
  for (const part of value.split('/')) {
    if (part === '..' && parts.length && parts.at(-1) !== '..') {
      parts.pop();
    } else if (part && part !== '.') {
      parts.push(part);
    }
  }
  return parts.join('/');
}
function relativeTo(directory, file) {
  const from = directory.split('/').filter(Boolean);
  const to = file.split('/');
  while (from.length && to.length && from[0] === to[0]) {
    from.shift();
    to.shift();
  }
  return [...from.map(() => '..'), ...to].join('/');
}

function resolveImportSource(target, paths) {
  const normalized = normalize(target.trim().replace(/\\/g, '/')).toLowerCase();
  const exact = paths.find((path) => path.toLowerCase() === normalized);
  if (exact) {
    return exact;
  }
  const stem = normalized.replace(/\.md$/i, '');
  return (
    paths.find((path) => {
      const candidate = path.toLowerCase().replace(/\.md$/i, '');
      return candidate === stem || candidate.endsWith(`/${stem}`);
    }) || null
  );
}

function rewriteImportLinks(value, oldPath, newPath, paths) {
  return value.replace(
    /(!?)\[\[([^\]|#]+)(#[^\]|]*)?(\|[^\]]*)?\]\]/g,
    (full, bang, target, heading = '', alias = '') => {
      if (resolveImportSource(target, paths) !== oldPath) {
        return full;
      }
      return `${bang}[[${newPath}${heading}${alias}]]`;
    }
  );
}

export async function importMarkdownVault(snapshot) {
  const inputs = new Map(snapshot.files.map((file) => [file.path, file.base64]));
  const outputs = new Map(inputs);
  const write = (file, value) => outputs.set(file, encode(encoder.encode(value)));
  const files = [...inputs.keys()]
    .filter((file) => !file.split('/').some((part) => part.startsWith('.')))
    .sort();
  const occupied = new Set();
  for (const directory of snapshot.directories || []) {
    occupied.add(directory.toLowerCase());
  }
  for (const file of inputs.keys()) {
    const parts = file.split('/');
    while (parts.length) {
      occupied.add(parts.join('/').toLowerCase());
      parts.pop();
    }
  }
  if ([...inputs.keys()].some((file) => file.toLowerCase() === REPORT.toLowerCase())) {
    throw new Error(
      'A conversion report already exists. Review it before running conversion again.'
    );
  }
  const report = { version: 1, entries: [], references: [], warnings: [] };
  const converted = new Map();
  for (const source of files.filter((file) => /\.md$/i.test(file))) {
    const bytes = decode(inputs.get(source));
    const destination = source.replace(/\.md$/i, '.tagdoc');
    const entry = { source, destination, sourceHash: await hash(bytes), warnings: [] };
    report.entries.push(entry);
    if (occupied.has(destination.toLowerCase())) {
      Object.assign(entry, {
        status: 'skipped',
        reason: 'Destination already exists (ignoring case).',
      });
      continue;
    }
    let result;
    try {
      const sourceText = text(inputs.get(source));
      if (encode(encoder.encode(sourceText)) !== inputs.get(source)) {
        throw new Error('Source encoding cannot be preserved.');
      }
      result = importMarkdown(sourceText);
    } catch (error) {
      Object.assign(entry, { status: 'skipped', reason: error.message });
      continue;
    }
    occupied.add(destination.toLowerCase());
    entry.status = 'converted';
    entry.warnings = result.warnings;
    entry.original = `${ORIGINALS}/${source}`;
    converted.set(source, { entry, document: result.document });
  }

  const mapping = new Map([...converted].map(([source, { entry }]) => [source, entry.destination]));
  const target = (value, relativeTo, wiki = false, markdownLink = false) => {
    if (typeof value !== 'string' || /^(?:[a-z][a-z\d+.-]*:|[\\/]|#)/i.test(value)) {
      return value;
    }
    const at = value.search(/[?#]/);
    const file = at < 0 ? value : value.slice(0, at);
    const suffix = at < 0 ? '' : value.slice(at);
    let decoded;
    try {
      decoded = decodeURIComponent(file);
    } catch {
      return value;
    }
    const relative = normalize(`${dirName(relativeTo)}/${decoded}`);
    const explicitRelative = /^\.\.?\//.test(decoded);
    const source = resolveImportSource(
      explicitRelative || markdownLink ? relative : decoded,
      [...mapping.keys()]
    );
    const destination = mapping.get(source);
    if (!destination) {
      return value;
    }
    const next =
      !wiki && (explicitRelative || markdownLink)
        ? relativeToPath(relativeTo, destination)
        : destination;
    return `${file === decoded ? next : encodeURI(next)}${suffix}`;
  };
  const rewriteDocument = (node, file) => {
    if (node.type === 'wikiLink' && node.attrs) {
      node.attrs.target = target(node.attrs.target, file, true);
    }
    for (const mark of node.marks || []) {
      if (mark.type === 'link' && mark.attrs) {
        mark.attrs.href = target(mark.attrs.href, file, false, true);
      }
    }
    for (const child of node.content || []) {
      rewriteDocument(child, file);
    }
  };
  const rewriteText = (text) => {
    const sources = [...mapping.keys()];
    for (const [source, destination] of mapping) {
      text = rewriteImportLinks(text, source, destination, sources);
    }
    return text;
  };
  for (const [source, { entry, document }] of converted) {
    rewriteDocument(document.content, source);
    const output = serializeTagDocument(document);
    if (occupied.has(entry.original.toLowerCase())) {
      throw new Error(`Original archive already exists: ${entry.original}`);
    }
    write(entry.destination, output);
    outputs.set(entry.original, inputs.get(source));
    outputs.delete(source);
    entry.outputHash = await hash(encoder.encode(output));
  }
  for (const file of files.filter((file) => /\.(tagdoc|canvas|flow)$/i.test(file))) {
    let before;
    let value;
    try {
      before = text(inputs.get(file));
      if (/\.tagdoc$/i.test(file)) {
        value = parseTagDocument(before);
      } else {
        if (/\.canvas$/i.test(file)) {
          parseCanvas(before);
        } else {
          parseFlow(before);
        }
        value = JSON.parse(before);
      }
    } catch (error) {
      report.warnings.push(`${file}: references were not updated: ${error.message}`);
      continue;
    }
    if (/\.tagdoc$/i.test(file)) {
      rewriteDocument(value.content, file);
    } else if (/\.canvas$/i.test(file)) {
      for (const node of value.nodes || []) {
        if (node.type === 'file') {
          node.file = target(node.file, file, true);
        } else if (node.type === 'text') {
          node.text = rewriteText(node.text);
        }
      }
    } else {
      for (const sheet of value.sheets) {
        sheet.rows = sheet.rows.map((row) => row.map(rewriteText));
      }
    }
    const after = /\.tagdoc$/i.test(file)
      ? serializeTagDocument(value)
      : JSON.stringify(value, null, 2);
    if (JSON.stringify(value) !== JSON.stringify(JSON.parse(before))) {
      write(file, after);
      report.references.push({ path: file, outputHash: await hash(encoder.encode(after)) });
    }
  }
  const pinsPath = '.tagline/pins.json';
  const pinsSource = inputs.has(pinsPath) ? text(inputs.get(pinsPath)) : null;
  if (pinsSource !== null) {
    const pins = parsePins(pinsSource);
    if (!pins) {
      report.warnings.push('Pinned items are invalid and were left unchanged.');
    } else {
      const favorites = pins.favorites.map((file) => mapping.get(file) || file);
      const pinnedTabs = pins.pinnedTabs.map((file) => mapping.get(file) || file);
      if (
        favorites.some((file, index) => file !== pins.favorites[index]) ||
        pinnedTabs.some((file, index) => file !== pins.pinnedTabs[index])
      ) {
        const after = serializePins({ favorites, pinnedTabs });
        write(pinsPath, after);
        report.references.push({ path: pinsPath, outputHash: await hash(encoder.encode(after)) });
      }
    }
  }
  report.summary = {
    converted: converted.size,
    skipped: report.entries.length - converted.size,
    review: report.entries.filter((entry) => entry.warnings.length).length,
  };
  write(REPORT, JSON.stringify(report, null, 2) + '\n');
  await validateMarkdownVault(outputs, report);
  return {
    changes: [...new Set([...inputs.keys(), ...outputs.keys()])]
      .filter((file) => inputs.get(file) !== outputs.get(file))
      .map((file) => ({ path: file, base64: outputs.get(file) ?? null })),
    report: REPORT,
    summary: `${report.summary.converted} converted, ${report.summary.skipped} kept as legacy Markdown, ${report.summary.review} need review. ${report.warnings.length} reference warnings.`,
  };
}

const relativeToPath = (source, destination) => relativeTo(dirName(source), destination);

async function validateMarkdownVault(outputs, report) {
  for (const entry of report.entries) {
    const original = decode(outputs.get(entry.original || entry.source));
    if ((await hash(original)) !== entry.sourceHash) {
      throw new Error(`Original Markdown was not preserved: ${entry.source}`);
    }
    if (entry.status === 'converted') {
      const output = text(outputs.get(entry.destination));
      parseTagDocument(output);
      if ((await hash(encoder.encode(output))) !== entry.outputHash) {
        throw new Error(`Converted document changed before validation: ${entry.destination}`);
      }
    }
  }
  for (const entry of report.references) {
    if ((await hash(decode(outputs.get(entry.path)))) !== entry.outputHash) {
      throw new Error(`Updated references changed before validation: ${entry.path}`);
    }
  }
}
