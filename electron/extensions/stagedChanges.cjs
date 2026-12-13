const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { stageVault, assertVaultAvailable } = require('../vaultMigrations.cjs');
const { safeRelativePath } = require('./paths.cjs');

const MAX_FILE = 5 * 1024 * 1024;
const MAX_TOTAL = 128 * 1024 * 1024;
const MAX_FILES = 10000;
const MAX_AGE = 10 * 60 * 1000;

function permittedPath(id, value) {
  const relative = safeRelativePath(value);
  const parts = relative.split('/');
  if (
    parts.some(
      (part) =>
        /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
    )
  ) {
    throw new Error('Staged paths must be portable filenames.');
  }
  if (relative === '.tagline/pins.json' || relative.startsWith(`.tagline/extensions/${id}/`)) {
    return relative;
  }
  if (parts.some((part) => part.startsWith('.'))) {
    throw new Error(`Staged changes cannot access app-managed or hidden paths: ${relative}`);
  }
  return relative;
}

async function snapshot(root, id) {
  const realRoot = await fs.realpath(root);
  const contained = async (full) => {
    const relative = path.relative(realRoot, await fs.realpath(full));
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error('Staged snapshot path escapes the vault.');
    }
  };
  const files = [];
  const directories = [];
  const hashes = [];
  let bytes = 0;
  let count = 0;
  async function visit(directory, prefix = '') {
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error('Staged changes require regular directories.');
    }
    await contained(directory);
    hashes.push(`${prefix}/`);
    if (prefix && !prefix.split('/').some((part) => part.startsWith('.'))) {
      directories.push(prefix);
    }
    const entries = (await fs.readdir(directory)).sort();
    for (const name of entries) {
      const relative = prefix ? `${prefix}/${name}` : name;
      const full = path.join(directory, name);
      const stat = await fs.lstat(full);
      if (stat.isSymbolicLink()) {
        throw new Error(`Staged changes do not follow symbolic links: ${relative}`);
      }
      if (stat.isDirectory()) {
        await visit(full, relative);
        continue;
      }
      if (!stat.isFile() || ++count > MAX_FILES || stat.size > MAX_FILE) {
        throw new Error(
          `Staged snapshot requires at most ${MAX_FILES} regular files of ${MAX_FILE} bytes each.`
        );
      }
      let data;
      const handle = await fs.open(
        full,
        constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)
      );
      try {
        const opened = await handle.stat();
        const current = await fs.lstat(full);
        if (
          !opened.isFile() ||
          !current.isFile() ||
          opened.dev !== current.dev ||
          opened.ino !== current.ino ||
          opened.size > MAX_FILE
        ) {
          throw new Error(`Staged snapshot file changed: ${relative}`);
        }
        await contained(full);
        const buffer = Buffer.alloc(opened.size + 1);
        let length = 0;
        while (length < buffer.length) {
          const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null);
          if (!bytesRead) {
            break;
          }
          length += bytesRead;
        }
        const after = await handle.stat();
        if (
          length !== opened.size ||
          opened.mtimeMs !== after.mtimeMs ||
          opened.ctimeMs !== after.ctimeMs ||
          opened.size !== after.size
        ) {
          throw new Error(`Staged snapshot file changed while reading: ${relative}`);
        }
        data = buffer.subarray(0, length);
      } finally {
        await handle.close();
      }
      bytes += data.length;
      if (data.length > MAX_FILE || bytes > MAX_TOTAL) {
        throw new Error(`Staged snapshot exceeds its ${MAX_TOTAL}-byte limit.`);
      }
      hashes.push(`${relative}:${createHash('sha256').update(data).digest('hex')}`);
      const visible = !relative.split('/').some((part) => part.startsWith('.'));
      if (
        visible ||
        relative === '.tagline/pins.json' ||
        relative.startsWith(`.tagline/extensions/${id}/`)
      ) {
        files.push({ path: relative, base64: data.toString('base64') });
      }
    }
  }
  await visit(root);
  return {
    files,
    directories,
    fingerprint: createHash('sha256').update(JSON.stringify(hashes)).digest('hex'),
  };
}

function changesFor(id, changes) {
  if (!Array.isArray(changes) || !changes.length || changes.length > MAX_FILES) {
    throw new Error(`Supply 1–${MAX_FILES} staged changes.`);
  }
  let total = 0;
  const seen = new Set();
  return changes.map((change) => {
    if (!change || typeof change !== 'object') {
      throw new Error('Invalid staged change.');
    }
    const relative = permittedPath(id, change.path);
    const key = relative.toLowerCase();
    if (seen.has(key)) {
      throw new Error(`Duplicate staged path: ${relative}`);
    }
    seen.add(key);
    if (change.base64 === null) {
      return { path: relative, data: null };
    }
    if (typeof change.base64 !== 'string' || change.base64.length > Math.ceil(MAX_FILE / 3) * 4) {
      throw new Error('Staged content must be bounded base64 text or null for deletion.');
    }
    const data = Buffer.from(change.base64, 'base64');
    total += data.length;
    if (data.toString('base64') !== change.base64 || data.length > MAX_FILE || total > MAX_TOTAL) {
      throw new Error('Invalid base64 or staged changes exceed the byte limits.');
    }
    return { path: relative, data };
  });
}

function createStagedChanges({ getVaultRoot, authorize, confirm, committed }) {
  const sessions = new Map();
  const prune = () => {
    for (const [id, session] of sessions) {
      if (Date.now() - session.created > MAX_AGE) {
        sessions.delete(id);
      }
    }
  };
  return {
    async snapshot(id) {
      await authorize(id);
      const root = getVaultRoot();
      if (!root) {
        throw new Error('No vault is open.');
      }
      assertVaultAvailable(root);
      prune();
      const result = await snapshot(root, id);
      if (root !== getVaultRoot()) {
        throw new Error('The active vault changed.');
      }
      const token = randomUUID();
      sessions.set(id, { root, token, fingerprint: result.fingerprint, created: Date.now() });
      return { token, files: result.files, directories: result.directories };
    },
    async apply(id, request) {
      const extension = await authorize(id);
      prune();
      const session = sessions.get(id);
      if (!session || session.token !== request?.token || session.root !== getVaultRoot()) {
        throw new Error(
          'Staged snapshot expired or the active vault changed. Take a new snapshot.'
        );
      }
      const changes = changesFor(id, request.changes);
      if (
        typeof request.title !== 'string' ||
        !request.title.trim() ||
        request.title.length > 200 ||
        typeof request.description !== 'string' ||
        request.description.length > 2000
      ) {
        throw new Error('Supply a staged operation title and description.');
      }
      const { response } = await confirm({
        type: 'question',
        title: 'Staged vault changes',
        message: `${extension.name}: ${request.title}`,
        detail: `${request.description}\n\n${changes.length} file changes will run on a separate copy. The original vault is retained as a sibling backup. Close other editors and pause cloud sync before continuing.`,
        buttons: ['Back up and apply', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      if (response !== 0) {
        return { canceled: true };
      }
      await authorize(id);
      sessions.delete(id);
      const unchanged = async () => {
        if (
          getVaultRoot() !== session.root ||
          (await snapshot(session.root, id)).fingerprint !== session.fingerprint
        ) {
          throw new Error(
            'The vault changed since the staged snapshot. Take a new snapshot and retry.'
          );
        }
      };
      await unchanged();
      const result = await stageVault(
        session.root,
        async (stage) => {
          const stagedSnapshot = await snapshot(stage, id);
          if (stagedSnapshot.fingerprint !== session.fingerprint) {
            throw new Error('The vault changed while it was being staged.');
          }
          const occupied = new Map(
            [...stagedSnapshot.files.map((file) => file.path), ...stagedSnapshot.directories].map(
              (file) => [file.toLowerCase(), file]
            )
          );
          for (const change of changes) {
            const parts = change.path.split('/');
            while (parts.length) {
              const file = parts.join('/');
              if (occupied.has(file.toLowerCase()) && occupied.get(file.toLowerCase()) !== file) {
                throw new Error(`Staged path has a case-insensitive collision: ${file}`);
              }
              parts.pop();
            }
          }
          for (const change of changes) {
            const full = path.join(stage, change.path);
            if (change.data === null) {
              const stat = await fs.lstat(full);
              if (!stat.isFile()) {
                throw new Error(`Only regular files can be removed: ${change.path}`);
              }
              await fs.unlink(full);
            } else {
              await fs.mkdir(path.dirname(full), { recursive: true });
              await fs.writeFile(full, change.data);
            }
          }
          for (const change of changes) {
            if (change.data !== null) {
              const actual = await fs.readFile(path.join(stage, change.path));
              if (!actual.equals(change.data)) {
                throw new Error(`Staged output changed before validation: ${change.path}`);
              }
              if (!/\.(tagdoc|flow|canvas)$/i.test(change.path)) {
                continue;
              }
              const text = new TextDecoder('utf-8', { fatal: true }).decode(actual);
              if (/\.tagdoc$/i.test(change.path)) {
                const { parseTagDocument } = await import('../../src/lib/editor/tagDocument.js');
                parseTagDocument(text);
              } else if (/\.flow$/i.test(change.path)) {
                (await import('../flow.mjs')).parseFlow(text);
              } else {
                (await import('../canvas.mjs')).parseCanvas(text);
              }
            }
          }
        },
        async () => {
          await authorize(id);
          await unchanged();
        }
      );
      try {
        await confirm({
          type: 'info',
          title: 'Staged vault changes complete',
          message: request.title,
          detail: `${request.description}\n\nOriginal backup: ${result.backup}\nKeep this backup until you have checked your documents.`,
          buttons: ['Open vault'],
        });
      } catch (error) {
        throw new Error(
          `Changes were committed. The completion dialog failed; original backup: ${result.backup}. ${error.message}`,
          { cause: error }
        );
      } finally {
        committed?.();
      }
      return { canceled: false, backup: result.backup };
    },
  };
}

module.exports = { createStagedChanges };
