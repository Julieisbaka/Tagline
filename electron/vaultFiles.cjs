const fs = require('node:fs/promises');
const fssync = require('node:fs');
const path = require('node:path');
const ignore = require('ignore');

const NOTE_EXTS = ['.flow', '.canvas', '.json', '.tagdoc'];
const MAX_SNAPSHOT_FILE_BYTES = 5 * 1024 * 1024;
const MAX_SNAPSHOT_TOTAL_BYTES = 128 * 1024 * 1024;
const contentsCache = new Map();

function isWithin(root, target) {
  const rel = path.relative(root, target);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function loadIgnoreRules(dir) {
  try {
    return ignore().add(fssync.readFileSync(path.join(dir, '.taglineignore'), 'utf8'));
  } catch {
    return null;
  }
}
const FILE_CONCURRENCY = 16;

async function loadVault(dir, base, includeContents, extensions = NOTE_EXTS) {
  const tree = [];
  const root = path.resolve(dir);
  // Resolve the vault root once so every entry can be checked against the real
  // path rather than a path that may itself be a symlink.
  const realRoot = await fs.realpath(root);
  let cachedContents;
  if (includeContents) {
    for (const cachedRoot of contentsCache.keys()) {
      if (cachedRoot !== root) {
        contentsCache.delete(cachedRoot);
      }
    }
    cachedContents = contentsCache.get(root);
    if (!cachedContents) {
      cachedContents = new Map();
      contentsCache.set(root, cachedContents);
    }
  }
  const directories = [{ dir, base, nodes: tree }];
  const files = [];
  const seen = includeContents ? new Set() : null;
  const ignorer = loadIgnoreRules(dir);
  const processDirectory = async (directory) => {
    const realDir = await fs.realpath(directory.dir);
    if (!isWithin(realRoot, realDir)) {
      if (directory.parentNodes && directory.folderNode) {
        const at = directory.parentNodes.indexOf(directory.folderNode);
        if (at !== -1) {
          directory.parentNodes.splice(at, 1);
        }
      }
      return;
    }
    const entries = await fs.readdir(directory.dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) {
        continue;
      }
      const rel = directory.base ? `${directory.base}/${entry.name}` : entry.name;
      if (ignorer && ignorer.ignores(rel)) {
        continue;
      }
      const full = path.join(directory.dir, entry.name);
      // Symlinks (including junctions) may point outside the vault; never
      // enumerate or read them as snapshot entries.
      if (entry.isSymbolicLink()) {
        continue;
      }
      if (entry.isDirectory()) {
        const children = [];
        const folderNode = { type: 'folder', path: rel, name: entry.name, children };
        directory.nodes.push(folderNode);
        directories.push({
          dir: full,
          base: rel,
          nodes: children,
          parentNodes: directory.nodes,
          folderNode,
        });
      } else if (extensions.includes(path.extname(entry.name).toLowerCase())) {
        const node = { type: 'file', path: rel, name: entry.name };
        directory.nodes.push(node);
        files.push({ full, node, nodes: directory.nodes });
      }
    }
    directory.nodes.sort((a, b) =>
      a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'folder' ? -1 : 1
    );
  };
  let dirIndex = 0;
  let activeDirs = 0;
  let firstDirError = null;
  await new Promise((resolve, reject) => {
    const pump = () => {
      if (firstDirError) {
        if (activeDirs === 0) {
          reject(firstDirError);
        }
        return;
      }
      if (dirIndex >= directories.length && activeDirs === 0) {
        resolve();
        return;
      }
      while (!firstDirError && activeDirs < FILE_CONCURRENCY && dirIndex < directories.length) {
        const directory = directories[dirIndex++];
        activeDirs++;
        processDirectory(directory).then(
          () => {
            activeDirs--;
            pump();
          },
          (error) => {
            if (!firstDirError) {
              firstDirError = error;
            }
            activeDirs--;
            pump();
          }
        );
      }
    };
    pump();
  });
  const texts = new Map();
  let next = 0;
  let totalBytes = 0;
  const workers = await Promise.allSettled(
    Array.from({ length: Math.min(FILE_CONCURRENCY, files.length) }, async () => {
      while (next < files.length) {
        const { full, node, nodes } = files[next++];
        const drop = () => {
          const at = nodes.indexOf(node);
          if (at !== -1) {
            nodes.splice(at, 1);
          }
        };
        // lstat does not follow links: reject symlinks and non-regular files
        // even if they were swapped in after directory enumeration.
        const lstat = await fs.lstat(full);
        if (!lstat.isFile()) {
          drop();
          continue;
        }
        node.mtime = lstat.mtimeMs;
        if (!includeContents) {
          continue;
        }
        if (lstat.size > MAX_SNAPSHOT_FILE_BYTES) {
          seen.add(node.path);
          cachedContents.delete(node.path);
          continue;
        }
        const cached = cachedContents.get(node.path);
        if (
          cached &&
          cached.mtimeMs === lstat.mtimeMs &&
          cached.size === lstat.size &&
          cached.dev === lstat.dev &&
          cached.ino === lstat.ino
        ) {
          seen.add(node.path);
          // Cached content still occupies space in the snapshot, so it must
          // be budgeted just like a fresh read.
          if (totalBytes + lstat.size > MAX_SNAPSHOT_TOTAL_BYTES) {
            continue;
          }
          totalBytes += lstat.size;
          texts.set(node.path, cached.text);
          continue;
        }
        let handle;
        try {
          try {
            handle = await fs.open(
              full,
              fssync.constants.O_RDONLY |
                (fssync.constants.O_NOFOLLOW || 0) |
                (fssync.constants.O_NONBLOCK || 0)
            );
          } catch (error) {
            if (error.code === 'ELOOP' || error.code === 'EMLINK') {
              drop();
              continue;
            }
            throw error;
          }
          const handleStat = await handle.stat();
          if (
            !handleStat.isFile() ||
            handleStat.dev !== lstat.dev ||
            handleStat.ino !== lstat.ino ||
            !isWithin(realRoot, await fs.realpath(full))
          ) {
            drop();
            continue;
          }
          node.mtime = handleStat.mtimeMs;
          seen.add(node.path);
          if (handleStat.size > MAX_SNAPSHOT_FILE_BYTES) {
            cachedContents.delete(node.path);
            continue;
          }
          // Reserve the budget before awaiting the read. Checking before and
          // after the await lets every concurrent worker pass the check while
          // totalBytes is still unchanged, so they all read beyond the limit.
          if (totalBytes + handleStat.size > MAX_SNAPSHOT_TOTAL_BYTES) {
            continue;
          }
          totalBytes += handleStat.size;
          let text;
          try {
            text = await fs.readFile(handle, 'utf8');
          } catch (error) {
            totalBytes -= handleStat.size;
            throw error;
          }
          cachedContents.set(node.path, {
            mtimeMs: handleStat.mtimeMs,
            size: handleStat.size,
            dev: handleStat.dev,
            ino: handleStat.ino,
            text,
          });
          texts.set(node.path, text);
        } finally {
          await handle?.close();
        }
      }
    })
  );
  const failed = workers.find((worker) => worker.status === 'rejected');
  if (failed) {
    throw failed.reason;
  }
  const contents = {};
  const collect = (nodes) => {
    for (const node of nodes) {
      if (node.type === 'folder') {
        collect(node.children);
      } else if (texts.has(node.path)) {
        contents[node.path] = texts.get(node.path);
      }
    }
  };
  if (includeContents) {
    collect(tree);
    for (const rel of cachedContents.keys()) {
      if (!seen.has(rel)) {
        cachedContents.delete(rel);
      }
    }
    let cachedBytes = 0;
    for (const entry of cachedContents.values()) {
      cachedBytes += entry.size || 0;
    }
    if (cachedBytes > MAX_SNAPSHOT_TOTAL_BYTES) {
      for (const [rel, entry] of cachedContents) {
        if (cachedBytes <= MAX_SNAPSHOT_TOTAL_BYTES) {
          break;
        }
        if (!texts.has(rel)) {
          cachedContents.delete(rel);
          cachedBytes -= entry.size || 0;
        }
      }
      if (cachedBytes > MAX_SNAPSHOT_TOTAL_BYTES) {
        for (const [rel, entry] of cachedContents) {
          if (cachedBytes <= MAX_SNAPSHOT_TOTAL_BYTES) {
            break;
          }
          cachedContents.delete(rel);
          cachedBytes -= entry.size || 0;
        }
      }
    }
  }
  return { tree, contents };
}

async function listVault(dir, base = '') {
  return (await loadVault(dir, base, false)).tree;
}
async function readVaultSnapshot(dir, { extensions = NOTE_EXTS } = {}) {
  return loadVault(dir, '', true, extensions);
}

module.exports = { NOTE_EXTS, listVault, readVaultSnapshot };
