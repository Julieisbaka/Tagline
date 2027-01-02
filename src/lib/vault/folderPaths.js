import { dirName } from './vault.js';

/**
 * Collect folder paths from a nested vault tree in traversal order.
 * @param {object[]} tree
 * @returns {string[]}
 */
export function folderPaths(tree) {
  return tree.flatMap((node) =>
    node.type === 'folder' ? [node.path, ...folderPaths(node.children)] : []
  );
}

/**
 * Return valid destination directories ('' for vault root, plus folder paths)
 * for moving a file or folder without no-op or self/descendant moves.
 * @param {object[]} tree
 * @param {{ path: string, type: string }} node
 * @returns {string[]}
 */
export function moveDestinations(tree, node) {
  if (!node?.path) {
    return [];
  }
  const currentParent = dirName(node.path);
  const isFolder = node.type === 'folder';
  const candidates = ['', ...folderPaths(tree)];
  return candidates.filter((dir) => {
    if (dir === currentParent) {
      return false;
    }
    if (isFolder && (dir === node.path || dir.startsWith(node.path + '/'))) {
      return false;
    }
    return true;
  });
}

/**
 * Normalize newly created folder segments while preserving existing paths.
 * @param {string} path
 * @param {boolean} isFolder
 * @param {string[]} [existing]
 * @returns {string}
 */
export function normalizeFolders(path, isFolder, existing = []) {
  const parts = path.split('/');
  let original = '';
  return parts
    .map((part, i) => {
      original = original ? `${original}/${part}` : part;
      return (isFolder || i < parts.length - 1) && !existing.includes(original)
        ? part.replace(/ /g, '_')
        : part;
    })
    .join('/');
}
