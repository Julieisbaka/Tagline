const fs = require('node:fs/promises');
const fssync = require('node:fs');
const path = require('node:path');
const ignore = require('ignore');

const NOTE_EXTS = ['.md', '.flow', '.canvas', '.json', '.tagdoc'];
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
  for (const directory of directories) {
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
        directory.nodes.push({ type: 'folder', path: rel, name: entry.name, children });
        directories.push({ dir: full, base: rel, nodes: children });
      } else if (extensions.includes(path.extname(entry.name).toLowerCase())) {
        const node = { type: 'file', path: rel, name: entry.name };
        directory.nodes.push(node);
        files.push({ full, node, nodes: directory.nodes });
      }
    }
    directory.nodes.sort((a, b) =>
      a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'folder' ? -1 : 1
    );
  }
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
        let handle;
        try {
          let stat;
          if (includeContents) {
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
            stat = await handle.stat();
            if (!stat.isFile()) {
              drop();
              continue;
            }
            const pathStat = await fs.lstat(full);
            if (
              !pathStat.isFile() ||
              pathStat.dev !== stat.dev ||
              pathStat.ino !== stat.ino ||
              !isWithin(realRoot, await fs.realpath(full))
            ) {
              drop();
              continue;
            }
          } else {
            // lstat does not follow links: reject symlinks and non-regular files
            // even if they were swapped in after directory enumeration.
            stat = await fs.lstat(full);
            if (!stat.isFile() || !isWithin(realRoot, await fs.realpath(full))) {
              drop();
              continue;
            }
          }
          node.mtime = stat.mtimeMs;
          if (!includeContents) {
            continue;
          }
          seen.add(node.path);
          if (stat.size > MAX_SNAPSHOT_FILE_BYTES) {
            cachedContents.delete(node.path);
            continue;
          }
          const cached = cachedContents.get(node.path);
          let text;
          if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
            // Cached content still occupies space in the snapshot, so it must
            // be budgeted just like a fresh read.
            if (totalBytes + stat.size > MAX_SNAPSHOT_TOTAL_BYTES) {
              continue;
            }
            totalBytes += stat.size;
            text = cached.text;
          } else {
            // Reserve the budget before awaiting the read. Checking before and
            // after the await lets every concurrent worker pass the check while
            // totalBytes is still unchanged, so they all read beyond the limit.
            if (totalBytes + stat.size > MAX_SNAPSHOT_TOTAL_BYTES) {
              continue;
            }
            totalBytes += stat.size;
            try {
              text = await fs.readFile(handle, 'utf8');
            } catch (error) {
              totalBytes -= stat.size;
              throw error;
            }
            cachedContents.set(node.path, { mtimeMs: stat.mtimeMs, size: stat.size, text });
          }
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
