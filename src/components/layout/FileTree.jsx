import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n/i18n.js';
import { readStoredJson } from '../../lib/shared/storedJson.js';
import {
  flattenVisibleTree,
  resolveTreeKeyAction,
  useRovingTabIndex,
} from '../../lib/ui/useRovingTabIndex.js';
import { displayName, isCanvas, isFlow } from '../../lib/vault/vault.js';
import Icon from '../Icon.jsx';

function TreeNode({
  node,
  depth,
  index,
  siblingCount,
  activePath,
  expanded,
  toggle,
  onOpen,
  onContext,
  onDropMove,
  hideFlowExtension,
  pinnedPaths,
  getItemProps,
  onTreeKeyDown,
}) {
  const { t } = useI18n();
  const isFolder = node.type === 'folder';
  const open = expanded.has(node.path);
  const hasChildren = isFolder && Array.isArray(node.children) && node.children.length > 0;
  const [dragOver, setDragOver] = useState(false);

  const dropProps = isFolder
    ? {
        onDragOver: (e) => {
          e.preventDefault();
          setDragOver(true);
        },
        onDragLeave: () => setDragOver(false),
        onDrop: (e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(false);
          const from = e.dataTransfer.getData('text/vault-path');
          if (from) {
            onDropMove(from, node.path);
          }
        },
      }
    : {};

  const itemProps = getItemProps(node.path, (e) => onTreeKeyDown(e, node));

  return (
    <Fragment>
      <div
        {...itemProps}
        role='treeitem'
        aria-expanded={isFolder ? open : undefined}
        aria-selected={activePath === node.path}
        aria-level={depth + 1}
        aria-setsize={siblingCount}
        aria-posinset={index + 1}
        className={`tree-item${activePath === node.path ? ' active' : ''}${dragOver ? ' drag-over' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        data-tree-path={node.path}
        draggable
        onDragStart={(e) => e.dataTransfer.setData('text/vault-path', node.path)}
        onClick={(e) => (isFolder ? toggle(node.path) : onOpen(node.path, e.ctrlKey || e.metaKey))}
        onContextMenu={(e) => {
          e.preventDefault();
          onContext(e, node);
        }}
        title={node.path}
        {...dropProps}
      >
        {isFolder ? (
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
        ) : (
          <Icon
            name={isFlow(node.path) ? 'flow' : isCanvas(node.path) ? 'canvas' : 'file'}
            size={12}
          />
        )}
        <span className='tree-label'>
          {isFolder ? node.name : displayName(node.path, hideFlowExtension)}
        </span>
        {pinnedPaths.has(node.path) && (
          <span className='tree-pin' title={t('Pinned')} aria-label={t('Pinned')} role='img'>
            <Icon name='pin' size={10} />
          </span>
        )}
      </div>
      {hasChildren && open && (
        <div role='group' aria-label={node.name}>
          {node.children.map((c, childIndex) => (
            <TreeNode
              key={c.path}
              node={c}
              depth={depth + 1}
              index={childIndex}
              siblingCount={node.children.length}
              activePath={activePath}
              expanded={expanded}
              toggle={toggle}
              onOpen={onOpen}
              onContext={onContext}
              onDropMove={onDropMove}
              hideFlowExtension={hideFlowExtension}
              pinnedPaths={pinnedPaths}
              getItemProps={getItemProps}
              onTreeKeyDown={onTreeKeyDown}
            />
          ))}
        </div>
      )}
    </Fragment>
  );
}

export default function FileTree({
  tree,
  activePath,
  onOpen,
  onContext,
  onDropMove,
  revealPath,
  hideFlowExtension = true,
  pinnedPaths = [],
}) {
  const { t } = useI18n();
  const treeRef = useRef(null);
  const pinnedSet = useMemo(() => new Set(pinnedPaths), [pinnedPaths]);
  const [expanded, setExpanded] = useState(
    () =>
      new Set(
        readStoredJson(
          'expanded',
          [],
          (value) => Array.isArray(value) && value.every((path) => typeof path === 'string')
        )
      )
  );
  const setFolderExpanded = useCallback((p, shouldExpand) => {
    setExpanded((prev) => {
      const has = prev.has(p);
      if (shouldExpand === has) {
        return prev;
      }
      const next = new Set(prev);
      if (shouldExpand) {
        next.add(p);
      } else {
        next.delete(p);
      }
      localStorage.setItem('expanded', JSON.stringify([...next]));
      return next;
    });
  }, []);
  const toggle = useCallback((p) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(p) ? next.delete(p) : next.add(p);
      localStorage.setItem('expanded', JSON.stringify([...next]));
      return next;
    });
  }, []);

  const visibleEntries = useMemo(() => flattenVisibleTree(tree, expanded), [tree, expanded]);
  const visiblePaths = useMemo(() => visibleEntries.map((entry) => entry.path), [visibleEntries]);
  const { focusId, getItemProps } = useRovingTabIndex({
    ids: visiblePaths,
    preferredId: activePath,
  });

  const onTreeKeyDown = useCallback(
    (e, node) => {
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        return;
      }
      const action = resolveTreeKeyAction(visibleEntries, node.path, e.key, {
        shiftKey: e.shiftKey,
      });
      if (!action) {
        return;
      }
      e.preventDefault();
      if (action.type === 'focus') {
        focusId(action.path);
      } else if (action.type === 'expand') {
        setFolderExpanded(action.path, true);
      } else if (action.type === 'collapse') {
        setFolderExpanded(action.path, false);
      } else if (action.type === 'activate') {
        if (node.type === 'folder') {
          toggle(node.path);
        } else {
          onOpen(node.path, e.ctrlKey || e.metaKey);
        }
      } else if (action.type === 'contextmenu') {
        const rect = e.currentTarget?.getBoundingClientRect?.();
        const coords = rect
          ? {
              clientX: Math.round(rect.left + Math.min(rect.width / 2, 24)),
              clientY: Math.round(rect.bottom),
            }
          : { clientX: 0, clientY: 0 };
        onContext(coords, node);
      }
    },
    [visibleEntries, focusId, setFolderExpanded, toggle, onOpen, onContext]
  );

  useEffect(() => {
    if (!revealPath?.path) {
      return;
    }
    const parts = revealPath.path.split('/');
    setExpanded((previous) => {
      const next = new Set(previous);
      for (let i = 1; i <= parts.length; i++) {
        next.add(parts.slice(0, i).join('/'));
      }
      if (next.size === previous.size) {
        return previous;
      }
      localStorage.setItem('expanded', JSON.stringify([...next]));
      return next;
    });
    const frame = requestAnimationFrame(() => {
      const target = [...(treeRef.current?.querySelectorAll('.tree-item') || [])].find(
        (element) => element.dataset.treePath === revealPath.path
      );
      target?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [revealPath]);

  return (
    <div
      ref={treeRef}
      className='file-tree'
      role='tree'
      aria-label={t('File explorer')}
      onContextMenu={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          onContext(e, { type: 'folder', path: '', name: 'root' });
        }
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const from = e.dataTransfer.getData('text/vault-path');
        if (from) {
          onDropMove(from, '');
        }
      }}
    >
      {tree.map((n, index) => (
        <TreeNode
          key={n.path}
          node={n}
          depth={0}
          index={index}
          siblingCount={tree.length}
          activePath={activePath}
          expanded={expanded}
          toggle={toggle}
          onOpen={onOpen}
          onContext={onContext}
          onDropMove={onDropMove}
          hideFlowExtension={hideFlowExtension}
          pinnedPaths={pinnedSet}
          getItemProps={getItemProps}
          onTreeKeyDown={onTreeKeyDown}
        />
      ))}
      {tree.length === 0 && <div className='empty-hint'>{t('No files yet')}</div>}
    </div>
  );
}
