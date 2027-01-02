const { createHash } = require('node:crypto');
const { cleanupMigrationArtifacts } = require('../vaultMigrations.cjs');
const { parsePins, serializePins, staleCorruptBackups } = require('../pinsFile.cjs');

const PINS_PATH = '.tagline/pins.json';

function registerVaultIpc(
  {
    app,
    ipcMain,
    dialog,
    shell,
    path,
    fs,
    fssync,
    randomUUID,
    SAMPLE_VAULT,
    DEFAULT_RETENTION,
    NOTE_EXTS,
    walk,
    readVaultSnapshot,
    registerMcp,
    safeStorage,
    readConfig,
    writeConfig,
    updateConfig,
    consumeConfigRecovery,
    resolveInVault,
    openVault,
    listRecentVaults,
    validateRecentVault,
    uniquePath,
    toPosix,
    assertMainFrameSender,
    process,
  },
  state,
  history
) {
  // Last on-disk state the renderer actually saw for each file. Autosave uses
  // this to detect edits made by another editor or cloud sync before writing.
  // Fingerprints are only ever written from inside the vault mutation queue and
  // only when the vault generation is still the one that produced them, so a
  // read or a vault switch can never resurrect a stale fingerprint over a save.
  const fileFingerprints = new Map();
  let vaultGeneration = 0;
  const hashText = (text) => createHash('sha256').update(text).digest('hex');
  const clearFingerprints = () => {
    vaultGeneration += 1;
    fileFingerprints.clear();
  };
  const fingerprintMatches = (expected, current) =>
    !!current &&
    !current.unstable &&
    current.mtimeMs === expected.mtimeMs &&
    current.hash === expected.hash;
  const assertVaultUnchanged = (vaultRoot, generation, action) => {
    if (generation !== vaultGeneration || state.vaultRoot !== vaultRoot) {
      throw new Error(`The vault changed before ${action}.`);
    }
  };
  // The real implementation performs read/modify/write inside the config write
  // queue. The fallback keeps older direct callers (and unit harnesses) safe by
  // serializing their updates locally.
  let configUpdateQueue = Promise.resolve();
  const applyConfigUpdate =
    typeof updateConfig === 'function'
      ? updateConfig
      : (mutator) => {
          const task = configUpdateQueue
            .catch(() => {})
            .then(async () => {
              const patch = mutator({ ...readConfig() });
              return writeConfig(patch);
            });
          configUpdateQueue = task;
          return task;
        };
  // Read and stat through one handle so the hash and mtime describe the same
  // bytes. If the file changes mid-read the result is marked unstable and is
  // never stored as a fingerprint or used to accept an external edit.
  async function currentFingerprint(full) {
    let last = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let handle;
      try {
        handle = await fs.open(full, 'r');
      } catch (error) {
        if (error.code === 'ENOENT') {
          return null;
        }
        throw error;
      }
      try {
        const before = await handle.stat();
        const text = await handle.readFile('utf8');
        const after = await handle.stat();
        last = {
          mtimeMs: after.mtimeMs,
          size: after.size,
          hash: hashText(text),
          text,
          unstable: before.mtimeMs !== after.mtimeMs || before.size !== after.size,
        };
        if (!last.unstable) {
          return last;
        }
      } finally {
        await handle.close();
      }
    }
    return last;
  }
  async function refreshFingerprint(rel, vaultRoot, generation) {
    const full = resolveInVault(rel, vaultRoot);
    try {
      const current = await currentFingerprint(full);
      if (!current || current.unstable) {
        return;
      }
      assertVaultUnchanged(vaultRoot, generation, 'the file could be tracked');
      fileFingerprints.set(full, {
        mtimeMs: current.mtimeMs,
        size: current.size,
        hash: current.hash,
      });
    } catch {
      // The file may have disappeared or become unreadable between the read
      // and the stat. Fingerprints are best-effort; never break the read.
    }
  }

  ipcMain.handle('vault:getLast', async (event) => {
    assertMainFrameSender(event, 'Vault access');
    const { lastVault } = readConfig();
    if (lastVault && (await validateRecentVault(lastVault))) {
      clearFingerprints();
      return openVault(lastVault);
    }
    return null;
  });

  ipcMain.handle('vault:listRecent', (event) => {
    assertMainFrameSender(event, 'Vault access');
    return listRecentVaults();
  });
  ipcMain.handle('config:getRecovery', (event) => {
    assertMainFrameSender(event, 'Configuration access');
    return consumeConfigRecovery();
  });

  async function readPinsFile(full) {
    let raw;
    try {
      raw = await fs.readFile(full, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
    const pins = parsePins(raw);
    if (pins) {
      return pins;
    }
    const corrupt = `${full}.corrupt-${Date.now()}-${randomUUID()}`;
    try {
      await fs.rename(full, corrupt);
      console.warn('[pins] moved invalid pins file to', corrupt);
      const directory = path.dirname(full);
      const stale = staleCorruptBackups(await fs.readdir(directory)).map((name) =>
        path.join(directory, name)
      );
      await Promise.all(stale.map((name) => fs.rm(name, { force: true })));
    } catch (error) {
      console.warn('[pins] failed to move invalid pins file', error.message);
    }
    // Tell the renderer the file was invalid so it can say why pins did not restore.
    return { favorites: [], pinnedTabs: [], corrupted: true };
  }

  // Pins live inside the vault, so they share the mutation queue (a rename or
  // delete of .tagline must not interleave with a pins write) and they reject
  // queued work after a vault switch, just like every other vault mutation.
  function readPins() {
    const vaultRoot = state.vaultRoot;
    const generation = vaultGeneration;
    const full = resolveInVault(PINS_PATH, vaultRoot);
    return serializeVaultMutation(() => {
      assertVaultUnchanged(vaultRoot, generation, 'pins could be read');
      return readPinsFile(full);
    });
  }

  function writePinsAtomic(value) {
    const serialized = serializePins(value);
    const vaultRoot = state.vaultRoot;
    const generation = vaultGeneration;
    const full = resolveInVault(PINS_PATH, vaultRoot);
    return serializeVaultMutation(async () => {
      assertVaultUnchanged(vaultRoot, generation, 'pins could be saved');
      const directory = path.dirname(full);
      const temporary = path.join(directory, `.tagline-pins-${randomUUID()}.tmp`);
      const retryable = (error) => error && (error.code === 'EBUSY' || error.code === 'EPERM');
      await fs.mkdir(directory, { recursive: true });
      try {
        await fs.writeFile(temporary, serialized, { encoding: 'utf8', flag: 'wx' });
        const handle = await fs.open(temporary, 'r+');
        try {
          await handle.sync();
        } finally {
          await handle.close();
        }
        // Retry rename on EBUSY/EPERM (Windows file-lock hazard), up to 5 attempts
        for (let attempt = 0; attempt < 5; attempt++) {
          try {
            await fs.rename(temporary, full);
            break;
          } catch (error) {
            if (!retryable(error) || attempt === 4) {
              throw error;
            }
            await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
          }
        }
      } catch (error) {
        try {
          await fs.rm(temporary, { force: true });
        } catch {}
        throw error;
      }
      try {
        const directoryHandle = await fs.open(directory, 'r');
        try {
          await directoryHandle.sync();
        } finally {
          await directoryHandle.close();
        }
      } catch {}
      return true;
    });
  }

  ipcMain.handle('vault:readPins', (event) => {
    assertMainFrameSender(event, 'Pinned items');
    return readPins();
  });
  ipcMain.handle('vault:writePins', (event, value) => {
    assertMainFrameSender(event, 'Pinned items');
    return writePinsAtomic(value);
  });
  ipcMain.handle('vault:openRecent', async (event, root) => {
    assertMainFrameSender(event, 'Vault access');
    if (typeof root !== 'string' || !path.isAbsolute(root)) {
      throw new Error('Invalid saved vault path.');
    }
    const resolvedRoot = path.resolve(root);
    if (!(await validateRecentVault(resolvedRoot))) {
      throw new Error('That saved vault is unavailable. Choose its folder to add it again.');
    }
    clearFingerprints();
    return openVault(resolvedRoot);
  });
  ipcMain.handle('vault:forgetRecent', async (event, root) => {
    assertMainFrameSender(event, 'Vault access');
    if (typeof root !== 'string' || !path.isAbsolute(root)) {
      throw new Error('Invalid saved vault path.');
    }
    const key = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
    await applyConfigUpdate((config) => {
      const recent = config.recentVaults;
      const recentVaults = (Array.isArray(recent) ? recent : []).filter(
        (item) => typeof item === 'string' && key(path.resolve(item)) !== key(path.resolve(root))
      );
      const lastVault =
        typeof config.lastVault === 'string' &&
        key(path.resolve(config.lastVault)) === key(path.resolve(root))
          ? null
          : config.lastVault;
      return { recentVaults, lastVault };
    });
    return true;
  });
  ipcMain.handle('vault:revealRecent', async (event, root) => {
    assertMainFrameSender(event, 'Vault access');
    if (typeof root !== 'string' || !path.isAbsolute(root)) {
      throw new Error('Invalid saved vault path.');
    }
    const resolvedRoot = path.resolve(root);
    if (!(await validateRecentVault(resolvedRoot))) {
      throw new Error('That saved vault is unavailable.');
    }
    const error = await shell.openPath(resolvedRoot);
    if (error) {
      throw new Error(error);
    }
  });
  ipcMain.handle('vault:cleanupMigrationBackups', async (event, root) => {
    assertMainFrameSender(event, 'Vault access');
    if (typeof root !== 'string' || !path.isAbsolute(root)) {
      throw new Error('Invalid saved vault path.');
    }
    const resolvedRoot = path.resolve(root);
    if (!(await validateRecentVault(resolvedRoot))) {
      throw new Error('That saved vault is unavailable.');
    }
    return cleanupMigrationArtifacts(resolvedRoot);
  });

  // Serializing vault mutations prevents in-app races. External edits are caught
  // separately in writeVaultFile by comparing the file's mtime/hash to the state
  // the renderer last read, then asking the user before overwriting.
  let vaultMutationQueue = Promise.resolve();
  function serializeVaultMutation(task) {
    const run = vaultMutationQueue.catch(() => {}).then(task);
    vaultMutationQueue = run;
    return run;
  }
  state.serializeVaultMutation = serializeVaultMutation;
  // Fingerprints are refreshed inside the queue so a save cannot land between
  // reading the files and storing what the renderer saw for them.
  function recordFingerprints(rels, vaultRoot, generation) {
    return serializeVaultMutation(() => {
      if (generation !== vaultGeneration || state.vaultRoot !== vaultRoot) {
        return undefined;
      }
      return Promise.all(rels.map((rel) => refreshFingerprint(rel, vaultRoot, generation)));
    });
  }

  ipcMain.handle('vault:choose', async (event) => {
    assertMainFrameSender(event, 'Vault access');
    const res = await dialog.showOpenDialog(state.win, {
      title: 'Open or create a vault folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) {
      return null;
    }
    clearFingerprints();
    return openVault(res.filePaths[0]);
  });

  ipcMain.handle('vault:createSample', async (event) => {
    assertMainFrameSender(event, 'Vault access');
    const res = await dialog.showOpenDialog(state.win, {
      title: 'Choose a folder for the sample vault',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) {
      return null;
    }
    return serializeVaultMutation(async () => {
      clearFingerprints();
      const generation = vaultGeneration;
      const info = await openVault(path.join(res.filePaths[0], 'Tagline Sample Vault'));
      if (!info) {
        return null;
      }
      assertVaultUnchanged(info.root, generation, 'the sample could be created');
      for (const [rel, content] of Object.entries(SAMPLE_VAULT)) {
        const full = resolveInVault(rel, info.root);
        await fs.mkdir(path.dirname(full), { recursive: true });
        try {
          await fs.writeFile(full, content, { encoding: 'utf8', flag: 'wx' });
        } catch (error) {
          if (error.code !== 'EEXIST') {
            throw error;
          }
        }
        // Sample files are on disk now; track them so the first save gets the
        // same external-edit protection as any other file in the vault.
        await refreshFingerprint(rel, info.root, generation);
      }
      return info;
    });
  });

  ipcMain.handle('fs:list', async (event) => {
    assertMainFrameSender(event, 'Vault file access');
    return walk(resolveInVault(''));
  });
  ipcMain.handle('fs:snapshot', async (event) => {
    assertMainFrameSender(event, 'Vault file access');
    const vaultRoot = state.vaultRoot;
    const generation = vaultGeneration;
    const snapshot = await readVaultSnapshot(resolveInVault('', vaultRoot));
    await recordFingerprints(Object.keys(snapshot.contents), vaultRoot, generation);
    return snapshot;
  });
  ipcMain.handle('fs:readAll', async (event) => {
    assertMainFrameSender(event, 'Vault file access');
    const vaultRoot = state.vaultRoot;
    const generation = vaultGeneration;
    const snapshot = await readVaultSnapshot(resolveInVault('', vaultRoot));
    await recordFingerprints(Object.keys(snapshot.contents), vaultRoot, generation);
    return snapshot.contents;
  });

  ipcMain.handle('fs:read', async (event, rel) => {
    assertMainFrameSender(event, 'Vault file access');
    const vaultRoot = state.vaultRoot;
    const generation = vaultGeneration;
    const full = resolveInVault(rel, vaultRoot);
    return serializeVaultMutation(async () => {
      const current = await currentFingerprint(full);
      if (current && !current.unstable) {
        if (generation === vaultGeneration && state.vaultRoot === vaultRoot) {
          fileFingerprints.set(full, {
            mtimeMs: current.mtimeMs,
            size: current.size,
            hash: current.hash,
          });
        }
      }
      return current ? current.text : fs.readFile(full, 'utf8');
    });
  });

  const BATCH_CONCURRENCY = 8;

  async function resolveWriteConflict({ rel, full, current, vaultRoot, generation, interactive }) {
    const choice =
      interactive && dialog
        ? await dialog.showMessageBox(state.win, {
            type: 'warning',
            message: `"${rel}" changed outside Tagline`,
            detail:
              'Another editor or a cloud sync changed this file since Tagline opened it. ' +
              'Use the version on disk to discard your unsaved edits, or overwrite it with ' +
              'your version to replace the external changes.',
            buttons: ['Cancel', 'Use version on disk', 'Overwrite with my version'],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
          })
        : { response: 0 };
    // The dialog can stay open long enough for the file or the vault to
    // change again. Re-read before honoring the decision so it cannot
    // restore a stale fingerprint or overwrite edits made meanwhile.
    assertVaultUnchanged(vaultRoot, generation, 'the file could be saved');
    if (choice.response === 1) {
      const latest = await currentFingerprint(full);
      if (!latest) {
        throw new Error(`"${rel}" disappeared while you were deciding.`);
      }
      fileFingerprints.set(full, {
        mtimeMs: latest.mtimeMs,
        size: latest.size,
        hash: latest.hash,
      });
      return {
        conflict: true,
        decision: 'disk',
        content: latest.text,
        message: `Kept the version of "${rel}" on disk.`,
      };
    }
    if (choice.response !== 2) {
      const message =
        `Save canceled: "${rel}" changed outside Tagline. ` +
        'Reload the vault to see the external changes before editing again.';
      if (interactive) {
        return { conflict: true, decision: 'canceled', message };
      }
      throw new Error(message);
    }
    const latest = await currentFingerprint(full);
    if (
      !latest ||
      latest.unstable ||
      latest.hash !== current.hash ||
      latest.mtimeMs !== current.mtimeMs
    ) {
      const message = `Save canceled: "${rel}" changed again while you were deciding.`;
      if (interactive) {
        return { conflict: true, decision: 'canceled', message };
      }
      throw new Error(message);
    }
    return null;
  }

  async function writeFileAtomic(full, content) {
    await fs.mkdir(path.dirname(full), { recursive: true });
    let mode;
    try {
      mode = (await fs.stat(full)).mode;
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
    const temporary = path.join(path.dirname(full), `.tagline-save-${randomUUID()}.tmp`);
    const retryable = (error) => error && (error.code === 'EBUSY' || error.code === 'EPERM');
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await fs.writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode });
        let handle;
        try {
          handle = await fs.open(temporary, 'r+');
          await handle.sync();
        } finally {
          if (handle) {
            await handle.close();
          }
        }
        await fs.rename(temporary, full);
        break;
      } catch (error) {
        if (error.code !== 'EEXIST') {
          await fs.rm(temporary, { force: true }).catch(() => {});
        }
        if (retryable(error) && attempt < 4) {
          await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
          continue;
        }
        throw error;
      }
    }
  }

  function writeVaultFile(
    rel,
    content,
    retention = DEFAULT_RETENTION,
    canvasMode = 'complete',
    vaultRoot = state.vaultRoot,
    interactive = true
  ) {
    const full = resolveInVault(rel, vaultRoot);
    const generation = vaultGeneration;
    return serializeVaultMutation(async () => {
      assertVaultUnchanged(vaultRoot, generation, 'the file could be saved');
      let result = true;
      if (typeof content === 'function') {
        const prepared = await content(full);
        assertVaultUnchanged(vaultRoot, generation, 'the file could be saved');
        content = prepared.content;
        result = prepared.result;
      }
      // Never silently overwrite edits made in another editor or by cloud sync.
      const expected = fileFingerprints.get(full);
      if (expected) {
        const current = await currentFingerprint(full);
        if (current && !fingerprintMatches(expected, current)) {
          const conflictResult = await resolveWriteConflict({
            rel,
            full,
            current,
            vaultRoot,
            generation,
            interactive,
          });
          if (conflictResult) {
            return conflictResult;
          }
        }
      }
      await history.snapshot(rel, content, retention, canvasMode, vaultRoot);
      await writeFileAtomic(full, content);
      // The stored fingerprint describes the bytes Tagline just wrote. Read
      // them back through one handle so an external edit in this tiny window
      // cannot give us another file's mtime with our content's hash.
      const written = await currentFingerprint(full);
      if (written && generation === vaultGeneration && state.vaultRoot === vaultRoot) {
        fileFingerprints.set(full, {
          mtimeMs: written.mtimeMs,
          size: written.size,
          hash: hashText(content),
        });
      }
      return result;
    });
  }

  function writeVaultFilesBatch(
    entries,
    retention = DEFAULT_RETENTION,
    canvasMode = 'complete',
    vaultRoot = state.vaultRoot,
    interactive = true
  ) {
    if (!Array.isArray(entries)) {
      throw new Error('Invalid batch write entries.');
    }
    const prepared = entries.map((entry) => {
      if (!entry || typeof entry.path !== 'string') {
        throw new Error('Invalid file path.');
      }
      if (typeof entry.content !== 'string') {
        throw new Error('Invalid file content.');
      }
      return {
        rel: entry.path,
        content: entry.content,
        full: resolveInVault(entry.path, vaultRoot),
      };
    });
    const generation = vaultGeneration;
    return serializeVaultMutation(async () => {
      assertVaultUnchanged(vaultRoot, generation, 'the files could be saved');
      // Deduplicate by resolved path (last write wins) so concurrent workers
      // never race on the same destination file.
      const dedupedByFull = new Map();
      for (const item of prepared) {
        dedupedByFull.set(item.full, item);
      }
      const uniqueItems = [...dedupedByFull.values()];
      const results = new Array(uniqueItems.length);

      // Phase 1: Check fingerprints for all tracked targets with bounded concurrency.
      const conflicts = new Array(uniqueItems.length).fill(null);
      let checkIndex = 0;
      const checkWorkers = Math.min(BATCH_CONCURRENCY, uniqueItems.length);
      await Promise.all(
        Array.from({ length: checkWorkers }, async () => {
          while (checkIndex < uniqueItems.length) {
            const idx = checkIndex++;
            const { full } = uniqueItems[idx];
            const expected = fileFingerprints.get(full);
            if (!expected) {
              continue;
            }
            const current = await currentFingerprint(full);
            if (current && !fingerprintMatches(expected, current)) {
              conflicts[idx] = current;
            }
          }
        })
      );

      // Phase 2: Resolve any external-edit conflicts sequentially so dialogs do not overlap.
      const toWrite = [];
      for (let idx = 0; idx < uniqueItems.length; idx += 1) {
        const item = uniqueItems[idx];
        const current = conflicts[idx];
        if (current) {
          const conflictResult = await resolveWriteConflict({
            rel: item.rel,
            full: item.full,
            current,
            vaultRoot,
            generation,
            interactive,
          });
          if (conflictResult) {
            results[idx] = { path: item.rel, ...conflictResult };
            continue;
          }
        }
        toWrite.push({ idx, item });
      }

      // Phase 3: Snapshot, atomically write, and update fingerprints with bounded concurrency.
      let writeIndex = 0;
      let firstError = null;
      const writeWorkers = Math.min(BATCH_CONCURRENCY, toWrite.length);
      await Promise.all(
        Array.from({ length: writeWorkers }, async () => {
          while (writeIndex < toWrite.length && !firstError) {
            const { idx, item } = toWrite[writeIndex++];
            try {
              await history.snapshot(item.rel, item.content, retention, canvasMode, vaultRoot);
              await writeFileAtomic(item.full, item.content);
              const written = await currentFingerprint(item.full);
              if (written && generation === vaultGeneration && state.vaultRoot === vaultRoot) {
                fileFingerprints.set(item.full, {
                  mtimeMs: written.mtimeMs,
                  size: written.size,
                  hash: hashText(item.content),
                });
              }
              results[idx] = { path: item.rel, ok: true };
            } catch (error) {
              if (!firstError) {
                firstError = error;
              }
            }
          }
        })
      );
      if (firstError) {
        throw firstError;
      }

      const tree =
        typeof walk === 'function' ? await walk(resolveInVault('', vaultRoot)) : undefined;
      return tree ? { results, tree } : { results };
    });
  }

  ipcMain.handle('fs:write', (event, rel, content, retention, canvasMode) => {
    assertMainFrameSender(event, 'Vault file access');
    if (typeof content !== 'string') {
      throw new Error('Invalid file content.');
    }
    return writeVaultFile(rel, content, retention, canvasMode);
  });
  ipcMain.handle('fs:writeBatch', (event, entries, retention, canvasMode) => {
    assertMainFrameSender(event, 'Vault file access');
    return writeVaultFilesBatch(entries, retention, canvasMode);
  });

  ipcMain.handle('fs:writeGuarded', (event, rel, expected, content, retention, vaultRoot) => {
    assertMainFrameSender(event, 'Vault file access');
    if (
      typeof expected !== 'string' ||
      typeof content !== 'string' ||
      typeof vaultRoot !== 'string' ||
      vaultRoot !== state.vaultRoot
    ) {
      throw new Error('The active vault or document changed before the file could be saved.');
    }
    return writeVaultFile(
      rel,
      async (full) => {
        const current = await currentFingerprint(full);
        if (!current || current.unstable || current.text !== expected) {
          throw new Error('The local document changed on disk. Reload and refresh again.');
        }
        return { content, result: true };
      },
      retention,
      'complete',
      vaultRoot,
      false
    );
  });

  ipcMain.handle('fs:create', async (event, rel, content = '', expectedRoot) => {
    assertMainFrameSender(event, 'Vault file access');
    if (typeof content !== 'string') {
      throw new Error('Invalid file content.');
    }
    const vaultRoot = state.vaultRoot;
    if (expectedRoot !== undefined && expectedRoot !== vaultRoot) {
      throw new Error('The active vault changed before the file could be created.');
    }
    const generation = vaultGeneration;
    return serializeVaultMutation(async () => {
      assertVaultUnchanged(vaultRoot, generation, 'the file could be created');
      await fs.mkdir(path.dirname(resolveInVault(rel, vaultRoot)), { recursive: true });
      for (let attempt = 0; attempt < 10; attempt++) {
        const finalRel = uniquePath(rel, false, vaultRoot);
        try {
          await fs.writeFile(resolveInVault(finalRel, vaultRoot), content, {
            encoding: 'utf8',
            flag: 'wx',
          });
          return toPosix(finalRel);
        } catch (error) {
          if (error.code !== 'EEXIST') {
            throw error;
          }
          if (attempt === 9) {
            throw new Error('Could not create a unique file after 10 attempts.', { cause: error });
          }
        }
      }
      throw new Error('Could not create a unique file after 10 attempts.');
    });
  });

  ipcMain.handle('fs:mkdir', async (event, rel) => {
    assertMainFrameSender(event, 'Vault file access');
    const vaultRoot = state.vaultRoot;
    const generation = vaultGeneration;
    return serializeVaultMutation(async () => {
      assertVaultUnchanged(vaultRoot, generation, 'the folder could be created');
      await fs.mkdir(path.dirname(resolveInVault(rel, vaultRoot)), { recursive: true });
      for (let attempt = 0; attempt < 10; attempt++) {
        const finalRel = uniquePath(rel, true, vaultRoot);
        try {
          await fs.mkdir(resolveInVault(finalRel, vaultRoot));
          return toPosix(finalRel);
        } catch (error) {
          if (error.code !== 'EEXIST') {
            throw error;
          }
          if (attempt === 9) {
            throw new Error('Could not create a unique folder after 10 attempts.', {
              cause: error,
            });
          }
        }
      }
      throw new Error('Could not create a unique folder after 10 attempts.');
    });
  });

  async function renameVaultPathUnchecked(from, to, vaultRoot) {
    const dest = resolveInVault(to, vaultRoot);
    const source = resolveInVault(from, vaultRoot);
    // Same path, different case: collides on case-insensitive filesystems,
    // so rename through a temporary name instead.
    const caseOnly = from !== to && from.toLowerCase() === to.toLowerCase();
    if (fssync.existsSync(dest) && !caseOnly) {
      return { ok: false, code: 'destination-exists' };
    }
    const stat = await fs.stat(source);
    let documents = [];
    if (stat.isDirectory()) {
      const collect = (nodes, base) => {
        for (const node of nodes) {
          const relative = `${base}/${node.path}`;
          if (node.type === 'folder') {
            collect(node.children, base);
          } else {
            documents.push(relative);
          }
        }
      };
      collect(await walk(source), from);
    } else if (NOTE_EXTS.includes(path.extname(from).toLowerCase())) {
      documents = [from];
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    // Vaults normally live on one mount, but a vault can contain mount points
    // (external drives, network shares). fs.rename fails with EXDEV across
    // devices, so fall back to copy+delete to keep the move working.
    const movePath = async (src, dst) => {
      try {
        await fs.rename(src, dst);
        return;
      } catch (error) {
        if (error.code !== 'EXDEV') {
          throw error;
        }
      }
      // Cross-device (or rename-unsupported): copy then delete. Every failure
      // path removes any partial or complete copy so history can be rolled
      // back to the exact pre-move state; history and the filesystem never
      // diverge.
      try {
        await fs.cp(src, dst, {
          recursive: true,
          errorOnExist: true,
          force: false,
          preserveTimestamps: true,
          verbatimSymlinks: true,
        });
      } catch (error) {
        await fs.rm(dst, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
      try {
        await fs.rm(src, { recursive: true, force: true });
      } catch (error) {
        // Source remains after a successful copy. Undo the copy rather than
        // leaving both copies with history pointing only at the new path.
        await fs.rm(dst, { recursive: true, force: true }).catch(() => {});
        error.message = `Copied to "${dst}" but could not remove "${src}": ${error.message}`;
        throw error;
      }
    };
    const migrated = [];
    const rollbackHistory = async () => {
      for (const [oldPath, newPath] of [...migrated].reverse()) {
        await history.rename(newPath, oldPath, vaultRoot);
      }
    };
    try {
      let nextHistoryIndex = 0;
      let firstHistoryError = null;
      const historyWorkers = Math.min(BATCH_CONCURRENCY, documents.length);
      await Promise.all(
        Array.from({ length: historyWorkers }, async () => {
          while (nextHistoryIndex < documents.length && !firstHistoryError) {
            const oldPath = documents[nextHistoryIndex++];
            const newPath = `${to}${oldPath.slice(from.length)}`;
            try {
              await history.rename(oldPath, newPath, vaultRoot);
              migrated.push([oldPath, newPath]);
            } catch (error) {
              if (!firstHistoryError) {
                firstHistoryError = error;
              }
            }
          }
        })
      );
      if (firstHistoryError) {
        throw firstHistoryError;
      }
      // Recheck immediately before the move: an external writer could have
      // created the destination while the history entries were being prepared.
      // On platforms where rename overwrites, that would silently lose a file.
      if (!caseOnly && fssync.existsSync(dest)) {
        await rollbackHistory();
        return { ok: false, code: 'destination-exists' };
      }
      if (caseOnly) {
        const temp = path.join(path.dirname(source), `.tagline-rename-${randomUUID()}`);
        await fs.rename(source, temp);
        try {
          await movePath(temp, dest);
        } catch (error) {
          let restored = false;
          for (let attempt = 0; attempt < 5 && !restored; attempt += 1) {
            try {
              await fs.rename(temp, source);
              restored = true;
            } catch (restoreError) {
              if (restoreError.code !== 'EBUSY' && restoreError.code !== 'EPERM') {
                break;
              }
              await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
            }
          }
          if (!restored) {
            const stranded = new Error(
              `Could not finish renaming "${from}": the item was left at a temporary location.`
            );
            stranded.cause = error;
            throw stranded;
          }
          throw error;
        }
      } else {
        await movePath(source, dest);
      }
    } catch (error) {
      await rollbackHistory();
      throw error;
    }
    if (state.vaultRoot === vaultRoot) {
      const prefix = source.endsWith(path.sep) ? source : `${source}${path.sep}`;
      const fingerprintMoves = [];
      for (const [key, fp] of fileFingerprints) {
        if (key === source || key.startsWith(prefix)) {
          fingerprintMoves.push([key, `${dest}${key.slice(source.length)}`, fp]);
        }
      }
      for (const [oldKey] of fingerprintMoves) {
        fileFingerprints.delete(oldKey);
      }
      for (const [, nextKey, fp] of fingerprintMoves) {
        fileFingerprints.set(nextKey, fp);
      }
    }
    return { ok: true, path: toPosix(to) };
  }
  function renameVaultPath(from, to, vaultRoot = state.vaultRoot) {
    resolveInVault(from, vaultRoot);
    resolveInVault(to, vaultRoot);
    const generation = vaultGeneration;
    return serializeVaultMutation(() => {
      assertVaultUnchanged(vaultRoot, generation, 'the item could be renamed');
      return renameVaultPathUnchecked(from, to, vaultRoot);
    });
  }
  ipcMain.handle('fs:rename', (event, from, to) => {
    assertMainFrameSender(event, 'Vault file access');
    return renameVaultPath(from, to);
  });

  state.mcp = registerMcp({
    app,
    ipcMain,
    safeStorage,
    getWindow: () => state.win,
    getVaultRoot: () => state.vaultRoot,
    resolveInVault,
    getLocalModels: () => state.localModels,
    readConfig,
    writeConfig,
    writeNote: (rel, content, vaultRoot) =>
      writeVaultFile(rel, content, DEFAULT_RETENTION, 'complete', vaultRoot, false),
    renamePath: renameVaultPath,
    trashItem: (full, vaultRoot) => {
      const generation = vaultGeneration;
      return serializeVaultMutation(async () => {
        assertVaultUnchanged(vaultRoot, generation, 'the item could be deleted');
        await shell.trashItem(full);
      });
    },
  });

  ipcMain.handle('fs:delete', async (event, rel) => {
    assertMainFrameSender(event, 'Vault file access');
    const full = resolveInVault(rel);
    const vaultRoot = state.vaultRoot;
    const generation = vaultGeneration;
    if (full === state.vaultRoot) {
      throw new Error('Refusing to delete vault root');
    }
    return serializeVaultMutation(async () => {
      assertVaultUnchanged(vaultRoot, generation, 'the item could be deleted');
      try {
        await shell.trashItem(full);
      } catch (error) {
        if (error.code === 'ENOENT' || /ENOENT|not found/i.test(error.message || '')) {
          throw new Error(
            `Can't move "${rel}" to the trash because it no longer exists. Refresh the vault and try again.`
          );
        }
        throw error;
      }
      return true;
    });
  });

  ipcMain.handle('shell:reveal', async (event, rel) => {
    assertMainFrameSender(event, 'Revealing vault files');
    shell.showItemInFolder(resolveInVault(rel));
  });
  ipcMain.handle('history:list', (event, rel) => {
    assertMainFrameSender(event, 'Revision history');
    if (typeof rel !== 'string') {
      throw new Error('Invalid file path.');
    }
    return history.list(rel);
  });
  ipcMain.handle('history:read', (event, rel, id) => {
    assertMainFrameSender(event, 'Revision history');
    if (typeof rel !== 'string' || typeof id !== 'string') {
      throw new Error('Invalid file path.');
    }
    return history.read(rel, id);
  });
  ipcMain.handle('history:latest-working', (event, rel) => {
    assertMainFrameSender(event, 'Revision history');
    if (typeof rel !== 'string') {
      throw new Error('Invalid file path.');
    }
    return history.latestWorking(rel);
  });
}

module.exports = { registerVaultIpc };
