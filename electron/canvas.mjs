const NODE_TYPES = new Set(['text', 'file', 'link', 'group']);
const SIDES = new Set(['top', 'right', 'bottom', 'left']);
const ENDS = new Set(['none', 'arrow']);
const BACKGROUND_STYLES = new Set(['cover', 'ratio', 'repeat']);

export const EMPTY_CANVAS = `${JSON.stringify({ nodes: [], edges: [] }, null, 2)}\n`;

/** 
 * Generate a fresh node or edge identifier.
 * This identifier is suitable for use as a unique ID for nodes and edges within the canvas.
 * @returns {string} 
 */
export function createCanvasId() {
  return (
    globalThis.crypto?.randomUUID?.() ||
    `canvas-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  );
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireString(value, label) {
  if (typeof value !== 'string') {
    throw new Error(`${label} must be a string.`);
  }
}

function validateColor(value, label) {
  if (value === undefined) {
    return;
  }
  requireString(value, label);
  if (!/^(?:[1-6]|#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8})$/i.test(value)) {
    throw new Error(`${label} must be a preset color (1–6) or a hex color.`);
  }
}

/** Validate a Canvas object while retaining unknown fields. @returns {object} */
function validateCanvasObject(canvas) {
  if (!isRecord(canvas)) {
    throw new Error('Canvas JSON must be an object.');
  }
  const nodes = canvas.nodes === undefined ? [] : canvas.nodes;
  const edges = canvas.edges === undefined ? [] : canvas.edges;
  if (!Array.isArray(nodes) || !Array.isArray(edges)) {
    throw new Error('Canvas nodes and edges must be arrays.');
  }
  // An empty subpath means "no subpath"; drop it instead of rejecting the file node.
  const normalizedNodes = nodes.map((node) =>
    isRecord(node) && node.type === 'file' && node.subpath === ''
      ? Object.fromEntries(Object.entries(node).filter(([key]) => key !== 'subpath'))
      : node
  );

  const ids = new Set();
  const nodeIds = new Set();
  for (const [index, node] of normalizedNodes.entries()) {
    const label = `Node ${index + 1}`;
    if (!isRecord(node)) {
      throw new Error(`${label} must be an object.`);
    }
    requireString(node.id, `${label} id`);
    if (!node.id.trim() || ids.has(node.id)) {
      throw new Error(`${label} id must be unique and non-empty.`);
    }
    ids.add(node.id);
    nodeIds.add(node.id);
    if (!NODE_TYPES.has(node.type)) {
      throw new Error(`${label} has an unsupported type.`);
    }
    for (const key of ['x', 'y', 'width', 'height']) {
      if (!Number.isSafeInteger(node[key])) {
        throw new Error(`${label} ${key} must be an integer.`);
      }
    }
    if (node.width <= 0 || node.height <= 0) {
      throw new Error(`${label} dimensions must be positive.`);
    }
    validateColor(node.color, `${label} color`);
    if (node.type === 'text') {
      requireString(node.text, `${label} text`);
    }
    if (node.type === 'file') {
      requireString(node.file, `${label} file`);
      if (
        node.subpath !== undefined &&
        (typeof node.subpath !== 'string' || !node.subpath.startsWith('#'))
      ) {
        throw new Error(`${label} subpath must start with #.`);
      }
    }
    if (node.type === 'link') {
      requireString(node.url, `${label} url`);
    }
    if (node.type === 'group') {
      if (node.label !== undefined) {
        requireString(node.label, `${label} label`);
      }
      if (node.background !== undefined) {
        requireString(node.background, `${label} background`);
      }
      if (
        node.backgroundStyle !== undefined &&
        (typeof node.backgroundStyle !== 'string' || !BACKGROUND_STYLES.has(node.backgroundStyle))
      ) {
        throw new Error(`${label} backgroundStyle is invalid.`);
      }
    }
  }

  for (const [index, edge] of edges.entries()) {
    const label = `Edge ${index + 1}`;
    if (!isRecord(edge)) {
      throw new Error(`${label} must be an object.`);
    }
    requireString(edge.id, `${label} id`);
    if (!edge.id.trim() || ids.has(edge.id)) {
      throw new Error(`${label} id must be unique and non-empty.`);
    }
    ids.add(edge.id);
    requireString(edge.fromNode, `${label} fromNode`);
    requireString(edge.toNode, `${label} toNode`);
    if (!nodeIds.has(edge.fromNode)) {
      throw new Error(`${label} references an unknown fromNode "${edge.fromNode}".`);
    }
    if (!nodeIds.has(edge.toNode)) {
      throw new Error(`${label} references an unknown toNode "${edge.toNode}".`);
    }
    for (const key of ['fromSide', 'toSide']) {
      if (edge[key] !== undefined && (typeof edge[key] !== 'string' || !SIDES.has(edge[key]))) {
        throw new Error(`${label} ${key} is invalid.`);
      }
    }
    for (const key of ['fromEnd', 'toEnd']) {
      if (edge[key] !== undefined && (typeof edge[key] !== 'string' || !ENDS.has(edge[key]))) {
        throw new Error(`${label} ${key} is invalid.`);
      }
    }
    validateColor(edge.color, `${label} color`);
    if (edge.label !== undefined) {
      requireString(edge.label, `${label} label`);
    }
  }
  return { ...canvas, nodes: normalizedNodes, edges };
}

/** Parse and validate JSON Canvas 1.0 text while retaining unknown fields. @returns {object} */
export function parseCanvas(content) {
  if (typeof content !== 'string') {
    throw new Error('Canvas content must be JSON text.');
  }
  let canvas;
  try {
    canvas = JSON.parse(content);
  } catch (error) {
    throw new Error(`Invalid Canvas JSON: ${error.message}`);
  }
  return validateCanvasObject(canvas);
}

/** Validate and pretty-print Canvas data, ending with a newline. @returns {string} */
export function serializeCanvas(canvas) {
  return `${JSON.stringify(validateCanvasObject(canvas), null, 2)}\n`;
}

/** Create a text/file/link/group node at a default grid position. @returns {object} */
export function createCanvasNode(type, index, id = createCanvasId()) {
  if (!NODE_TYPES.has(type)) {
    throw new Error(`Unsupported Canvas node type: ${type}`);
  }
  const node = {
    id,
    type,
    x: 80 + (index % 4) * 320,
    y: 80 + Math.floor(index / 4) * 240,
    width: type === 'group' ? 360 : 280,
    height: type === 'group' ? 240 : 180,
  };
  if (type === 'text') {
    node.text = '';
  }
  if (type === 'file') {
    node.file = '';
  }
  if (type === 'link') {
    node.url = '';
  }
  if (type === 'group') {
    node.label = 'Group';
  }
  return node;
}

/** Create a supports/answers/contradicts JSON Canvas edge. @returns {object} */
export function createArgumentEdge(fromNode, toNode, relation, id = createCanvasId()) {
  const relations = {
    supports: { label: 'Supports', color: '4' },
    answers: { label: 'Answers', color: '2' },
    contradicts: { label: 'Contradicts', color: '1' },
  };
  if (!Object.hasOwn(relations, relation)) {
    throw new Error(`Unsupported argument relation: ${relation}`);
  }
  const details = relations[relation];
  return {
    id,
    fromNode,
    toNode,
    fromSide: 'right',
    toSide: 'left',
    toEnd: 'arrow',
    ...details,
  };
}

/** Return IDs of nodes fully contained in the specified group's bounds. @returns {string[]} */
export function canvasGroupMembers(nodes, groupId) {
  const group = nodes.find((node) => node.id === groupId && node.type === 'group');
  if (!group) {
    return [];
  }
  return nodes
    .filter(
      (node) =>
        node.id !== groupId &&
        node.x >= group.x &&
        node.y >= group.y &&
        node.x + node.width <= group.x + group.width &&
        node.y + node.height <= group.y + group.height
    )
    .map((node) => node.id);
}

/** Return new Canvas data translating only the listed nodes; does not mutate input. @returns {object} */
export function moveCanvasNodes(canvas, ids, dx, dy) {
  const moving = new Set(ids);
  return {
    ...canvas,
    nodes: canvas.nodes.map((node) =>
      moving.has(node.id) ? { ...node, x: node.x + dx, y: node.y + dy } : node
    ),
  };
}

/** Return nodes whose bounds intersect a world-space view. @returns {object[]} */
export function canvasVisibleNodes(nodes, view, padding = 0) {
  const left = view.left - padding;
  const top = view.top - padding;
  const right = view.right + padding;
  const bottom = view.bottom + padding;
  return nodes.filter(
    (node) =>
      node.x <= right &&
      node.x + node.width >= left &&
      node.y <= bottom &&
      node.y + node.height >= top
  );
}

/** Return link/file nodes whose target the resolver cannot resolve. @returns {{id:string,type:string,value:string}[]} */
export function canvasInvalidLinks(canvas, resolve) {
  if (typeof resolve !== 'function') {
    throw new Error('Link resolver must be a function.');
  }
  const issues = [];
  for (const node of canvas.nodes) {
    const value = node.type === 'link' ? node.url : node.type === 'file' ? node.file : null;
    if (value && !resolve(value)) {
      issues.push({ id: node.id, type: node.type, value });
    }
  }
  return issues;
}

/** Match filenames case-insensitively, prefix-first, bounded by limit. @returns {string[]} */
export function suggestCanvasFiles(paths, query, limit = 20) {
  const text = query.trim().toLocaleLowerCase();
  return paths
    .filter((path) => path.split(/[\\/]/).at(-1).toLocaleLowerCase().includes(text))
    .sort((a, b) => {
      const rank = (path) =>
        path.split(/[\\/]/).at(-1).toLocaleLowerCase().startsWith(text) ? 0 : 1;
      return rank(a) - rank(b) || a.localeCompare(b);
    })
    .slice(0, limit);
}
