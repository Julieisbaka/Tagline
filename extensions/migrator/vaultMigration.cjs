const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { parsePins, serializePins } = require('../../electron/pinsFile.cjs');

const REPORT = '.tagline/migrations/markdown-to-json.json';
const ORIGINALS = '.tagline/migrations/markdown-originals';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const portable = (value) => value.split(path.sep).join('/');
const applicationRoot = path.join(__dirname, '..', '..');
const load = (file) => import(pathToFileURL(path.join(applicationRoot, 'src', 'lib', file)));

async function filesIn(root, occupied, dir = '') {
  const files = [];
  for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
    if (entry.name.startsWith('.')) {
      continue;
    }
    const relative = path.join(dir, entry.name);
    occupied.add(portable(relative).toLowerCase());
    if (entry.isDirectory()) {
      files.push(...(await filesIn(root, occupied, relative)));
    } else if (entry.isFile()) {
      files.push(portable(relative));
    }
  }
  return files.sort();
}

async function optionalRead(file) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function convertMarkdownVault(root, { backup } = {}) {
  const { migrateMarkdown } = await import(
    pathToFileURL(path.join(__dirname, 'documentMigration.js'))
  );
  const { parseTagDocument, serializeTagDocument } = await load('editor/tagDocument.js');
  const { resolveLink, rewriteLinks } = await load('vault/vault.js');
  const { parseCanvas } = await import(
    pathToFileURL(path.join(applicationRoot, 'electron', 'canvas.mjs'))
  );
  const { parseFlow } = await import(
    pathToFileURL(path.join(applicationRoot, 'electron', 'flow.mjs'))
  );
  const occupied = new Set();
  const files = await filesIn(root, occupied);
  const report = { version: 1, backup, entries: [], references: [], warnings: [] };
  const converted = new Map();
  for (const source of files.filter((file) => /\.md$/i.test(file))) {
    const bytes = await fs.readFile(path.join(root, source));
    const destination = source.replace(/\.md$/i, '.tagdoc');
    const entry = { source, destination, sourceHash: hash(bytes), warnings: [] };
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
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (!Buffer.from(text).equals(bytes)) {
        throw new Error('Source encoding cannot be preserved.');
      }
      result = migrateMarkdown(text);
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
    const relative = path.posix.normalize(path.posix.join(path.posix.dirname(relativeTo), decoded));
    const explicitRelative = /^\.\.?\//.test(decoded);
    const source = resolveLink(explicitRelative || markdownLink ? relative : decoded, files);
    const destination = mapping.get(source);
    if (!destination) {
      return value;
    }
    const next =
      !wiki && (explicitRelative || markdownLink)
        ? path.posix.relative(path.posix.dirname(relativeTo), destination)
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
    for (const [source, destination] of mapping) {
      text = rewriteLinks(text, source, destination, files, true);
    }
    return text;
  };
  await fs.mkdir(path.join(root, ORIGINALS), { recursive: true });
  for (const [source, { entry, document }] of converted) {
    rewriteDocument(document.content, source);
    const output = serializeTagDocument(document);
    await fs.writeFile(path.join(root, entry.destination), output, { flag: 'wx' });
    await fs.mkdir(path.dirname(path.join(root, entry.original)), { recursive: true });
    // Keep exact source bytes in the upgraded vault as well as the sibling backup.
    await fs.copyFile(
      path.join(root, source),
      path.join(root, entry.original),
      fs.constants.COPYFILE_EXCL
    );
    await fs.unlink(path.join(root, source));
    entry.outputHash = hash(output);
  }
  for (const file of files.filter((file) => /\.(tagdoc|canvas|flow)$/i.test(file))) {
    const before = await fs.readFile(path.join(root, file), 'utf8');
    let value;
    try {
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
      await fs.writeFile(path.join(root, file), after);
      report.references.push({ path: file, outputHash: hash(after) });
    }
  }
  const pinsPath = '.tagline/pins.json';
  const pinsSource = await optionalRead(path.join(root, pinsPath));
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
        await fs.writeFile(path.join(root, pinsPath), after);
        report.references.push({ path: pinsPath, outputHash: hash(after) });
      }
    }
  }
  report.summary = {
    converted: converted.size,
    skipped: report.entries.length - converted.size,
    review: report.entries.filter((entry) => entry.warnings.length).length,
  };
  await fs.writeFile(path.join(root, REPORT), JSON.stringify(report, null, 2) + '\n', {
    flag: 'wx',
  });
  return {
    report: REPORT,
    summary: `${report.summary.converted} converted, ${report.summary.skipped} kept as legacy Markdown, ${report.summary.review} need review. ${report.warnings.length} reference warnings.`,
  };
}

async function validateMarkdownVault(root) {
  const { parseTagDocument } = await load('editor/tagDocument.js');
  const report = JSON.parse(await fs.readFile(path.join(root, REPORT), 'utf8'));
  for (const entry of report.entries) {
    const original = await fs.readFile(path.join(root, entry.original || entry.source));
    if (hash(original) !== entry.sourceHash) {
      throw new Error(`Original Markdown was not preserved: ${entry.source}`);
    }
    if (entry.status === 'converted') {
      const output = await fs.readFile(path.join(root, entry.destination), 'utf8');
      parseTagDocument(output);
      if (hash(output) !== entry.outputHash) {
        throw new Error(`Converted document changed before validation: ${entry.destination}`);
      }
    }
  }
  for (const entry of report.references) {
    if (hash(await fs.readFile(path.join(root, entry.path))) !== entry.outputHash) {
      throw new Error(`Updated references changed before validation: ${entry.path}`);
    }
  }
}

module.exports = { convertMarkdownVault, validateMarkdownVault, REPORT };
