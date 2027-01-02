import { parseCanvas, serializeCanvas } from '../canvas/canvas.js';
import {
  createLinkResolver,
  isCanvas,
  isFlow,
  isTagDocument,
  rewriteFlowLinksBatch,
  rewriteTagDocumentLinksBatch,
} from './vault.js';

/**
 * Compute moved paths and single-pass relinked file writes for a rename operation.
 * @param {object} options
 * @param {string} options.from - Original vault-relative path.
 * @param {string} options.to - New vault-relative path.
 * @param {Record<string, string>} options.contents - Pre-rename map of vault paths to file contents.
 * @param {boolean} options.autoRelink - Whether to rewrite references to moved files.
 * @returns {{ moved: string[], writes: Array<{ path: string, content: string }> }}
 */
export function collectRenameWrites({ from, to, contents, autoRelink }) {
  const paths = Object.keys(contents);
  const moved = paths.filter((p) => p === from || p.startsWith(from + '/'));
  const writes = [];
  if (!autoRelink || moved.length === 0) {
    return { moved, writes };
  }
  const movedSet = new Set(moved);
  const resolveTarget = createLinkResolver(paths);
  const replacements = new Map();
  for (const oldPath of moved) {
    if (isFlow(oldPath) || isTagDocument(oldPath)) {
      replacements.set(oldPath, {
        newPath: to + oldPath.slice(from.length),
        keepExtension: isFlow(oldPath),
      });
    }
  }
  if (replacements.size > 0) {
    for (const p of paths) {
      if (!isFlow(p) && !isTagDocument(p)) {
        continue;
      }
      const original = contents[p];
      const updated = isFlow(p)
        ? rewriteFlowLinksBatch(original, replacements, resolveTarget)
        : rewriteTagDocumentLinksBatch(original, replacements, resolveTarget);
      if (updated !== original) {
        const destination = movedSet.has(p) ? to + p.slice(from.length) : p;
        writes.push({ path: destination, content: updated });
      }
    }
  }
  for (const p of paths) {
    if (!isCanvas(p)) {
      continue;
    }
    let canvas;
    try {
      canvas = parseCanvas(contents[p]);
    } catch {
      // Leave an unparseable canvas untouched rather than failing the rename.
      continue;
    }
    let changed = false;
    const nodes = canvas.nodes.map((node) => {
      if (node.type !== 'file') {
        return node;
      }
      const linked = resolveTarget(node.file);
      if (!linked || !movedSet.has(linked)) {
        return node;
      }
      changed = true;
      return { ...node, file: to + linked.slice(from.length) };
    });
    if (changed) {
      const destination = movedSet.has(p) ? to + p.slice(from.length) : p;
      writes.push({
        path: destination,
        content: serializeCanvas({ ...canvas, nodes }),
      });
    }
  }
  return { moved, writes };
}

/**
 * Patch in-memory vault contents incrementally after a rename and batched relink write.
 * @param {object} options
 * @param {Record<string, string>} options.currentContents
 * @param {string} options.from
 * @param {string} options.to
 * @param {string[]} options.moved
 * @param {Array<{ path: string, content: string }>} options.writes
 * @param {Set<string>} options.writtenPaths
 * @param {Map<string, string>} options.adoptedContents
 * @param {Map<string, { text: string }>} [options.inflightWrites]
 * @param {Record<string, string>} [options.pendingWrites]
 * @returns {Record<string, string>}
 */
export function applyIncrementalRenameContents({
  currentContents,
  from,
  to,
  moved,
  writes,
  writtenPaths,
  adoptedContents,
  inflightWrites,
  pendingWrites,
}) {
  const next = { ...currentContents };
  const movedEntries = [];
  for (const oldPath of moved) {
    if (Object.prototype.hasOwnProperty.call(next, oldPath)) {
      movedEntries.push([oldPath, to + oldPath.slice(from.length), next[oldPath]]);
      delete next[oldPath];
    }
  }
  for (const [, newPath, value] of movedEntries) {
    next[newPath] = value;
  }
  for (const { path: targetPath, content } of writes) {
    if (writtenPaths.has(targetPath)) {
      next[targetPath] = content;
    }
  }
  for (const [targetPath, diskContent] of adoptedContents) {
    next[targetPath] = diskContent;
  }
  if (inflightWrites) {
    for (const [path, entry] of inflightWrites) {
      next[path] = entry.text;
    }
  }
  if (pendingWrites) {
    for (const [path, value] of Object.entries(pendingWrites)) {
      next[path] = value;
    }
  }
  return next;
}
