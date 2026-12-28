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

function resolveDocumentTarget(target, sourcePath, paths) {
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
  return resolveLink(normalized, paths);
}

export function backlinkSnippets(content, sourcePath, targetPath, paths) {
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
                matches ||= resolveDocumentTarget(target, sourcePath, paths) === targetPath;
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
    const resolved = resolveDocumentTarget(m[2], sourcePath, paths);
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
 * Pre-index candidate vault document paths for O(1) link resolution matching resolveLink precedence.
 * @param {string[]} paths Candidate document paths.
 * @returns {(target: string) => string|null} Resolver function mapping target to matched path or null.
 */
export function createLinkResolver(paths) {
  const exactMap = new Map();
  const strippedMap = new Map();
  const suffixMap = new Map();
  for (const p of paths) {
    if (!isDocument(p)) {
      continue;
    }
    const lowerFull = p.toLowerCase();
    if (!exactMap.has(lowerFull)) {
      exactMap.set(lowerFull, p);
    }
    const lower = lowerFull.replace(/\.(flow|canvas|tagdoc)$/i, '');
    if (!strippedMap.has(lower)) {
      strippedMap.set(lower, p);
    }
    let slash = lower.indexOf('/');
    while (slash !== -1) {
      const suffix = lower.slice(slash + 1);
      if (suffix && !suffixMap.has(suffix)) {
        suffixMap.set(suffix, p);
      }
      slash = lower.indexOf('/', slash + 1);
    }
    const base = baseName(p).toLowerCase();
    if (base && !suffixMap.has(base)) {
      suffixMap.set(base, p);
    }
  }
  return (target) => {
    const trimmedLower = String(target || '')
      .trim()
      .toLowerCase();
    const exact = exactMap.get(trimmedLower);
    if (exact) {
      return exact;
    }
    const t = trimmedLower.replace(/\.(flow|canvas|tagdoc)$/i, '');
    if (!t) {
      return null;
    }
    return strippedMap.get(t) ?? suffixMap.get(t) ?? null;
  };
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
  const t = target
    .trim()
    .toLowerCase()
    .replace(/\.(flow|canvas|tagdoc)$/i, '');
  if (!t) {
    return null;
  }
  let best = null;
  for (const p of documents) {
    const lower = p.toLowerCase().replace(/\.(flow|canvas|tagdoc)$/i, '');
    if (lower === t) {
      return p;
    }
    if (!best && (lower.endsWith('/' + t) || baseName(p).toLowerCase() === t)) {
      best = p;
    }
  }
  return best;
}

const fileCache = new Map();

function parsedFile(content) {
  let hit = fileCache.get(content);
  if (hit) {
    return hit;
  }
  const targets = extractLinks(content);
  const tags = [];
  hit = { targets, tags };
  fileCache.set(content, hit);
  return hit;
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
  const links = {};
  const backlinks = {};
  const tags = {};
  const unresolved = {};
  if (fileCache.size > paths.length * 4) {
    const live = new Set(Object.values(contents));
    for (const key of fileCache.keys()) {
      if (!live.has(key)) {
        fileCache.delete(key);
      }
    }
  }
  for (const p of paths) {
    if (!isDocument(p)) {
      continue;
    }
    const raw = contents[p] || '';
    let targets = [];
    let docTags = [];
    if (isCanvas(p)) {
      const parsed = extractCanvasTargets(raw);
      targets = parsed.targets;
      docTags = parsed.tags;
    } else if (isTagDocument(p)) {
      try {
        const parsed = tagDocumentIndexData(raw);
        targets = parsed.links;
        docTags = normalizeMetadataTags(parsed.tags);
      } catch (error) {
        console.warn(`Could not index ${p}: ${error.message}`);
      }
    } else {
      // Flow cells hold wiki links just like note paragraphs; index the
      // cell text rather than the surrounding JSON so only real content is parsed.
      const content = isFlow(p) ? flowDocument(raw).cells : raw;
      const parsed = parsedFile(content);
      targets = parsed.targets;
      docTags = parsed.tags;
    }
    links[p] = [];
    for (const target of targets) {
      const resolved = resolveDocumentTarget(target, p, paths);
      if (resolved) {
        if (!links[p].includes(resolved)) {
          links[p].push(resolved);
        }
        (backlinks[resolved] ||= new Set()).add(p);
      } else {
        (unresolved[target] ||= new Set()).add(p);
      }
    }
    for (const tag of docTags) {
      (tags[tag] ||= []).push(p);
    }
  }
  /**
   * Convert object values from sets to plain arrays for indexed results.
   * @param {object} o - The object whose values are sets to be converted.
   * @returns {object} - A new object with the same keys, but with array values instead of sets.
   */
  const toArrays = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [...v]]));
  return { paths, links, backlinks: toArrays(backlinks), tags, unresolved: toArrays(unresolved) };
}

/**
 * Rewrite wiki links resolving to any moved path in a single pass, preserving headings and aliases.
 * @param {string} content - The content of the document containing wiki links.
 * @param {Map<string, { newPath: string, keepExtension?: boolean }>} replacements - Map of old paths to new path descriptors.
 * @param {((target: string) => string|null)|string[]} resolve - Pre-indexed link resolver or list of document paths.
 * @param {boolean} [forceKeepExtension=false] - Force keeping extensions on all rewritten targets (e.g. for flow cells).
 * @returns {string} - The content with updated wiki links.
 */
export function rewriteLinksBatch(content, replacements, resolve, forceKeepExtension = false) {
  if (!replacements || replacements.size === 0) {
    return content;
  }
  const resolveTarget = typeof resolve === 'function' ? resolve : createLinkResolver(resolve);
  return content.replace(WIKILINK_RE, (full, bang, target, heading = '', alias = '') => {
    const resolved = resolveTarget(target);
    const replacement = resolved ? replacements.get(resolved) : null;
    if (!replacement) {
      return full;
    }
    const keepExtension = forceKeepExtension || Boolean(replacement.keepExtension);
    const newName = keepExtension
      ? replacement.newPath
      : replacement.newPath.replace(/\.(flow|canvas|tagdoc)$/i, '');
    return `${bang}[[${newName}${heading}${alias}]]`;
  });
}

/**
 * Rewrite structured wikiLink nodes in a Tagline document in a single parse/serialize pass.
 * @param {string} content - Serialized .tagdoc JSON.
 * @param {Map<string, { newPath: string, keepExtension?: boolean }>} replacements - Map of old paths to new path descriptors.
 * @param {((target: string) => string|null)|string[]} resolve - Pre-indexed link resolver or list of document paths.
 * @returns {string} - Updated serialized .tagdoc JSON, or original content if unchanged/invalid.
 */
export function rewriteTagDocumentLinksBatch(content, replacements, resolve) {
  if (!replacements || replacements.size === 0) {
    return content;
  }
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
  const resolveTarget = typeof resolve === 'function' ? resolve : createLinkResolver(resolve);
  let changed = false;
  const rewrite = (node) => {
    if (node?.type === 'wikiLink' && typeof node.attrs?.target === 'string') {
      const resolved = resolveTarget(node.attrs.target);
      const replacement = resolved ? replacements.get(resolved) : null;
      if (replacement) {
        node.attrs.target = replacement.keepExtension
          ? replacement.newPath
          : replacement.newPath.replace(/\.(flow|canvas|tagdoc)$/i, '');
        changed = true;
      }
    }
    if (Array.isArray(node?.content)) {
      node.content.forEach(rewrite);
    }
  };
  rewrite(document.content);
  return changed ? `${JSON.stringify(document, null, 2)}\n` : content;
}

/**
 * Rewrite wiki links in valid flow cells in a single parse/serialize pass without modifying unrelated JSON fields.
 * @param {string} content - Serialized .flow JSON.
 * @param {Map<string, { newPath: string, keepExtension?: boolean }>} replacements - Map of old paths to new path descriptors.
 * @param {((target: string) => string|null)|string[]} resolve - Pre-indexed link resolver or list of document paths.
 * @returns {string} - Updated serialized .flow JSON, or original content if unchanged/invalid.
 */
export function rewriteFlowLinksBatch(content, replacements, resolve) {
  if (!replacements || replacements.size === 0) {
    return content;
  }
  let flow;
  try {
    flow = parseFlow(content);
  } catch {
    return content;
  }
  const resolveTarget = typeof resolve === 'function' ? resolve : createLinkResolver(resolve);
  let changed = false;
  const sheets = flow.sheets.map((sheet) => ({
    ...sheet,
    rows: sheet.rows.map((row) =>
      row.map((cell) => {
        const next = rewriteLinksBatch(cell, replacements, resolveTarget, true);
        changed ||= next !== cell;
        return next;
      })
    ),
  }));
  return changed ? JSON.stringify({ ...flow, sheets }, null, 2) : content;
}

/**
 * Rewrite wiki links resolving to oldPath after a rename, preserving headings and aliases.
 * @param {string} content - The content of the document containing wiki links.
 * @param {string} oldPath - The original path that the wiki links currently resolve to.
 * @param {string} newPath - The new path to which the wiki links should be updated.
 * @param {string[]} allPaths - The list of all valid document paths for link resolution.
 * @param {boolean} [keepExtension=false] - Keep the new path's extension for unambiguous links.
 * @returns {string} - The content with updated wiki links.
 */
export function rewriteLinks(content, oldPath, newPath, allPaths, keepExtension = false) {
  const newName = keepExtension ? newPath : newPath.replace(/\.(flow|canvas|tagdoc)$/i, '');
  return content.replace(WIKILINK_RE, (full, bang, target, heading = '', alias = '') => {
    const resolved = resolveLink(target, allPaths);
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
  const newTarget = keepExtension ? newPath : newPath.replace(/\.(flow|canvas|tagdoc)$/i, '');
  let changed = false;
  const rewrite = (node) => {
    if (
      node?.type === 'wikiLink' &&
      typeof node.attrs?.target === 'string' &&
      resolveLink(node.attrs.target, allPaths) === oldPath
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
  let changed = false;
  const sheets = flow.sheets.map((sheet) => ({
    ...sheet,
    rows: sheet.rows.map((row) =>
      row.map((cell) => {
        const next = rewriteLinks(cell, oldPath, newPath, allPaths, true);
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
