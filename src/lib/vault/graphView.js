import { displayName, isDocument } from './vault.js';

export const ZOOM_MIN = 0.2;
export const ZOOM_MAX = 4;
export const ZOOM_STEP = 1.2;
export const PAN_STEP = 48;

export const NODE_CATEGORIES = {
  aff: {
    category: 'aff',
    color: '--aff',
    shape: 'triangle',
    symbol: '▲',
    tagLabel: '#aff',
    categoryLabel: 'Affirmative',
  },
  neg: {
    category: 'neg',
    color: '--neg',
    shape: 'square',
    symbol: '■',
    tagLabel: '#neg',
    categoryLabel: 'Negative',
  },
  opponent: {
    category: 'opponent',
    color: '--warning',
    shape: 'diamond',
    symbol: '◆',
    tagLabel: '#opponent',
    categoryLabel: 'Opponent',
  },
  default: {
    category: 'default',
    color: '--text-muted',
    shape: 'circle',
    symbol: '●',
    tagLabel: 'Note',
    categoryLabel: 'Note',
  },
};

export function nodeCategory(tags = []) {
  if (tags.includes('aff')) {
    return 'aff';
  }
  if (tags.includes('neg')) {
    return 'neg';
  }
  if (tags.includes('opponent')) {
    return 'opponent';
  }
  return 'default';
}

export function nodeColor(tags = []) {
  return NODE_CATEGORIES[nodeCategory(tags)].color;
}

export function buildGraph(index, activePath, local, showOrphans) {
  const docs = index.paths.filter(isDocument);
  const tagsOf = {};
  for (const [tag, ps] of Object.entries(index.tags)) {
    for (const p of ps) {
      (tagsOf[p] ||= []).push(tag);
    }
  }
  let edges = [];
  for (const [src, targets] of Object.entries(index.links)) {
    for (const t of targets) {
      if (t !== src) {
        edges.push([src, t]);
      }
    }
  }
  let include = new Set(docs);
  if (local && activePath) {
    include = new Set([activePath]);
    for (const [a, b] of edges) {
      if (a === activePath) {
        include.add(b);
      }
      if (b === activePath) {
        include.add(a);
      }
    }
  } else if (!showOrphans) {
    include = new Set(edges.flat().filter((p) => docs.includes(p)));
  }
  edges = edges.filter(([a, b]) => include.has(a) && include.has(b));
  const degree = {};
  for (const [a, b] of edges) {
    degree[a] = (degree[a] || 0) + 1;
    degree[b] = (degree[b] || 0) + 1;
  }
  const nodes = [...include]
    .filter((p) => docs.includes(p))
    .map((p) => {
      const category = nodeCategory(tagsOf[p] || []);
      const meta = NODE_CATEGORIES[category];
      const links = degree[p] || 0;
      return {
        id: p,
        label: displayName(p),
        r: 4 + Math.sqrt(links) * 2.5,
        category,
        color: meta.color,
        shape: meta.shape,
        degree: links,
      };
    });
  return { nodes, edges };
}

export function clampZoom(k) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, k));
}

export function applyGraphViewAction(view, action) {
  const current = { x: view.x, y: view.y, k: view.k };
  switch (action) {
    case 'zoom-in': {
      const k = clampZoom(current.k * ZOOM_STEP);
      if (k === current.k) {
        return { next: current, changed: false };
      }
      return {
        next: { x: (current.x * k) / current.k, y: (current.y * k) / current.k, k },
        changed: true,
      };
    }
    case 'zoom-out': {
      const k = clampZoom(current.k / ZOOM_STEP);
      if (k === current.k) {
        return { next: current, changed: false };
      }
      return {
        next: { x: (current.x * k) / current.k, y: (current.y * k) / current.k, k },
        changed: true,
      };
    }
    case 'pan-up':
      return { next: { ...current, y: current.y + PAN_STEP }, changed: true };
    case 'pan-down':
      return { next: { ...current, y: current.y - PAN_STEP }, changed: true };
    case 'pan-left':
      return { next: { ...current, x: current.x + PAN_STEP }, changed: true };
    case 'pan-right':
      return { next: { ...current, x: current.x - PAN_STEP }, changed: true };
    case 'reset': {
      const changed = current.x !== 0 || current.y !== 0 || current.k !== 1;
      return { next: { x: 0, y: 0, k: 1 }, changed };
    }
    default:
      return { next: current, changed: false };
  }
}

export function drawNodeShape(ctx, shape, x, y, r) {
  ctx.beginPath();
  if (shape === 'triangle') {
    ctx.moveTo(x, y - r * 1.25);
    ctx.lineTo(x + r * 1.15, y + r * 0.95);
    ctx.lineTo(x - r * 1.15, y + r * 0.95);
    ctx.closePath();
    return;
  }
  if (shape === 'square') {
    const s = r * 0.95;
    ctx.rect(x - s, y - s, s * 2, s * 2);
    return;
  }
  if (shape === 'diamond') {
    const d = r * 1.25;
    ctx.moveTo(x, y - d);
    ctx.lineTo(x + d, y);
    ctx.lineTo(x, y + d);
    ctx.lineTo(x - d, y);
    ctx.closePath();
    return;
  }
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

export function drawFocusRing(ctx, x, y, r, viewK, strokeStyle) {
  const scale = Math.max(viewK, 0.7);
  const ringR = r + 3.5 / scale;
  ctx.save();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = 2 / scale;
  ctx.beginPath();
  ctx.ellipse(x, y, ringR, ringR, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

export function formatGraphAriaLabel(
  nodeCount,
  linkCount,
  t = (s, v = {}) => s.replace(/\{(\w+)\}/g, (m, k) => (v[k] === undefined ? m : String(v[k])))
) {
  const nodesText = nodeCount === 1 ? t('1 node') : t('{count} nodes', { count: nodeCount });
  const linksText = linkCount === 1 ? t('1 link') : t('{count} links', { count: linkCount });
  return t('Vault graph with {nodes} and {links}', { nodes: nodesText, links: linksText });
}

export function graphShortcutAction(event) {
  if (!event || event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }
  const target = event.target;
  const tag = target?.tagName?.toUpperCase();
  if (
    target?.isContentEditable ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    (tag === 'INPUT' && !['checkbox', 'radio', 'button'].includes(target.type))
  ) {
    return null;
  }
  switch (event.key) {
    case '+':
    case '=':
      return 'zoom-in';
    case '-':
    case '_':
      return 'zoom-out';
    case '0':
      return 'reset';
    case 'ArrowUp':
      return 'pan-up';
    case 'ArrowDown':
      return 'pan-down';
    case 'ArrowLeft':
      return 'pan-left';
    case 'ArrowRight':
      return 'pan-right';
    default:
      return null;
  }
}
