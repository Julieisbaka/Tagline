import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Compute the next index for linear keyboard navigation.
 * @param {number} currentIndex
 * @param {string} key
 * @param {number} count
 * @param {{ loop?: boolean }} [options]
 * @returns {number} Target index, or -1 if the key is not handled or list is empty.
 */
export function nextRovingIndex(currentIndex, key, count, { loop = false } = {}) {
  if (count <= 0) {
    return -1;
  }
  const index = currentIndex >= 0 && currentIndex < count ? currentIndex : 0;
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return count - 1;
  }
  if (key === 'ArrowDown') {
    if (index + 1 < count) {
      return index + 1;
    }
    return loop ? 0 : count - 1;
  }
  if (key === 'ArrowUp') {
    if (index - 1 >= 0) {
      return index - 1;
    }
    return loop ? count - 1 : 0;
  }
  return -1;
}

/**
 * Resolve which item id should hold the active tab stop (tabIndex={0}).
 * @param {string[]} ids
 * @param {string | null} focusedId
 * @param {string | null} [preferredId]
 * @returns {string | null}
 */
export function resolveTabStopId(ids, focusedId, preferredId = null) {
  if (!ids.length) {
    return null;
  }
  if (focusedId != null && ids.includes(focusedId)) {
    return focusedId;
  }
  if (preferredId != null && ids.includes(preferredId)) {
    return preferredId;
  }
  return ids[0];
}

/**
 * Flatten currently visible tree nodes into an ordered list with parent metadata.
 * @param {object[]} tree
 * @param {Set<string>} expanded
 * @param {string | null} [parentPath]
 * @param {number} [depth]
 * @returns {Array<{ node: object, path: string, parentPath: string | null, isFolder: boolean, hasChildren: boolean, isExpanded: boolean, depth: number }>}
 */
export function flattenVisibleTree(tree, expanded, parentPath = null, depth = 0) {
  const entries = [];
  for (const node of tree || []) {
    const isFolder = node.type === 'folder';
    const children = isFolder && Array.isArray(node.children) ? node.children : [];
    const isExpanded = isFolder && expanded.has(node.path);
    entries.push({
      node,
      path: node.path,
      parentPath,
      isFolder,
      hasChildren: children.length > 0,
      isExpanded,
      depth,
    });
    if (isFolder && isExpanded && children.length > 0) {
      entries.push(...flattenVisibleTree(children, expanded, node.path, depth + 1));
    }
  }
  return entries;
}

/**
 * Resolve a WAI-ARIA Tree View keyboard action for the currently focused tree item.
 * @param {Array<{ node: object, path: string, parentPath: string | null, isFolder: boolean, hasChildren: boolean, isExpanded: boolean }>} entries
 * @param {string} currentPath
 * @param {string} key
 * @param {{ shiftKey?: boolean }} [modifiers]
 * @returns {{ type: 'focus' | 'expand' | 'collapse' | 'activate' | 'contextmenu', path: string } | null}
 */
export function resolveTreeKeyAction(entries, currentPath, key, { shiftKey = false } = {}) {
  const index = entries.findIndex((entry) => entry.path === currentPath);
  if (index === -1) {
    return null;
  }
  const current = entries[index];

  if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
    const nextIndex = nextRovingIndex(index, key, entries.length);
    if (nextIndex === -1) {
      return null;
    }
    return { type: 'focus', path: entries[nextIndex].path };
  }

  if (key === 'ArrowRight') {
    if (!current.isFolder) {
      return null;
    }
    if (!current.isExpanded) {
      return { type: 'expand', path: current.path };
    }
    if (current.hasChildren && entries[index + 1]?.parentPath === current.path) {
      return { type: 'focus', path: entries[index + 1].path };
    }
    return null;
  }

  if (key === 'ArrowLeft') {
    if (current.isFolder && current.isExpanded) {
      return { type: 'collapse', path: current.path };
    }
    if (current.parentPath != null) {
      return { type: 'focus', path: current.parentPath };
    }
    return null;
  }

  if (key === 'Enter' || key === ' ') {
    return { type: 'activate', path: current.path };
  }

  if (key === 'ContextMenu' || (key === 'F10' && shiftKey)) {
    return { type: 'contextmenu', path: current.path };
  }

  return null;
}

/**
 * Shared roving-tabindex and ArrowUp/ArrowDown/Home/End keyboard navigation hook
 * for linear lists and tree views.
 * @param {{ ids: string[], preferredId?: string | null, loop?: boolean, roving?: boolean }} options
 */
export function useRovingTabIndex({ ids, preferredId = null, loop = false, roving = true }) {
  const [focusedId, setFocusedId] = useState(null);
  const itemRefs = useRef(new Map());
  const pendingFocusId = useRef(null);

  const tabStopId = resolveTabStopId(ids, focusedId, preferredId);

  // When preferredId changes while focus is outside this list, reset focusedId
  // so tabbing back into the list lands on the active/preferred item.
  useEffect(() => {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    let isInside = false;
    if (active) {
      for (const element of itemRefs.current.values()) {
        if (element === active) {
          isInside = true;
          break;
        }
      }
    }
    if (!isInside) {
      setFocusedId(null);
    }
  }, [preferredId]);

  useEffect(() => {
    if (pendingFocusId.current == null) {
      return;
    }
    const target = itemRefs.current.get(pendingFocusId.current);
    if (target) {
      pendingFocusId.current = null;
      target.focus();
    }
  });

  const registerItem = useCallback(
    (id) => (element) => {
      if (element) {
        itemRefs.current.set(id, element);
      } else {
        itemRefs.current.delete(id);
      }
    },
    []
  );

  const focusId = useCallback((id) => {
    if (id == null) {
      return;
    }
    setFocusedId(id);
    const element = itemRefs.current.get(id);
    if (element) {
      pendingFocusId.current = null;
      element.focus();
    } else {
      pendingFocusId.current = id;
    }
  }, []);

  const handleKeyDown = useCallback(
    (event, currentId) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)
      ) {
        return false;
      }
      const currentIndex = ids.indexOf(currentId);
      const targetIndex = nextRovingIndex(currentIndex, event.key, ids.length, { loop });
      if (targetIndex === -1) {
        return false;
      }
      event.preventDefault();
      focusId(ids[targetIndex]);
      return true;
    },
    [ids, loop, focusId]
  );

  const getItemProps = useCallback(
    (id, extraOnKeyDown) => ({
      ref: registerItem(id),
      ...(roving ? { tabIndex: id === tabStopId ? 0 : -1 } : {}),
      onFocus: () => setFocusedId(id),
      onKeyDown: (event) => {
        if (extraOnKeyDown) {
          extraOnKeyDown(event);
          if (event.defaultPrevented) {
            return;
          }
        }
        handleKeyDown(event, id);
      },
    }),
    [registerItem, roving, tabStopId, handleKeyDown]
  );

  return {
    tabStopId,
    focusedId,
    setFocusedId,
    focusId,
    registerItem,
    handleKeyDown,
    getItemProps,
  };
}
