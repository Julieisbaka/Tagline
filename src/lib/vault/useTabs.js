import { useCallback, useEffect, useRef, useState } from 'react';
import { playUiSound } from '../ui/uiSounds.js';
import { flushPendingEdits } from './pendingEdits.js';

let nextId = 1;
/** Generate a unique tab identifier for the current renderer session. @returns {string} */
const newId = () => `t${Date.now()}-${nextId++}`;

function tabMetadata(tab) {
  const metadata = {};
  if (typeof tab.split === 'boolean') {
    metadata.split = tab.split;
  }
  if (Number.isFinite(tab.splitPosition)) {
    metadata.splitPosition = Math.round(Math.max(20, Math.min(80, tab.splitPosition)));
  }
  if (Number.isFinite(tab.previewScrollTop)) {
    metadata.previewScrollTop = Math.max(0, tab.previewScrollTop);
  }
  return metadata;
}

export function patchTabMetadata(tabs, id, metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return tabs;
  }
  const normalized = tabMetadata(metadata);
  if (!Object.keys(normalized).length) {
    return tabs;
  }
  let changed = false;
  const next = tabs.map((tab) => {
    if (
      tab.id !== id ||
      Object.entries(normalized).every(([key, value]) => tab[key] === value)
    ) {
      return tab;
    }
    changed = true;
    return { ...tab, ...normalized };
  });
  return changed ? next : tabs;
}

/**
 * Validate and normalize a saved tab snapshot.
 * @param {*} saved - Parsed local storage data.
 * @returns {{tabs: Array, activeId: string|null, warning: string|null}}
 */
export function restoreTabs(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || !Array.isArray(saved.tabs)) {
    throw new Error('Saved tabs must be an object containing a tab list.');
  }
  if (saved.activeId != null && typeof saved.activeId !== 'string') {
    throw new Error('Saved active tab ID is invalid.');
  }
  const ids = new Set();
  const paths = new Set();
  let graphCount = 0;
  const tabs = saved.tabs.map((tab) => {
    if (
      !tab ||
      typeof tab !== 'object' ||
      Array.isArray(tab) ||
      typeof tab.id !== 'string' ||
      !tab.id ||
      ids.has(tab.id)
    ) {
      throw new Error('Saved tab IDs must be unique non-empty strings.');
    }
    ids.add(tab.id);
    if (tab.kind === 'graph') {
      if (++graphCount > 1) {
        throw new Error('Only one graph tab can be restored.');
      }
      return { id: tab.id, kind: 'graph' };
    }
    if (
      tab.kind !== 'file' ||
      typeof tab.path !== 'string' ||
      !tab.path.trim() ||
      /^[\\/]|^[a-z]:/i.test(tab.path) ||
      tab.path.split(/[\\/]/).includes('..') ||
      paths.has(tab.path)
    ) {
      throw new Error('Saved file tabs must have unique vault-relative paths.');
    }
    paths.add(tab.path);
    return {
      id: tab.id,
      kind: 'file',
      path: tab.path,
      ...tabMetadata(tab),
    };
  });
  const hasSavedActive =
    typeof saved.activeId === 'string' && tabs.some((tab) => tab.id === saved.activeId);
  const activeId = hasSavedActive ? saved.activeId : tabs[0]?.id || null;
  return {
    tabs,
    activeId,
    warning:
      saved.activeId != null && !hasSavedActive
        ? 'The saved active tab was unavailable; the first open tab was selected.'
        : null,
  };
}

/**
 * Resolve a file-path open against a tab list.
 *
 * Pure so callers can apply it to the freshest state — including state that
 * React has not committed yet — without appending the same path twice.
 *
 * @param {Array} tabs - Current ordered tabs.
 * @param {string|null} activeId - Currently active tab ID.
 * @param {string} path - Vault-relative file path to open.
 * @param {boolean} [newTab=false] - Force a new tab instead of reusing the active file tab.
 * @param {boolean} [activate=true] - Whether the opened tab becomes active.
 * @param {string} [id] - Tab ID to use when creating a tab (kept stable across reapplications).
 * @returns {{tabs: Array, activeId: string|null, added: object|null, replaced: string|null}}
 */
export function openPathTabs(tabs, activeId, path, newTab = false, activate = true, id = newId()) {
  const existing = tabs.find((tab) => tab.path === path);
  if (existing) {
    return {
      tabs,
      activeId: activate ? existing.id : activeId,
      added: null,
      replaced: null,
    };
  }
  const current = tabs.find((tab) => tab.id === activeId);
  if (!newTab && current && current.kind === 'file') {
    return {
      tabs: tabs.map((tab) => (tab.id === current.id ? { ...tab, path } : tab)),
      activeId,
      added: null,
      replaced: current.id,
    };
  }
  const added = { id, kind: 'file', path };
  return {
    tabs: [...tabs, added],
    activeId: activate ? added.id : activeId,
    added,
    replaced: null,
  };
}

/**
 * Move a tab to an index without mutating the input list.
 * @param {Array} tabs - Current ordered tabs.
 * @param {string} id - ID of the tab to move.
 * @param {number} targetIndex - Destination index.
 * @returns {Array} Reordered tabs, or the original list when the ID or index is invalid.
 */
export function reorderTabs(tabs, id, targetIndex) {
  const sourceIndex = tabs.findIndex((tab) => tab.id === id);
  if (!Number.isInteger(targetIndex) || sourceIndex < 0) {
    return tabs;
  }
  const next = [...tabs];
  const [moved] = next.splice(sourceIndex, 1);
  const destination = Math.max(0, Math.min(targetIndex, next.length));
  if (sourceIndex === destination) {
    return tabs;
  }
  next.splice(destination, 0, moved);
  return next;
}

// Workspace tabs, persisted per vault.
/**
 * React hook for open-tab state, persistence, and vault-backed tab operations.
 * @param {string} vaultRoot - The root path of the vault to associate tabs with.
 * @param {boolean} [persist=true] - Whether to persist tabs in localStorage.
 * @returns {object} - An object containing the current tabs, active tab, and tab management functions.
 */
export function useTabs(vaultRoot, persist = true, onCloseFile = null) {
  const storageKey = vaultRoot ? `tabs:${vaultRoot}` : null;
  const loadKey = `${storageKey}:${persist}`;
  const previousVault = useRef(null);
  const [tabs, setTabs] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [loadedKey, setLoadedKey] = useState(null);
  const [error, setError] = useState(null);
  // Synchronous mirror of `tabs` so rapid successive openPath calls (pinned
  // restoration, URIs, MCP opens, repeated UI actions) cannot all observe a
  // stale closure array and append the same path more than once.
  const tabsRef = useRef(tabs);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  useEffect(() => {
    if (!persist || !storageKey) {
      if (previousVault.current !== storageKey) {
        setTabs([]);
        setActiveId(null);
      }
      previousVault.current = storageKey;
      setLoadedKey(loadKey);
      return;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved) {
        const restored = restoreTabs(saved);
        setTabs(restored.tabs);
        setActiveId(restored.activeId);
        if (restored.warning) {
          setError(restored.warning);
        }
      } else if (previousVault.current !== storageKey) {
        setTabs([]);
        setActiveId(null);
      }
    } catch (failure) {
      setTabs([]);
      setActiveId(null);
      setError(`Could not restore workspace tabs: ${failure.message}`);
    }
    previousVault.current = storageKey;
    setLoadedKey(loadKey);
  }, [storageKey, persist, loadKey]);

  useEffect(() => {
    if (persist && storageKey && loadedKey === loadKey) {
      try {
        localStorage.setItem(storageKey, JSON.stringify({ tabs, activeId }));
      } catch (failure) {
        setError(`Could not save workspace tabs: ${failure.message}`);
      }
    }
  }, [tabs, activeId, storageKey, loadedKey, loadKey, persist]);

  useEffect(() => {
    if (activeId && !tabs.some((tab) => tab.id === activeId)) {
      setActiveId(tabs[0]?.id || null);
    }
  }, [tabs, activeId]);

  const activeTab = tabs.find((t) => t.id === activeId) || null;

  const openPath = useCallback(
    (path, newTab = false, activate = true) => {
      const currentTabs = tabsRef.current;
      const existing = currentTabs.find((t) => t.path === path);
      if (
        (activate || (!existing && !newTab)) &&
        existing?.id !== activeId &&
        !flushPendingEdits()
      ) {
        return undefined;
      }
      const result = openPathTabs(currentTabs, activeId, path, newTab, activate);
      // Update the mirror synchronously so another call in the same tick sees
      // the tab we just created or replaced.
      tabsRef.current = result.tabs;
      if (result.added || result.replaced) {
        setTabs((prev) => {
          // Safety net: never append a path already present in committed state.
          if (prev.some((t) => t.path === path)) {
            return prev;
          }
          return openPathTabs(prev, activeId, path, newTab, activate, result.added?.id).tabs;
        });
      }
      if (result.activeId !== activeId) {
        setActiveId(result.activeId);
      }
      return undefined;
    },
    [activeId]
  );

  const openGraph = useCallback(() => {
    const existing = tabs.find((t) => t.kind === 'graph');
    if (existing?.id !== activeId && !flushPendingEdits()) {
      return undefined;
    }
    if (existing) {
      return setActiveId(existing.id);
    }
    const tab = { id: newId(), kind: 'graph' };
    setTabs((prev) => [...prev, tab]);
    setActiveId(tab.id);
    return undefined;
  }, [tabs, activeId]);

  const close = useCallback(
    (id) => {
      if (id === activeId && !flushPendingEdits()) {
        return;
      }
      const i = tabs.findIndex((t) => t.id === id);
      const closing = tabs[i];
      if (closing?.kind === 'file') {
        onCloseFile?.(closing.path);
      }
      const next = tabs.filter((t) => t.id !== id);
      setTabs((prev) => prev.filter((t) => t.id !== id));
      playUiSound('close');
      if (id === activeId) {
        setActiveId(next[Math.min(i, next.length - 1)]?.id || null);
      }
    },
    [tabs, activeId, onCloseFile]
  );

  const renamePath = useCallback((from, to) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.path && (t.path === from || t.path.startsWith(from + '/'))
          ? { ...t, path: to + t.path.slice(from.length) }
          : t
      )
    );
  }, []);

  const removePath = useCallback((path) => {
    setTabs((prev) =>
      prev.filter((t) => !(t.path && (t.path === path || t.path.startsWith(path + '/'))))
    );
  }, []);

  // Drop tabs whose files vanished (e.g. deleted outside the app).
  const prune = useCallback((existing) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.kind !== 'file' || existing.has(t.path));
      return next.length === prev.length ? prev : next;
    });
  }, []);

  /**
   * Keep the selected tab open and close all other tabs.
   * @param {string} id - The ID of the tab to keep open.
   * @returns {void}
   */
  const closeOthers = (id) => {
    if (id !== activeId && !flushPendingEdits()) {
      return;
    }
    for (const tab of tabs) {
      if (tab.id !== id && tab.kind === 'file') {
        onCloseFile?.(tab.path);
      }
    }
    setTabs((prev) => prev.filter((t) => t.id === id));
    setActiveId(id);
  };

  /**
   * Close several tabs at once.
   * @param {string[]} ids - IDs of the tabs to close.
   * @returns {void}
   */
  const closeMany = useCallback(
    (ids) => {
      const closing = new Set(ids);
      if (!closing.size) {
        return;
      }
      if (closing.has(activeId) && !flushPendingEdits()) {
        return;
      }
      for (const tab of tabs) {
        if (closing.has(tab.id) && tab.kind === 'file') {
          onCloseFile?.(tab.path);
        }
      }
      const next = tabs.filter((tab) => !closing.has(tab.id));
      setTabs(next);
      playUiSound('close');
      if (closing.has(activeId)) {
        setActiveId(next[0]?.id || null);
      }
    },
    [tabs, activeId, onCloseFile]
  );
  const reorder = useCallback((id, targetIndex) => {
    setTabs((previous) => reorderTabs(previous, id, targetIndex));
  }, []);
  const updateTab = useCallback((id, metadata) => {
    const next = patchTabMetadata(tabsRef.current, id, metadata);
    if (next === tabsRef.current) {
      return;
    }
    tabsRef.current = next;
    setTabs((previous) => patchTabMetadata(previous, id, metadata));
  }, []);
  const clearError = useCallback(() => setError(null), []);
  return {
    tabs,
    activeTab,
    activeId,
    setActiveId: (id) => {
      if (id === activeId || flushPendingEdits()) {
        setActiveId(id);
      }
    },
    openPath,
    openGraph,
    close,
    closeOthers,
    closeMany,
    renamePath,
    removePath,
    prune,
    reorder,
    updateTab,
    error,
    clearError,
  };
}
