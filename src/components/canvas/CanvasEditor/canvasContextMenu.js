import { createCanvasId, resolveCanvasLink } from '../../../lib/canvas/canvas.js';
import { resolveLink } from '../../../lib/vault/vault.js';

export default function openCanvasContextMenu(
  {
    canvas,
    path,
    extensions,
    paths,
    onOpenFile,
    onOpenUrl,
    update,
    addNode,
    removeNode,
    removeEdge,
    onEditSource,
    t,
    setConnectionStart,
    setConnecting,
    setSelectedNode,
    setSelectedEdge,
    setMenu,
  },
  event,
  nodeId,
  edgeId,
  position
) {
  event.preventDefault?.();
  event.stopPropagation?.();
  const targetNode = canvas.nodes.find((item) => item.id === nodeId);
  const targetEdge = canvas.edges.find((item) => item.id === edgeId);
  const contributed =
    extensions?.contextMenuItems('canvas', {
      path,
      selection: targetNode
        ? { type: 'node', id: targetNode.id }
        : targetEdge
          ? { type: 'edge', id: targetEdge.id }
          : null,
      uri: `tagline://note/${encodeURIComponent(path)}`,
    }) || [];
  const items = targetNode
    ? [
        ...(targetNode.type === 'file'
          ? [
              {
                label: t('Open file'),
                disabled: !resolveLink(targetNode.file, paths),
                run: () => onOpenFile(resolveLink(targetNode.file, paths), targetNode.subpath),
              },
            ]
          : []),
        ...(targetNode.type === 'link'
          ? [
              {
                label: t('Open link'),
                disabled: !resolveCanvasLink(targetNode.url, paths, path),
                run: () => {
                  const link = resolveCanvasLink(targetNode.url, paths, path);
                  if (link.type === 'file') {
                    onOpenFile(link.path, link.heading ? `#${link.heading}` : undefined);
                  } else {
                    onOpenUrl(link.url);
                  }
                },
              },
            ]
          : []),
        ...(targetNode.type !== 'group'
          ? [
              {
                label: t('Duplicate node'),
                run: () => {
                  const id = createCanvasId();
                  update((current) => {
                    const node = current.nodes.find((item) => item.id === targetNode.id);
                    if (!node) {
                      return current;
                    }
                    const copy = { ...node, id, x: node.x + 32, y: node.y + 32 };
                    return { ...current, nodes: [...current.nodes, copy] };
                  });
                  setSelectedNode(id);
                },
              },
              { label: t('Group node'), run: () => addNode('group', undefined, targetNode) },
            ]
          : []),
        {
          label: t('Connect nodes'),
          command: 'canvas-connect',
          run: () => {
            setConnectionStart(targetNode.id);
            setConnecting(true);
          },
        },
        {
          label: t('Delete node'),
          command: 'canvas-delete',
          danger: true,
          run: () => removeNode(targetNode.id),
        },
      ]
    : targetEdge
      ? [
          {
            label: t('Reverse connection'),
            run: () =>
              update((current) => ({
                ...current,
                edges: current.edges.map((item) =>
                  item.id === targetEdge.id
                    ? {
                        ...item,
                        fromNode: item.toNode,
                        toNode: item.fromNode,
                        fromSide: item.toSide || 'left',
                        toSide: item.fromSide || 'right',
                        fromEnd: item.toEnd || 'arrow',
                        toEnd: item.fromEnd || 'none',
                      }
                    : item
                ),
              })),
          },
          {
            label: t('Delete connection'),
            command: 'canvas-delete',
            danger: true,
            run: () => removeEdge(targetEdge.id),
          },
        ]
      : ['text', 'file', 'link', 'group'].map((type) => ({
          label: t('Add {type}', { type: t(type) }),
          command: `canvas-add-${type}`,
          run: () => addNode(type, position, null),
        }));
  setSelectedNode(targetNode?.id || null);
  setSelectedEdge(targetEdge?.id || null);
  setMenu({
    x: event.clientX,
    y: event.clientY,
    items: [
      ...items,
      { label: t('Open JSON source'), run: onEditSource },
      ...(contributed.length ? [{ separator: true }, ...contributed] : []),
    ],
  });
}
