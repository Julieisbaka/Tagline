const { prepareVault, assertVaultAvailable } = require('../vaultMigrations.cjs');

function createVault({ app, path, fs, fssync, randomUUID, process, dialog }, state) {
  const configPath = () => path.join(app.getPath('userData'), 'config.json');
  const configRecoveryPath = () => path.join(app.getPath('userData'), 'config.recovery.json');
  let configRecoveryHandled = false;
  let configCache = null;
  let configCacheKey = null;
  let configWriteQueue = Promise.resolve();

  function configStatKey(configPathFn) {
    try {
      const stat = fssync.statSync(configPathFn);
      return `${stat.mtimeMs}:${stat.size}:${stat.ctimeMs}`;
    } catch {
      configCache = null;
      configCacheKey = null;
      return null;
    }
  }

  function writeConfigRecovery(info) {
    const recoveryPath = configRecoveryPath();
    const payload = { schemaVersion: 1, ...info };
    const temporary = recoveryPath + '.tmp.' + randomUUID();
    try {
      fssync.writeFileSync(temporary, JSON.stringify(payload, null, 2), 'utf8');
      const fd = fssync.openSync(temporary, 'r+');
      try {
        fssync.fsyncSync(fd);
      } finally {
        fssync.closeSync(fd);
      }
      fssync.renameSync(temporary, recoveryPath);
    } catch (writeErr) {
      try {
        fssync.rmSync(temporary, { force: true });
      } catch {}
      console.error(
        '[config] CRITICAL: failed to persist recovery notice; backup may be at',
        info && info.backupPath,
        writeErr.message
      );
    }
  }

  function readConfig() {
    const configPathFn = configPath();
    const statKey = configStatKey(configPathFn);
    if (configCache && statKey !== null && statKey === configCacheKey) {
      return { ...configCache };
    }
    let raw;
    try {
      raw = fssync.readFileSync(configPathFn, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        configCache = {};
        configCacheKey = null;
        return {};
      }
      console.warn('[config] failed to read', configPathFn, err.message);
      if (!configRecoveryHandled) {
        configRecoveryHandled = true;
        const corruptPath = configPathFn + '.corrupt.' + Date.now();
        let backupPath = null;
        try {
          fssync.renameSync(configPathFn, corruptPath);
          backupPath = corruptPath;
        } catch (renameErr) {
          console.warn(
            '[config] failed to back up unreadable config',
            corruptPath,
            renameErr.message
          );
        }
        const recovery = {
          at: Date.now(),
          source: 'read',
          backupPath,
          error: String(err.message || err),
        };
        console.warn('[config] recovered from unreadable config', recovery);
        console.info('[event] config_recovered', recovery.source);
        writeConfigRecovery(recovery);
      }
      configCache = null;
      configCacheKey = null;
      return {};
    }
    try {
      const parsed = JSON.parse(raw);
      configCache = parsed;
      configCacheKey = statKey;
      return { ...parsed };
    } catch (err) {
      console.warn('[config] failed to parse', configPathFn, err.message);
      if (!configRecoveryHandled) {
        configRecoveryHandled = true;
        const corruptPath = configPathFn + '.corrupt.' + Date.now();
        let backupPath = null;
        try {
          fssync.renameSync(configPathFn, corruptPath);
          backupPath = corruptPath;
        } catch (renameErr) {
          console.warn('[config] failed to back up corrupt config', corruptPath, renameErr.message);
        }
        const recovery = {
          at: Date.now(),
          source: 'parse',
          backupPath,
          error: String(err.message || err),
        };
        console.warn('[config] recovered from corruption', recovery);
        console.info('[event] config_recovered', recovery.source);
        writeConfigRecovery(recovery);
      }
      configCache = null;
      configCacheKey = null;
      return {};
    }
  }

  function getConfigRecovery() {
    try {
      const raw = fssync.readFileSync(configRecoveryPath(), 'utf8');
      const data = JSON.parse(raw);
      return data && typeof data === 'object' ? data : null;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return null;
      }
      console.warn('[config] failed to read recovery notice', err.message);
      return null;
    }
  }

  function consumeConfigRecovery() {
    const recovery = getConfigRecovery();
    try {
      fssync.rmSync(configRecoveryPath(), { force: true });
    } catch (err) {
      console.warn('[config] failed to clear recovery notice', err.message);
    }
    return recovery;
  }

  // Read, mutate and persist entirely inside the write queue. Callers that
  // compute a patch from a config read outside this queue can clobber each
  // other's changes; passing a mutator keeps concurrent updates serialized.
  function updateConfig(mutator) {
    const task = configWriteQueue
      .catch(() => {})
      .then(async () => {
        const current = readConfig();
        const next = { ...current, ...mutator({ ...current }) };
        const configPathFn = configPath();
        await fs.mkdir(path.dirname(configPathFn), { recursive: true });
        const temporary = path.join(
          path.dirname(configPathFn),
          `.tagline-config-${randomUUID()}.tmp`
        );
        const retryable = (error) => error && (error.code === 'EBUSY' || error.code === 'EPERM');
        try {
          await fs.writeFile(temporary, JSON.stringify(next, null, 2), {
            encoding: 'utf8',
            flag: 'wx',
            mode: 0o600,
          });
          await fs.chmod(temporary, 0o600);
          const handle = await fs.open(temporary, 'r+');
          try {
            await handle.sync();
          } finally {
            await handle.close();
          }
          let lastError;
          for (let attempt = 0; attempt < 5; attempt++) {
            try {
              await fs.rename(temporary, configPathFn);
              lastError = null;
              break;
            } catch (error) {
              lastError = error;
              if (!retryable(error) || attempt === 4) {
                throw error;
              }
              console.info('[event] config_write_retry', attempt + 1);
              await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
            }
          }
          if (lastError) {
            throw lastError;
          }
        } catch (error) {
          await fs.rm(temporary, { force: true }).catch(() => {});
          throw error;
        }
        configCache = next;
        configCacheKey = configStatKey(configPathFn);
        return { ...next };
      });
    configWriteQueue = task;
    return task;
  }

  function writeConfig(patch) {
    return updateConfig(() => patch);
  }

  function cleanupConfigTemps() {
    const directory = path.dirname(configPath());
    let entries;
    try {
      entries = fssync.readdirSync(directory);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.warn('[config] failed to scan temporary files', error.message);
      }
      return;
    }
    const cutoff = Date.now() - 60_000;
    for (const name of entries) {
      if (!/^\.tagline-config-.+\.tmp$/.test(name)) {
        continue;
      }
      const temporary = path.join(directory, name);
      try {
        const stat = fssync.statSync(temporary);
        if (stat.isFile() && stat.mtimeMs < cutoff) {
          fssync.unlinkSync(temporary);
        }
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.warn('[config] failed to remove stale temporary file', temporary, error.message);
        }
      }
    }
  }

  // Resolve symlinks in the longest existing prefix so paths that do not exist yet
  // can still be checked for containment.
  function nearestRealpath(target, depth = 0) {
    const resolved = path.resolve(target);
    const root = path.parse(resolved).root;
    let current = root;
    const parts = resolved.slice(root.length).split(path.sep).filter(Boolean);
    for (let index = 0; index < parts.length; index += 1) {
      const next = path.join(current, parts[index]);
      let stat;
      try {
        stat = fssync.lstatSync(next);
      } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
          return path.join(current, ...parts.slice(index));
        }
        throw error;
      }
      if (!stat.isSymbolicLink()) {
        current = next;
        continue;
      }
      if (depth >= 40) {
        throw new Error('Too many symbolic links in path.');
      }
      // Follow the link even when its target does not exist yet.
      const link = path.resolve(path.dirname(next), fssync.readlinkSync(next));
      return nearestRealpath(path.join(link, ...parts.slice(index + 1)), depth + 1);
    }
    return current;
  }

  // True when `target` lies outside `root`. path.relative() uses the platform
  // separator, so a literal '../' check misses Windows '..\\' traversal.
  // Normalize both separator styles and reject absolute results (another drive
  // or UNC share). Dotfiles such as '.notes.md' and '..notes.md' stay inside.
  function escapesRoot(root, target) {
    const rel = path.relative(root, target);
    const normalized = rel.split('\\').join('/');
    return (
      normalized === '..' ||
      normalized.startsWith('../') ||
      path.isAbsolute(rel) ||
      path.win32.isAbsolute(rel)
    );
  }

  // Resolve a vault-relative path and refuse anything that escapes the vault,
  // including through symlinks or junctions inside it.
  function resolveInVault(rel = '', vaultRoot = state.vaultRoot) {
    if (vaultRoot) {
      assertVaultAvailable(vaultRoot);
    }
    if (typeof rel !== 'string') {
      throw new Error('Invalid file path.');
    }
    if (!vaultRoot) {
      throw new Error('No vault open');
    }
    const root = path.resolve(vaultRoot);
    // Reject absolute, drive-relative (C:foo) and UNC input before path.resolve()
    // can turn it into something that looks vault-relative.
    const driveRelative = path.sep === '\\' && /^[a-zA-Z]:/.test(rel);
    if (path.isAbsolute(rel) || path.win32.isAbsolute(rel) || driveRelative) {
      throw new Error('Path escapes vault: ' + rel);
    }
    const full = path.resolve(root, rel);
    if (escapesRoot(root, full)) {
      throw new Error('Path escapes vault: ' + rel);
    }
    const realRoot = nearestRealpath(root);
    const realFull = nearestRealpath(full);
    if (escapesRoot(realRoot, realFull)) {
      throw new Error('Path escapes vault: ' + rel);
    }
    return full;
  }

  const toPosix = (p) => p.split(path.sep).join('/');

  function uniquePath(rel, folder = false, vaultRoot = state.vaultRoot) {
    const ext = folder ? '' : path.extname(rel);
    const stem = rel.slice(0, rel.length - ext.length);
    for (let i = 0; i < 10; i++) {
      const candidate = i === 0 ? rel : `${stem} ${i}${ext}`;
      if (!fssync.existsSync(resolveInVault(candidate, vaultRoot))) {
        return candidate;
      }
    }
    throw new Error(`Could not find an available path for "${rel}" after 10 attempts.`);
  }

  async function openVault(dir, { steps } = {}) {
    const accepted = await prepareVault(dir, {
      steps,
      showMessageBox:
        dialog &&
        ((options) =>
          state.win ? dialog.showMessageBox(state.win, options) : dialog.showMessageBox(options)),
    });
    if (!accepted) {
      return null;
    }
    const vaultRoot = path.resolve(dir);
    state.vaultRoot = vaultRoot;
    const key = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
    await updateConfig((current) => {
      const saved = current.recentVaults;
      return {
        lastVault: vaultRoot,
        recentVaults: [
          vaultRoot,
          ...(Array.isArray(saved)
            ? saved.filter(
                (item) => typeof item === 'string' && key(path.resolve(item)) !== key(vaultRoot)
              )
            : []),
        ].slice(0, 20),
      };
    });
    return { root: vaultRoot, name: path.basename(vaultRoot) };
  }

  async function validateRecentVault(root) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) {
      return false;
    }
    const resolved = path.resolve(root);
    const key = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
    const keyRoot = key(resolved);
    const recent = await listRecentVaults();
    return recent.some((item) => item.exists && key(item.root) === keyRoot);
  }

  async function listRecentVaults() {
    const config = readConfig();
    const candidates = [
      ...(Array.isArray(config.recentVaults) ? config.recentVaults : []),
      ...(typeof config.lastVault === 'string' ? [config.lastVault] : []),
    ];
    const key = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
    const unique = [
      ...new Map(
        candidates
          .filter((item) => typeof item === 'string' && path.isAbsolute(item))
          .map((item) => [key(path.resolve(item)), path.resolve(item)])
      ).values(),
    ].slice(0, 20);
    return Promise.all(
      unique.map(async (root) => {
        let exists = false;
        try {
          exists = (await fs.stat(root)).isDirectory();
        } catch (error) {
          // Best-effort listing: an unreadable or offline vault is simply absent.
          if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') {
            console.warn('[vault] could not inspect recent vault', root, error.message);
          }
          exists = fssync.existsSync(`${root}.tagline-migration.json`);
        }
        return { root, name: path.basename(root), exists };
      })
    );
  }

  return {
    readConfig,
    writeConfig,
    updateConfig,
    cleanupConfigTemps,
    getConfigRecovery,
    consumeConfigRecovery,
    resolveInVault,
    openVault,
    listRecentVaults,
    validateRecentVault,
    uniquePath,
    toPosix,
  };
}

module.exports = { createVault };
