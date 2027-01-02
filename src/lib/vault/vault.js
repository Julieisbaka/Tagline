// Pure helpers for indexing a vault: names, links, tags, backlinks.
import { flowDocument } from '../flow/flowText.js';
import { parseFlow } from '../../../electron/flow.mjs';
import { parseCanvas } from '../../../electron/canvas.mjs';

/**
 * Test a case-insensitive flow-document extension.
 * @param {string} p - The vault-relative path of the file to test.
 * @returns {boolean} - True if the file has a '.flow' extension, false otherwise.
 */
export const isFlow = (p) => p.toLowerCase().endsWith('.flow');
/**
 * Test a case-insensitive JSON Canvas extension.
 * @param {string} p - The vault-relative path of the file to test.
 * @returns {boolean} - True if the file has a '.canvas' extension, false otherwise.
 */
export const isCanvas = (p) => p.toLowerCase().endsWith('.canvas');
/**
 * Test a case-insensitive JSON-document extension.
 * @param {string} p - The vault-relative path of the file to test.
 * @returns {boolean} - True if the file has a '.json' extension, false otherwise.
 */
export const isJson = (p) => p.toLowerCase().endsWith('.json');
/**
 * Test a case-insensitive Tagline JSON-document extension.
 * @param {string} p - The vault-relative path to test.
 * @returns {boolean} - True if the path has a '.tagdoc' extension.
 */
export const isTagDocument = (p) => p.toLowerCase().endsWith('.tagdoc');
/**
 * Test whether a path is a supported Tagline document type.
 * @param {string} p - The vault-relative path of the file to test.
 * @returns {boolean} - True for supported note, flow, canvas, and Tagline documents.
 */
export const isDocument = (p) => isFlow(p) || isCanvas(p) || isTagDocument(p);

/**
 * Return the filename without a supported document extension.
 * @param {string} p - The vault-relative path of the file.
 * @returns {string} - The filename without its extension.
 */
export function baseName(p) {
  const file = p.split('/').pop();
  return file.replace(/\.(flow|canvas|tagdoc)$/i, '');
}

/**
 * Format a filename using the workspace's extension-visibility preferences.
 * @param {string} p - The vault-relative path of the file.
 * @param {boolean} [hideFlowExtension=true] - Whether to hide the '.flow' extension.
 * @returns {string} - The formatted filename.
 */
export function displayName(p, hideFlowExtension = true) {
  const file = p.split('/').pop();
  if (isCanvas(p)) {
    return baseName(p);
  }
  if (isTagDocument(p)) {
    return baseName(p);
  }
  return hideFlowExtension ? baseName(p) : file;
}

/**
 * Return a vault-relative parent directory, or empty string at the vault root.
 * @param {string} p - The vault-relative path of the file or directory.
 * @returns {string} - The parent directory path, or empty string if at the root.
 */
export function dirName(p) {
  const i = p.lastIndexOf('/');
  return i === -1 ? '' : p.slice(0, i);
}

/**
 * Join a vault directory and filename; this does not validate containment.
 * @param {string} dir - The vault-relative directory path.
 * @param {string} name - The filename to join with the directory.
 * @returns {string} - The combined vault-relative path.
 */
export function joinPath(dir, name) {
  return dir ? `${dir}/${name}` : name;
}

const WIKILINK_RE = /(!?)\[\[([^\]|#]+)(#[^\]|]*)?(\|[^\]]*)?\]\]/g;

/**
 * Extract Tagline wiki-link targets from text, without headings or aliases.
 * @param {string} content - The content of the document to scan for wiki-links.
 * @returns {string[]} - An array of extracted wiki-link targets.
 */
export function extractLinks(content) {
  const out = [];
  for (const m of String(content || '').matchAll(WIKILINK_RE)) {
    out.push(m[2].trim());
  }
  return out;
}

function normalizeVaultPath(path) {
  const parts = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') {
      continue;
    }
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join('/');
}

const DOC_EXTENSION_RE = /\.(flow|canvas|tagdoc)$/i;

/**
 * Precompute O(1) case-insensitive link lookup maps for document paths in original order.
 * Precedence matches resolveLink: exact path, exact extensionless path, then first
 * slash-delimited suffix or basename match in paths order.
 * @param {string[]} paths Candidate vault paths.
 * @returns {(target: string) => string|null} Resolver function returning the matched path or null.
 */
export function createLinkResolver(paths) {
  const exact = new Map();
  const extensionless = new Map();
  const suffixes = new Map();

  for (const p of paths) {
    if (!isDocument(p)) {
      continue;
    }
    const lowerPath = p.toLowerCase();
    if (!exact.has(lowerPath)) {
      exact.set(lowerPath, p);
    }
    const lowerWithoutExt = lowerPath.replace(DOC_EXTENSION_RE, '');
    if (!extensionless.has(lowerWithoutExt)) {
      extensionless.set(lowerWithoutExt, p);
    }
    const base = baseName(p).toLowerCase();
    if (base && !suffixes.has(base)) {
      suffixes.set(base, p);
    }
    for (
      let idx = lowerWithoutExt.indexOf('/');
      idx !== -1;
      idx = lowerWithoutExt.indexOf('/', idx + 1)
    ) {
      const suffix = lowerWithoutExt.slice(idx + 1);
      if (suffix && !suffixes.has(suffix)) {
        suffixes.set(suffix, p);
      }
    }
  }

  return function resolve(target) {
    const trimmed = String(target ?? '')
      .trim()
      .toLowerCase();
    if (!trimmed) {
      return null;
    }
    const exactMatch = exact.get(trimmed);
    if (exactMatch) {
      return exactMatch;
    }
    const normalized = trimmed.replace(DOC_EXTENSION_RE, '');
    if (!normalized) {
      return null;
    }
    return extensionless.get(normalized) ?? suffixes.get(normalized) ?? null;
  };
}

function asLinkResolver(pathsOrResolver) {
  return typeof pathsOrResolver === 'function'
    ? pathsOrResolver
    : createLinkResolver(pathsOrResolver);
}

function resolveDocumentTarget(target, sourcePath, pathsOrResolver) {
  const value = target.trim();
  if (!value || /^https?:\/\//i.test(value) || /^#/i.test(value) || /^mailto:/i.test(value)) {
    return null;
  }
  const hash = value.indexOf('#');
  const file = hash < 0 ? value : value.slice(0, hash);
  const normalized =
    file.startsWith('./') || file.startsWith('../')
      ? normalizeVaultPath(joinPath(dirName(sourcePath), file))
      : file;
  return typeof pathsOrResolver === 'function'
    ? pathsOrResolver(normalized)
    : resolveLink(normalized, pathsOrResolver);
}

export function backlinkSnippets(content, sourcePath, targetPath, paths) {
  const resolver = asLinkResolver(paths);
  if (isTagDocument(sourcePath)) {
    try {
      const document = JSON.parse(content);
      if (
        document?.type !== 'tagline-document' ||
        document.version !== 1 ||
        document.content?.type !== 'doc'
      ) {
        throw new Error('Unsupported Tagline document structure.');
      }
      const snippets = [];
      const visit = (node) => {
        if (!node || typeof node !== 'object' || snippets.length >= 3) {
          return;
        }
        if (['paragraph', 'heading', 'citation'].includes(node.type)) {
          let matches = false;
          const text = (part) => {
            if (part.type === 'text') {
              return part.text || '';
            }
            if (part.type === 'wikiLink') {
              const target = part.attrs?.target;
              if (typeof target === 'string') {
                matches ||= resolveDocumentTarget(target, sourcePath, resolver) === targetPath;
              }
              return part.attrs?.alias || target || '';
            }
            if (part.type === 'hardBreak') {
              return '\n';
            }
            return (part.content || []).map(text).join('');
          };
          const snippet = text(node).trim().slice(0, 160);
          if (matches) {
            snippets.push(snippet);
          }
          return;
        }
        (node.content || []).forEach(visit);
      };
      visit(document.content);
      return snippets;
    } catch (error) {
      console.warn(`Could not read backlinks in ${sourcePath}: ${error.message}`);
      return [];
    }
  }
  const lines = content.split('\n');
  const matched = new Set();
  const addLine = (index) => {
    let line = 0;
    for (let i = 0; i < index && i < content.length; i++) {
      if (content[i] === '\n') {
        line++;
      }
    }
    matched.add(line);
  };
  for (const m of content.matchAll(WIKILINK_RE)) {
    const resolved = resolveDocumentTarget(m[2], sourcePath, resolver);
    if (resolved === targetPath) {
      addLine(m.index ?? 0);
    }
  }
  return [...matched]
    .sort((a, b) => a - b)
    .slice(0, 3)
    .map((i) => (lines[i] || '').trim().slice(0, 160));
}

export function normalizeMetadataTags(value) {
  const values = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\s,]+/)
      : [];
  return [
    ...new Set(
      values
        .filter((tag) => typeof tag === 'string')
        .map((tag) => tag.trim().replace(/^#+/, '').toLowerCase())
        .filter((tag) => /^[a-z][\w/-]*$/.test(tag))
    ),
  ];
}

/**
 * Map a note name or path to a candidate vault path; exact paths take precedence.
 * @param {string} target Note name or vault-relative path.
 * @param {string[]} paths Candidate document paths.
 * @returns {string|null} Matched path, or null when unresolved.
 */
export function resolveLink(target, paths) {
  const documents = paths.filter(isDocument);
  const exact = documents.find((path) => path.toLowerCase() === target.trim().toLowerCase());
  if (exact) {
    return exact;
  }
  const t = target.trim().toLowerCase().replace(DOC_EXTENSION_RE, '');
  if (!t) {
    return null;
  }
  let best = null;
  for (const p of documents) {
    const lower = p.toLowerCase().replace(DOC_EXTENSION_RE, '');
    if (lower === t) {
      return p;
    }
    if (!best && (lower.endsWith('/' + t) || baseName(p).toLowerCase() === t)) {
      best = p;
    }
  }
  return best;
}

const tagdocCache = new Map();
const canvasCache = new Map();
const flowCache = new Map();
const plainCache = new Map();
const ALL_PARSE_CACHES = [tagdocCache, canvasCache, flowCache, plainCache];
const indexMeta = new WeakMap();

function pruneParseCaches(contents, documentCount) {
  const limit = Math.max(documentCount * 4, 64);
  let totalSize = 0;
  for (const cache of ALL_PARSE_CACHES) {
    totalSize += cache.size;
  }
  if (totalSize <= limit) {
    return;
  }
  const live = new Set(Object.values(contents));
  for (const cache of ALL_PARSE_CACHES) {
    for (const key of cache.keys()) {
      if (!live.has(key)) {
        cache.delete(key);
      }
    }
  }
}

function tagDocumentIndexData(source) {
  const document = JSON.parse(source);
  if (
    document?.type !== 'tagline-document' ||
    document.version !== 1 ||
    document.content?.type !== 'doc'
  ) {
    throw new Error('Unsupported Tagline document structure.');
  }
  const links = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    if (node.type === 'wikiLink' && typeof node.attrs?.target === 'string') {
      links.push(node.attrs.target);
    }
    node.content?.forEach(visit);
  };
  visit(document.content);
  return { links, tags: document.metadata?.tags };
}

function extractCanvasTargets(content) {
  let canvas;
  try {
    canvas = parseCanvas(content);
  } catch {
    return { targets: [], tags: [] };
  }
  const targets = [];
  for (const node of canvas.nodes || []) {
    if (node.type === 'file' && typeof node.file === 'string' && node.file.trim()) {
      targets.push(node.file.trim());
    } else if (node.type === 'link' && typeof node.url === 'string') {
      const target = node.url.trim();
      if (/^https?:\/\//i.test(target)) {
        continue;
      }
      const wiki = target.match(/^\[\[([^\]]+)\]\]$/);
      const raw = wiki ? wiki[1] : target;
      const [destination] = wiki ? raw.split('|') : [raw];
      const hash = destination.indexOf('#');
      const file = hash < 0 ? destination : destination.slice(0, hash);
      if (file.trim()) {
        targets.push(file.trim());
      }
    } else if (node.type === 'text' && typeof node.text === 'string') {
      targets.push(...extractLinks(node.text));
    } else if (node.type === 'group' && typeof node.label === 'string') {
      targets.push(...extractLinks(node.label));
    }
  }
  return { targets, tags: [] };
}

function extractDocumentIndexEntry(path, raw) {
  if (isCanvas(path)) {
    let hit = canvasCache.get(raw);
    if (!hit) {
      hit = extractCanvasTargets(raw);
      canvasCache.set(raw, hit);
    }
    return hit;
  }
  if (isTagDocument(path)) {
    let hit = tagdocCache.get(raw);
    if (!hit) {
      try {
        const parsed = tagDocumentIndexData(raw);
        hit = { targets: parsed.links, tags: normalizeMetadataTags(parsed.tags) };
        tagdocCache.set(raw, hit);
      } catch (error) {
        console.warn(`Could not index ${path}: ${error.message}`);
        return { targets: [], tags: [] };
      }
    }
    return hit;
  }
  if (isFlow(path)) {
    let hit = flowCache.get(raw);
    if (!hit) {
      // Flow cells hold wiki links just like note paragraphs; index the
      // cell text rather than the surrounding JSON so only real content is parsed.
      const content = flowDocument(raw).cells;
      hit = { targets: extractLinks(content), tags: [] };
      flowCache.set(raw, hit);
    }
    return hit;
  }
  let hit = plainCache.get(raw);
  if (!hit) {
    hit = { targets: extractLinks(raw), tags: [] };
    plainCache.set(raw, hit);
  }
  return hit;
}

function resolveDocumentEntries(path, raw, resolver) {
  const { targets, tags: docTags } = extractDocumentIndexEntry(path, raw);
  const resolvedLinks = [];
  const seenResolved = new Set();
  const unresolvedTargets = [];
  const seenUnresolved = new Set();

  for (const target of targets) {
    const resolved = resolveDocumentTarget(target, path, resolver);
    if (resolved) {
      if (!seenResolved.has(resolved)) {
        seenResolved.add(resolved);
        resolvedLinks.push(resolved);
      }
    } else if (!seenUnresolved.has(target)) {
      seenUnresolved.add(target);
      unresolvedTargets.push(target);
    }
  }

  return { resolvedLinks, docTags, unresolvedTargets };
}

function arraysEqual(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function insertInPathOrder(list, path, pathOrder) {
  const order = pathOrder.get(path);
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((pathOrder.get(list[mid]) ?? Infinity) < order) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  const next = list.slice();
  next.splice(low, 0, path);
  return next;
}

function removeFromList(list, path) {
  const idx = list.indexOf(path);
  if (idx === -1) {
    return list;
  }
  if (list.length === 1) {
    return null;
  }
  const next = list.slice();
  next.splice(idx, 1);
  return next;
}

function updateInvertedMap(previousMap, oldKeys, newKeys, changedPath, pathOrder) {
  const oldSet = new Set(oldKeys);
  const newSet = new Set(newKeys);
  let nextMap = null;

  for (const key of oldKeys) {
    if (newSet.has(key)) {
      continue;
    }
    const existing = (nextMap || previousMap)[key];
    if (!existing) {
      continue;
    }
    const updated = removeFromList(existing, changedPath);
    if (updated !== existing) {
      if (!nextMap) {
        nextMap = { ...previousMap };
      }
      if (updated === null) {
        delete nextMap[key];
      } else {
        nextMap[key] = updated;
      }
    }
  }

  for (const key of newKeys) {
    if (oldSet.has(key)) {
      continue;
    }
    if (!nextMap) {
      nextMap = { ...previousMap };
    }
    const existing = nextMap[key];
    nextMap[key] = existing ? insertInPathOrder(existing, changedPath, pathOrder) : [changedPath];
  }

  return nextMap || previousMap;
}

/**
 * Build paths, links, backlinks, tags and unresolved-link maps from supported documents.
 * @param {object} contents - An object mapping vault-relative paths to their content.
 * @returns {object} - An object containing the following properties:
 *   - paths: Array of all vault-relative paths.
 *   - links: Map of each path to an array of resolved link targets.
 *   - backlinks: Map of each path to a set of paths linking to it.
 *   - tags: Map of each path to a set of extracted tags.
 *   - unresolved: Map of each unresolved link target to a set of paths referencing it.
 */
export function buildIndex(contents) {
  const paths = Object.keys(contents).filter(isDocument);
  const resolver = createLinkResolver(paths);
  const pathOrder = new Map();
  const links = {};
  const backlinks = {};
  const tags = {};
  const unresolved = {};
  const tagsByPath = new Map();
  const unresolvedByPath = new Map();

  pruneParseCaches(contents, paths.length);

  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    pathOrder.set(p, i);
    const raw = contents[p] || '';
    const { resolvedLinks, docTags, unresolvedTargets } = resolveDocumentEntries(p, raw, resolver);
    links[p] = resolvedLinks;
    for (const resolved of resolvedLinks) {
      (backlinks[resolved] ||= []).push(p);
    }
    if (unresolvedTargets.length) {
      unresolvedByPath.set(p, unresolvedTargets);
      for (const target of unresolvedTargets) {
        (unresolved[target] ||= []).push(p);
      }
    }
    if (docTags.length) {
      tagsByPath.set(p, docTags);
      for (const tag of docTags) {
        (tags[tag] ||= []).push(p);
      }
    }
  }

  const index = { paths, links, backlinks, tags, unresolved };
  indexMeta.set(index, { resolver, pathOrder, tagsByPath, unresolvedByPath });
  return index;
}

/**
 * Incrementally update an existing vault index after a single document's content changed.
 * Falls back to full buildIndex(contents) when metadata is unavailable or the document path
 * is not an existing indexed document.
 * @param {object|null} previousIndex - Previously built vault index.
 * @param {object} contents - Updated vault contents map.
 * @param {string} changedPath - Vault-relative path of the single modified document.
 * @returns {object} - Updated vault index with plain objects and arrays matching buildIndex(contents).
 */
export function updateIndex(previousIndex, contents, changedPath) {
  const meta = previousIndex ? indexMeta.get(previousIndex) : null;
  if (
    !meta ||
    typeof changedPath !== 'string' ||
    !isDocument(changedPath) ||
    !Object.prototype.hasOwnProperty.call(contents, changedPath) ||
    !Object.prototype.hasOwnProperty.call(previousIndex.links, changedPath)
  ) {
    return buildIndex(contents);
  }

  pruneParseCaches(contents, previousIndex.paths.length);

  const raw = contents[changedPath] || '';
  const { resolvedLinks, docTags, unresolvedTargets } = resolveDocumentEntries(
    changedPath,
    raw,
    meta.resolver
  );

  const oldLinks = previousIndex.links[changedPath] || [];
  const oldTags = meta.tagsByPath.get(changedPath) || [];
  const oldUnresolved = meta.unresolvedByPath.get(changedPath) || [];

  const linksChanged = !arraysEqual(oldLinks, resolvedLinks);
  const nextLinks = linksChanged
    ? { ...previousIndex.links, [changedPath]: resolvedLinks }
    : previousIndex.links;
  const nextBacklinks = updateInvertedMap(
    previousIndex.backlinks,
    oldLinks,
    resolvedLinks,
    changedPath,
    meta.pathOrder
  );
  const nextTags = updateInvertedMap(
    previousIndex.tags,
    oldTags,
    docTags,
    changedPath,
    meta.pathOrder
  );
  const nextUnresolved = updateInvertedMap(
    previousIndex.unresolved,
    oldUnresolved,
    unresolvedTargets,
    changedPath,
    meta.pathOrder
  );

  if (
    nextLinks === previousIndex.links &&
    nextBacklinks === previousIndex.backlinks &&
    nextTags === previousIndex.tags &&
    nextUnresolved === previousIndex.unresolved
  ) {
    return previousIndex;
  }

  let nextTagsByPath = meta.tagsByPath;
  if (nextTags !== previousIndex.tags) {
    nextTagsByPath = new Map(meta.tagsByPath);
    if (docTags.length) {
      nextTagsByPath.set(changedPath, docTags);
    } else {
      nextTagsByPath.delete(changedPath);
    }
  }

  let nextUnresolvedByPath = meta.unresolvedByPath;
  if (nextUnresolved !== previousIndex.unresolved) {
    nextUnresolvedByPath = new Map(meta.unresolvedByPath);
    if (unresolvedTargets.length) {
      nextUnresolvedByPath.set(changedPath, unresolvedTargets);
    } else {
      nextUnresolvedByPath.delete(changedPath);
    }
  }

  const nextIndex = {
    paths: previousIndex.paths,
    links: nextLinks,
    backlinks: nextBacklinks,
    tags: nextTags,
    unresolved: nextUnresolved,
  };
  indexMeta.set(nextIndex, {
    resolver: meta.resolver,
    pathOrder: meta.pathOrder,
    tagsByPath: nextTagsByPath,
    unresolvedByPath: nextUnresolvedByPath,
  });
  return nextIndex;
}

/**
 * Rewrite wiki links resolving to oldPath after a rename, preserving headings and aliases.
 * @param {string} content - The content of the document containing wiki links.
 * @param {string} oldPath - The original path that the wiki links currently resolve to.
 * @param {string} newPath - The new path to which the wiki links should be updated.
 * @param {string[]|((target: string) => string|null)} allPaths - Valid document paths or a precomputed link resolver.
 * @param {boolean} [keepExtension=false] - Keep the new path's extension for unambiguous links.
 * @returns {string} - The content with updated wiki links.
 */
export function rewriteLinks(content, oldPath, newPath, allPaths, keepExtension = false) {
  const resolve = asLinkResolver(allPaths);
  const newName = keepExtension ? newPath : newPath.replace(DOC_EXTENSION_RE, '');
  return content.replace(WIKILINK_RE, (full, bang, target, heading = '', alias = '') => {
    const resolved = resolve(target);
    if (resolved !== oldPath) {
      return full;
    }
    return `${bang}[[${newName}${heading}${alias}]]`;
  });
}

export function rewriteTagDocumentLinks(
  content,
  oldPath,
  newPath,
  allPaths,
  keepExtension = false
) {
  let document;
  try {
    document = JSON.parse(content);
  } catch {
    return content;
  }
  if (
    document?.type !== 'tagline-document' ||
    document.version !== 1 ||
    document.content?.type !== 'doc'
  ) {
    return content;
  }
  const resolve = asLinkResolver(allPaths);
  const newTarget = keepExtension ? newPath : newPath.replace(DOC_EXTENSION_RE, '');
  let changed = false;
  const rewrite = (node) => {
    if (
      node?.type === 'wikiLink' &&
      typeof node.attrs?.target === 'string' &&
      resolve(node.attrs.target) === oldPath
    ) {
      node.attrs.target = newTarget;
      changed = true;
    }
    if (Array.isArray(node?.content)) {
      node.content.forEach(rewrite);
    }
  };
  rewrite(document.content);
  return changed ? `${JSON.stringify(document, null, 2)}\n` : content;
}

/** Rewrite links in valid flow cells without modifying unrelated JSON fields. */
export function rewriteFlowLinks(content, oldPath, newPath, allPaths) {
  let flow;
  try {
    flow = parseFlow(content);
  } catch {
    return content;
  }
  const resolve = asLinkResolver(allPaths);
  let changed = false;
  const sheets = flow.sheets.map((sheet) => ({
    ...sheet,
    rows: sheet.rows.map((row) =>
      row.map((cell) => {
        const next = rewriteLinks(cell, oldPath, newPath, resolve, true);
        changed ||= next !== cell;
        return next;
      })
    ),
  }));
  return changed ? JSON.stringify({ ...flow, sheets }, null, 2) : content;
}

/**
 * Flatten a vault tree into its document paths.
 * @param {object[]} tree - The hierarchical vault tree structure to flatten.
 * @param {string[]} [acc=[]] - An accumulator array for collecting document paths.
 * @returns {string[]} - An array of all document paths found in the tree.
 */
export function flattenTree(tree, acc = []) {
  for (const n of tree) {
    if (n.type === 'folder') {
      flattenTree(n.children, acc);
    } else {
      acc.push(n.path);
    }
  }
  return acc;
}

/**
 * Return Tagline's case-insensitive substring/subsequence match score.
 * @param {string} query - The query string to match against the text.
 * @param {string} text - The text in which to search for the query.
 * @returns {number} - The match score, with higher values indicating better matches. Returns -1 if no match is found.
 */
export function fuzzyScore(query, text) {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) {
    return 1;
  }
  const idx = t.indexOf(q);
  if (idx !== -1) {
    return 1000 - idx - t.length * 0.1;
  }
  let ti = 0;
  let score = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found === -1) {
      return -1;
    }
    score += found === ti ? 5 : 1;
    ti = found + 1;
  }
  return score;
}
