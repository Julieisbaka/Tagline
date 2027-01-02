import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { translate } from '../i18n/i18n.js';
import {
  buildIndex,
  createLinkResolver,
  isCanvas,
  isFlow,
  isTagDocument,
  rewriteFlowLinks,
  rewriteLinks,
  rewriteTagDocumentLinks,
  updateIndex,
} from './vault.js';
import { parseCanvas, serializeCanvas } from '../canvas/canvas.js';
import { flushPendingEdits } from './pendingEdits.js';

const api = window.api;
const SAVE_DELAY = 400;
const SAVED_STATUS_MS = 1400;

/**
 * React hook that loads a vault and provides indexed, persisted vault operations.
 * @param {boolean} [autoRelink] - Enables automatic relinking of references within the vault.
 * @param {number} [historyRetention] - The number of historical versions to retain for each file.
 * @param {string} [canvasHistoryMode] - The mode for handling canvas history, e.g., 'complete'.
 * @returns {object} - An object containing the vault state, tree structure, contents, error state, readiness, initialization status, save statuses, and various vault operations.
 */
export function useVault(autoRelink = true, historyRetention = 50, canvasHistoryMode = 'complete') {
  const [vault, setVault] = useState(null);
  const [tree, setTree] = useState([]);
  const [contents, setContents] = useState({});
  const [error, setError] = useState(null);
  const [ready, setReady] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [closePending, setClosePending] = useState(false);
  const [saveStatuses, setSaveStatuses] = useState({});
  const timers = useRef({});
  const savedTimers = useRef({});
  const pending = useRef({});
  const writes = useRef(new Map());
  const saveEpoch = useRef(0);
  const reloadEpoch = useRef(0);
  const snapshotEpoch = useRef(0);
  const watchers = useRef(new Set());
  const observed = useRef({ root: null, contents: {} });
  const dirtyPathsRef = useRef(null);
  const indexStateRef = useRef({ contents: null, index: null });
  const contentsRef = useRef(contents);
  contentsRef.current = contents;
  const historyRetentionRef = useRef(historyRetention);
  historyRetentionRef.current = historyRetention;
  const canvasHistoryModeRef = useRef(canvasHistoryMode);
  canvasHistoryModeRef.current = canvasHistoryMode;

  /**
   * Store a vault operation error in hook state.
   * @param {*} error - The error object or message to report.
   * @returns {void}
   */
  const report = (e) =>
    setError(
      String(e?.message || e).replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
    );

  const setSaveStatus = useCallback((path, status) => {
    clearTimeout(savedTimers.current[path]);
    delete savedTimers.current[path];
    setSaveStatuses((previous) => {
      if (!status) {
        if (!(path in previous)) {
          return previous;
        }
        const next = { ...previous };
        delete next[path];
        return next;
      }
      return previous[path] === status ? previous : { ...previous, [path]: status };
    });
    if (status === 'saved') {
      savedTimers.current[path] = setTimeout(() => {
        delete savedTimers.current[path];
        setSaveStatuses((previous) => {
          if (previous[path] !== 'saved') {
            return previous;
          }
          const next = { ...previous };
          delete next[path];
          return next;
        });
      }, SAVED_STATUS_MS);
    }
  }, []);

  const writeDisk = useCallback(
    (path, text, guard) => {
      const epoch = saveEpoch.current;
      snapshotEpoch.current += 1;
      const previous = writes.current.get(path)?.task || Promise.resolve();
      const task = previous
        .catch(() => {})
        .then(async () => {
          if (saveEpoch.current !== epoch) {
            return;
          }
          const written = guard
            ? await api.writeGuarded(
                path,
                guard.expected,
                text,
                historyRetentionRef.current,
                guard.root
              )
            : await api.write(
                path,
                text,
                historyRetentionRef.current,
                canvasHistoryModeRef.current
              );
          if (written?.conflict) {
            if (written.decision !== 'disk') {
              throw new Error(written.message || 'External file change canceled the save.');
            }
            // The user chose the version on disk: adopt it so the editor stops
            // showing stale text and no further autosave tries to overwrite it.
            if (saveEpoch.current === epoch) {
              dirtyPathsRef.current = null;
              contentsRef.current = { ...contentsRef.current, [path]: written.content };
              setContents(contentsRef.current);
              delete pending.current[path];
              clearTimeout(timers.current[path]);
              delete timers.current[path];
              setSaveStatus(path, null);
            }
          }
          return written;
        });
      writes.current.set(path, { task, text });
      /**
       * Remove this completed write only if no newer write replaced it.
       * @param {boolean} [failed=false] - Indicates whether the write operation failed.
       * @returns {void}
       */
      const cleanup = (failed = false) => {
        if (saveEpoch.current !== epoch || writes.current.get(path)?.task !== task) {
          return;
        }
        writes.current.delete(path);
        if (failed) {
          if (pending.current[path] === undefined && contentsRef.current[path] === text) {
            setSaveStatus(path, 'error');
          }
        } else if (pending.current[path] === undefined && contentsRef.current[path] === text) {
          setSaveStatus(path, 'saved');
        }
      };
      task.then(
        () => cleanup(),
        () => cleanup(true)
      );
      return task;
    },
    [setContents, setSaveStatus]
  );

  useEffect(() => {
    const previous = observed.current;
    observed.current = { root: vault?.root, contents };
    const events =
      previous.root !== vault?.root
        ? [{ type: 'reset' }]
        : [...new Set([...Object.keys(previous.contents), ...Object.keys(contents)])]
            .filter((path) => previous.contents[path] !== contents[path])
            .map((path) => ({
              type:
                contents[path] === undefined
                  ? 'delete'
                  : previous.contents[path] === undefined
                    ? 'create'
                    : 'change',
              path,
            }));
    for (const event of events) {
      for (const listener of watchers.current) {
        listener(event);
      }
    }
  }, [vault?.root, contents]);

  const watch = useCallback((listener) => {
    watchers.current.add(listener);
    return () => watchers.current.delete(listener);
  }, []);

  const reload = useCallback(async () => {
    const epoch = saveEpoch.current;
    const reload = ++reloadEpoch.current;
    let snapshot = snapshotEpoch.current;
    try {
      // Commit local editor drafts (e.g. canvas textareas) before reading disk,
      // so an external vault change cannot silently revert text still being typed.
      if (!flushPendingEdits()) {
        return;
      }
      while (writes.current.size) {
        await Promise.allSettled([...writes.current.values()].map((entry) => entry.task));
      }
      snapshot = snapshotEpoch.current;
      const { tree, contents: all } = await api.readSnapshot();
      if (
        saveEpoch.current !== epoch ||
        reloadEpoch.current !== reload ||
        snapshotEpoch.current !== snapshot
      ) {
        return;
      }
      setTree(tree);
      // Keep edits that haven't been flushed to disk yet.
      const saving = Object.fromEntries(
        [...writes.current].map(([path, entry]) => [path, entry.text])
      );
      const next = { ...all, ...saving, ...pending.current };
      dirtyPathsRef.current = null;
      contentsRef.current = next;
      setContents(next);
      setReady(true);
    } catch (e) {
      if (
        saveEpoch.current === epoch &&
        reloadEpoch.current === reload &&
        snapshotEpoch.current === snapshot
      ) {
        report(e);
      }
    }
  }, []);

  const open = useCallback(
    async (info) => {
      if (!info) {
        return;
      }
      saveEpoch.current += 1;
      reloadEpoch.current += 1;
      Object.values(timers.current).forEach(clearTimeout);
      Object.values(savedTimers.current).forEach(clearTimeout);
      timers.current = {};
      savedTimers.current = {};
      pending.current = {};
      writes.current = new Map();
      dirtyPathsRef.current = null;
      contentsRef.current = {};
      setReady(false);
      setTree([]);
      setContents({});
      setSaveStatuses({});
      setVault(info);
      await reload();
    },
    [reload]
  );

  useEffect(() => {
    api
      .getLastVault()
      .then(open)
      .catch(report)
      .finally(() => setInitialized(true));
  }, [open]);

  const flush = useCallback(async () => {
    // Commit in-editor drafts before capturing pending writes, so saving,
    // history and close all persist the same content the user sees.
    if (!flushPendingEdits()) {
      return false;
    }
    const inflight = Promise.allSettled([...writes.current.values()].map((entry) => entry.task));
    const entries = Object.entries(pending.current);
    pending.current = {};
    Object.values(timers.current).forEach(clearTimeout);
    timers.current = {};
    const saved = await Promise.all(
      entries.map(async ([p, c]) => {
        try {
          setSaveStatus(p, 'saving');
          await writeDisk(p, c);
          return true;
        } catch (error) {
          if (pending.current[p] === undefined && contentsRef.current[p] === c) {
            pending.current[p] = c;
          }
          report(error);
          return false;
        }
      })
    );
    const completed = await inflight;
    if (!entries.length) {
      return completed.every((result) => result.status === 'fulfilled');
    }
    if (saved.every(Boolean) && completed.every((result) => result.status === 'fulfilled')) {
      return true;
    }
    return false;
  }, [writeDisk, setSaveStatus]);

  useEffect(() => {
    /**
     * Prevent closing the window until pending edits have been flushed.
     * @param {BeforeUnloadEvent} event - The beforeunload event triggered by the browser.
     * @returns {void}
     */
    const onUnload = (event) => {
      const valid = flushPendingEdits();
      if (valid && !Object.keys(pending.current).length && !writes.current.size) {
        return;
      }
      event.preventDefault();
      // A completed flush is not an error: the next close or reload attempt proceeds.
      if (valid) {
        flush().catch(report);
      }
    };
    const unsubscribe = api.onPrepareClose(async () => {
      setClosePending(true);
      try {
        let saved;
        do {
          saved = await flush();
        } while (saved && (Object.keys(pending.current).length || writes.current.size));
        api.closeReady(saved);
      } catch (error) {
        report(error);
        api.closeReady(false);
      } finally {
        setClosePending(false);
      }
    });
    window.addEventListener('beforeunload', onUnload);
    return () => {
      unsubscribe();
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [flush]);

  const updateContent = useCallback(
    (path, text) => {
      const epoch = saveEpoch.current;
      const isExisting = Object.prototype.hasOwnProperty.call(contentsRef.current, path);
      const next = { ...contentsRef.current, [path]: text };
      contentsRef.current = next;
      pending.current[path] = text;
      if (isExisting && dirtyPathsRef.current !== null) {
        dirtyPathsRef.current.add(path);
      } else {
        dirtyPathsRef.current = null;
      }
      setContents(next);
      setSaveStatus(path, 'unsaved');
      clearTimeout(timers.current[path]);
      timers.current[path] = setTimeout(() => {
        if (saveEpoch.current !== epoch) {
          return;
        }
        const value = pending.current[path];
        delete pending.current[path];
        delete timers.current[path];
        if (value !== undefined) {
          setSaveStatus(path, 'saving');
          writeDisk(path, value).catch((error) => {
            if (
              saveEpoch.current === epoch &&
              pending.current[path] === undefined &&
              contentsRef.current[path] === value
            ) {
              pending.current[path] = value;
              setSaveStatus(path, 'error');
            }
            report(error);
          });
        }
      }, SAVE_DELAY);
    },
    [writeDisk, setSaveStatus]
  );

  const replaceGuarded = useCallback(
    async (path, expected, text, root) => {
      if (!(await flush())) {
        throw new Error('Could not save local edits before refreshing the Google document.');
      }
      if (observed.current.root !== root || contentsRef.current[path] !== expected) {
        throw new Error('The local document or active vault changed. Refresh again.');
      }
      await writeDisk(path, text, { expected, root });
      if (observed.current.root !== root || contentsRef.current[path] !== expected) {
        throw new Error('The local document or active vault changed while saving. Refresh again.');
      }
      dirtyPathsRef.current = null;
      contentsRef.current = { ...contentsRef.current, [path]: text };
      setContents(contentsRef.current);
      setSaveStatus(path, 'saved');
    },
    [flush, writeDisk, setSaveStatus]
  );

  const createFile = useCallback(
    async (path, content = '', expectedRoot) => {
      try {
        const finalPath = await api.create(path, content, expectedRoot);
        await reload();
        return finalPath;
      } catch (e) {
        report(e);
        return null;
      }
    },
    [reload]
  );

  const createFolder = useCallback(
    async (path) => {
      try {
        const p = await api.mkdir(path);
        await reload();
        return p;
      } catch (e) {
        report(e);
        return null;
      }
    },
    [reload]
  );

  // Renames a file or folder and rewrites [[links]] and Canvas file nodes to renamed paths.
  const rename = useCallback(
    async (from, to) => {
      if (from === to) {
        return to;
      }
      if (!(await flush())) {
        return null;
      }
      try {
        const all = contentsRef.current;
        const paths = Object.keys(all);
        const result = await api.rename(from, to);
        if (result?.ok === false && result.code === 'destination-exists') {
          report(
            new Error(
              translate('A file or folder with that name already exists. Choose a different name.')
            )
          );
          return null;
        }
        if (result?.ok !== true || typeof result.path !== 'string') {
          throw new Error('The rename operation returned an invalid result.');
        }
        to = result.path;
        const linkResolver = createLinkResolver(paths);
        const moved = paths.filter((p) => p === from || p.startsWith(from + '/'));
        for (const p of autoRelink ? paths.filter((p) => isFlow(p) || isTagDocument(p)) : []) {
          let updated = all[p];
          for (const oldPath of moved.filter((m) => isFlow(m) || isTagDocument(m))) {
            const newPath = to + oldPath.slice(from.length);
            // Links to a flow keep their extension so they still resolve once renamed.
            updated = isFlow(p)
              ? rewriteFlowLinks(updated, oldPath, newPath, linkResolver)
              : isTagDocument(p)
                ? rewriteTagDocumentLinks(updated, oldPath, newPath, linkResolver, isFlow(oldPath))
                : rewriteLinks(updated, oldPath, newPath, linkResolver, isFlow(oldPath));
          }
          const destination = moved.includes(p) ? to + p.slice(from.length) : p;
          if (updated !== all[p]) {
            await api.write(
              destination,
              updated,
              historyRetentionRef.current,
              canvasHistoryModeRef.current
            );
          }
        }
        for (const p of autoRelink ? paths.filter(isCanvas) : []) {
          let canvas;
          try {
            canvas = parseCanvas(all[p]);
          } catch {
            // Leave an unparseable canvas untouched rather than failing the rename.
            continue;
          }
          let changed = false;
          const nodes = canvas.nodes.map((node) => {
            if (node.type !== 'file') {
              return node;
            }
            const linked = linkResolver(node.file);
            if (!linked || !moved.includes(linked)) {
              return node;
            }
            changed = true;
            return { ...node, file: to + linked.slice(from.length) };
          });
          if (changed) {
            await api.write(
              moved.includes(p) ? to + p.slice(from.length) : p,
              serializeCanvas({ ...canvas, nodes }),
              historyRetentionRef.current,
              canvasHistoryModeRef.current
            );
          }
        }
        await reload();
        return to;
      } catch (e) {
        report(e);
        return null;
      }
    },
    [flush, reload, autoRelink]
  );

  const remove = useCallback(
    async (path) => {
      if (!(await flush())) {
        return false;
      }
      try {
        await api.remove(path);
        await reload();
        return true;
      } catch (e) {
        report(e);
        return false;
      }
    },
    [flush, reload]
  );

  const chooseVault = useCallback(async () => {
    if (!(await flush())) {
      return false;
    }
    const info = await api.chooseVault().catch((error) => {
      report(error);
      return null;
    });
    if (!info) {
      return false;
    }
    await open(info);
    return true;
  }, [flush, open]);

  const createSample = useCallback(async () => {
    if (!(await flush())) {
      return false;
    }
    const info = await api.createSampleVault().catch((error) => {
      report(error);
      return null;
    });
    if (!info) {
      return false;
    }
    await open(info);
    return true;
  }, [flush, open]);
  const openRecentVault = useCallback(
    async (root) => {
      if (!(await flush())) {
        return false;
      }
      const info = await api.openRecentVault(root).catch((error) => {
        report(error);
        return null;
      });
      if (!info) {
        return false;
      }
      await open(info);
      return true;
    },
    [flush, open]
  );
  const openFlowFile = useCallback(
    async (file) => {
      if (!(await flush())) {
        throw new Error('Could not save current edits. The flow file was not opened.');
      }
      const result = await api.openFlowFile(file);
      if (!result) {
        return null;
      }
      await open(result.vault);
      return result;
    },
    [flush, open]
  );

  const index = useMemo(() => {
    const previous = indexStateRef.current;
    if (previous.contents === contents && previous.index) {
      return previous.index;
    }
    const dirty = dirtyPathsRef.current;
    dirtyPathsRef.current = new Set();
    let nextIndex;
    if (previous.index && dirty && dirty.size === 1) {
      const [changedPath] = dirty;
      nextIndex = updateIndex(previous.index, contents, changedPath);
    } else {
      nextIndex = buildIndex(contents);
    }
    indexStateRef.current = { contents, index: nextIndex };
    return nextIndex;
  }, [contents]);

  return {
    vault,
    ready,
    initialized,
    closePending,
    openFlowFile,
    tree,
    contents,
    saveStatuses,
    index,
    error,
    clearError: () => setError(null),
    reload,
    updateContent,
    replaceGuarded,
    getContent: (path) => contentsRef.current[path],
    flush,
    watch,
    createFile,
    createFolder,
    rename,
    remove,
    chooseVault,
    openRecentVault,
    createSample,
    reveal: (p) => api.reveal(p),
  };
}
