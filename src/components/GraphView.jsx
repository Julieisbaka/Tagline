import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n/i18n.js';
import {
  NODE_CATEGORIES,
  ZOOM_MAX,
  ZOOM_MIN,
  applyGraphViewAction,
  buildGraph,
  clampZoom,
  drawFocusRing,
  drawNodeShape,
  formatGraphAriaLabel,
  graphShortcutAction,
} from '../lib/vault/graphView.js';

export default function GraphView({ index, activePath, onOpen }) {
  const { t } = useI18n();
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const positionsRef = useRef(new Map());
  const viewRef = useRef({ x: 0, y: 0, k: 1 });
  const redrawRef = useRef(() => {});
  const focusedNodeRef = useRef(null);
  const [local, setLocal] = useState(false);
  const [showOrphans, setShowOrphans] = useState(true);
  const [showNodeList, setShowNodeList] = useState(false);
  const [focusedNodeId, setFocusedNodeId] = useState(null);
  const [statusMessage, setStatusMessage] = useState('');
  const nodeListId = useId();
  const live = useRef({});
  live.current = { onOpen, activePath };
  const localRoot = local ? activePath : null;
  const graph = useMemo(
    () => buildGraph(index, localRoot, !!localRoot, showOrphans),
    [index, localRoot, showOrphans]
  );
  const isEmpty = graph.nodes.length === 0;
  const canvasAriaLabel = useMemo(
    () => formatGraphAriaLabel(graph.nodes.length, graph.edges.length, t),
    [graph.nodes.length, graph.edges.length, t]
  );

  useEffect(() => {
    focusedNodeRef.current = focusedNodeId;
    redrawRef.current();
  }, [focusedNodeId]);

  useEffect(() => {
    redrawRef.current();
  }, [activePath]);

  const runViewAction = useCallback(
    (action) => {
      if (isEmpty) {
        setStatusMessage(t('Graph is empty.'));
        return;
      }
      const { next, changed } = applyGraphViewAction(viewRef.current, action);
      Object.assign(viewRef.current, next);
      if (changed) {
        redrawRef.current();
      }
      const pct = Math.round(next.k * 100);
      if (action === 'zoom-in' || action === 'zoom-out') {
        if (!changed && next.k >= ZOOM_MAX) {
          setStatusMessage(t('Maximum zoom ({percent}%)', { percent: pct }));
        } else if (!changed && next.k <= ZOOM_MIN) {
          setStatusMessage(t('Minimum zoom ({percent}%)', { percent: pct }));
        } else {
          setStatusMessage(t('Zoom {percent}%', { percent: pct }));
        }
      } else if (action === 'reset') {
        setStatusMessage(t('Graph view reset'));
      } else if (action === 'pan-up') {
        setStatusMessage(t('Panned up'));
      } else if (action === 'pan-down') {
        setStatusMessage(t('Panned down'));
      } else if (action === 'pan-left') {
        setStatusMessage(t('Panned left'));
      } else if (action === 'pan-right') {
        setStatusMessage(t('Panned right'));
      }
    },
    [isEmpty, t]
  );

  const onGraphKeyDown = useCallback(
    (e) => {
      const action = graphShortcutAction(e);
      if (!action) {
        return;
      }
      e.preventDefault();
      runViewAction(action);
    },
    [runViewAction]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    const ctx = canvas.getContext('2d');
    const pos = new Map();
    graph.nodes.forEach((n, i) => {
      const a = (i / Math.max(1, graph.nodes.length)) * Math.PI * 2;
      pos.set(
        n.id,
        positionsRef.current.get(n.id) || {
          x: Math.cos(a) * 150 + Math.random() * 10,
          y: Math.sin(a) * 150 + Math.random() * 10,
          vx: 0,
          vy: 0,
        }
      );
    });
    positionsRef.current = pos;
    const neighbors = new Map(graph.nodes.map((n) => [n.id, new Set()]));
    for (const [a, b] of graph.edges) {
      neighbors.get(a).add(b);
      neighbors.get(b).add(a);
    }

    const view = viewRef.current;
    let hover = null;
    let drag = null;
    let alpha = 1;
    let raf = 0;
    let running = false;
    let w = 0;
    let h = 0;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      w = wrap.clientWidth;
      h = wrap.clientHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(() => {
      resize();
      kick();
    });
    ro.observe(wrap);

    const toWorld = (cx, cy) => ({
      x: (cx - w / 2 - view.x) / view.k,
      y: (cy - h / 2 - view.y) / view.k,
    });
    const nodeAt = (cx, cy) => {
      const p = toWorld(cx, cy);
      return graph.nodes.find((n) => {
        const q = pos.get(n.id);
        return (q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= (n.r + 4) ** 2;
      });
    };

    const step = () => {
      const ns = graph.nodes;
      for (let i = 0; i < ns.length; i++) {
        const a = pos.get(ns[i].id);
        for (let j = i + 1; j < ns.length; j++) {
          const b = pos.get(ns[j].id);
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          const d2 = dx * dx + dy * dy || 0.01;
          const f = (900 / d2) * alpha;
          const d = Math.sqrt(d2);
          dx /= d;
          dy /= d;
          a.vx += dx * f;
          a.vy += dy * f;
          b.vx -= dx * f;
          b.vy -= dy * f;
        }
        a.vx -= a.x * 0.002 * alpha;
        a.vy -= a.y * 0.002 * alpha;
      }
      for (const [s, t] of graph.edges) {
        const a = pos.get(s);
        const b = pos.get(t);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = ((d - 90) / d) * 0.03 * alpha;
        a.vx += dx * f;
        a.vy += dy * f;
        b.vx -= dx * f;
        b.vy -= dy * f;
      }
      for (const n of ns) {
        const p = pos.get(n.id);
        if (drag && drag.node === n) {
          p.vx = 0;
          p.vy = 0;
          continue;
        }
        p.vx *= 0.6;
        p.vy *= 0.6;
        p.x += p.vx;
        p.y += p.vy;
      }
      alpha = Math.max(0.02, alpha * 0.995);
    };

    let colors;
    const readColors = () => {
      const styles = getComputedStyle(document.documentElement);
      colors = Object.fromEntries(
        ['--text', '--border', '--accent', '--aff', '--neg', '--warning', '--text-muted'].map(
          (key) => [key, styles.getPropertyValue(key).trim()]
        )
      );
    };
    readColors();
    const onThemeChange = () => {
      readColors();
      kick();
    };
    window.addEventListener('themechange', onThemeChange);
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = false;
    const updateMotion = () => {
      reducedMotion =
        motionPreference.matches || document.documentElement.classList.contains('reduce-motion');
    };
    updateMotion();
    const onMotionChange = () => {
      updateMotion();
      kick();
    };
    motionPreference.addEventListener('change', onMotionChange);
    window.addEventListener('accessibilitychange', onMotionChange);

    const draw = () => {
      running = false;
      if (!reducedMotion) {
        step();
      }
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.translate(w / 2 + view.x, h / 2 + view.y);
      ctx.scale(view.k, view.k);
      const focus = hover?.id || focusedNodeRef.current;
      for (const [s, t] of graph.edges) {
        const a = pos.get(s);
        const b = pos.get(t);
        const hot = focus && (s === focus || t === focus);
        ctx.strokeStyle = colors[hot ? '--accent' : '--border'];
        ctx.globalAlpha = focus && !hot ? 0.25 : 1;
        ctx.lineWidth = hot ? 1.6 / view.k : 1 / view.k;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      for (const n of graph.nodes) {
        const p = pos.get(n.id);
        const isActive = (n.path || n.id) === live.current.activePath;
        const isFocused = n.id === focusedNodeRef.current;
        const dim = focus && n.id !== focus && !neighbors.get(focus)?.has(n.id);
        ctx.globalAlpha = dim ? 0.25 : 1;
        ctx.fillStyle = colors[isActive ? '--accent' : n.color];
        drawNodeShape(ctx, n.shape, p.x, p.y, n.r);
        ctx.fill();
        if (isActive || isFocused) {
          drawFocusRing(ctx, p.x, p.y, n.r, view.k, colors['--text']);
        }
        if (view.k > 0.6 || n.id === focus) {
          ctx.fillStyle = colors['--text'];
          ctx.font = `${12 / Math.max(view.k, 0.8)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(n.label, p.x, p.y + n.r + 12 / Math.max(view.k, 0.8));
        }
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      if (!reducedMotion && (drag || alpha > 0.021)) {
        running = true;
        raf = requestAnimationFrame(draw);
      }
    };
    running = true;
    raf = requestAnimationFrame(draw);
    const kick = (heat = 0) => {
      if (heat > 0) {
        alpha = Math.max(alpha, heat);
      }
      if (!running) {
        running = true;
        raf = requestAnimationFrame(draw);
      }
    };
    redrawRef.current = () => kick();

    const rect = () => canvas.getBoundingClientRect();
    const onDown = (e) => {
      if (e.button !== 0) {
        return;
      }
      const r = rect();
      const n = nodeAt(e.clientX - r.left, e.clientY - r.top);
      drag = { node: n, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
      kick();
    };
    const onMove = (e) => {
      const r = rect();
      const cx = e.clientX - r.left;
      const cy = e.clientY - r.top;
      if (drag) {
        if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 3) {
          drag.moved = true;
        }
        if (drag.node && drag.moved) {
          const p = pos.get(drag.node.id);
          const wpt = toWorld(cx, cy);
          p.x = wpt.x;
          p.y = wpt.y;
          p.vx = 0;
          p.vy = 0;
          alpha = Math.max(alpha, 0.3);
          kick();
        } else if (!drag.node) {
          view.x = drag.vx + (e.clientX - drag.sx);
          view.y = drag.vy + (e.clientY - drag.sy);
          kick();
        }
      } else {
        const next = nodeAt(cx, cy) || null;
        if (next !== hover) {
          hover = next;
          kick();
        }
        canvas.style.cursor = hover ? 'pointer' : 'grab';
      }
    };
    const onUp = (e) => {
      if (drag && drag.node && !drag.moved) {
        live.current.onOpen(drag.node.path || drag.node.id, e.ctrlKey || e.metaKey);
      }
      if (drag?.node && drag.moved) {
        const p = pos.get(drag.node.id);
        p.vx = 0;
        p.vy = 0;
        alpha = Math.max(alpha, 0.15);
      }
      drag = null;
      kick();
    };
    const onWheel = (e) => {
      e.preventDefault();
      const r = rect();
      const cx = e.clientX - r.left - w / 2;
      const cy = e.clientY - r.top - h / 2;
      if (!e.deltaY) {
        return;
      }
      const k = clampZoom(view.k * (e.deltaY < 0 ? 1.1 : 0.9));
      if (k === view.k) {
        return;
      }
      Object.assign(view, {
        k,
        x: cx - ((cx - view.x) * k) / view.k,
        y: cy - ((cy - view.y) * k) / view.k,
      });
      kick();
    };

    canvas.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      running = false;
      redrawRef.current = () => {};
      cancelAnimationFrame(raf);
      window.removeEventListener('themechange', onThemeChange);
      motionPreference.removeEventListener('change', onMotionChange);
      window.removeEventListener('accessibilitychange', onMotionChange);
      ro.disconnect();
      canvas.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [graph]);

  return (
    <div
      className='graph'
      ref={wrapRef}
      tabIndex={0}
      role='region'
      aria-label={t('Vault graph')}
      onKeyDown={onGraphKeyDown}
    >
      <canvas ref={canvasRef} role='img' aria-label={canvasAriaLabel} />
      <div className='graph-controls'>
        <label>
          <input type='checkbox' checked={local} onChange={(e) => setLocal(e.target.checked)} />{' '}
          {t('Local graph')}
        </label>
        <label>
          <input
            type='checkbox'
            checked={showOrphans}
            onChange={(e) => setShowOrphans(e.target.checked)}
          />{' '}
          {t('Orphans')}
        </label>
        <div
          className='graph-nav-controls'
          role='group'
          aria-label={t('Graph navigation controls')}
        >
          <div className='graph-zoom-row'>
            <button
              type='button'
              className='graph-nav-btn'
              aria-label={t('Zoom in')}
              title={t('Zoom in (+)')}
              disabled={isEmpty}
              onClick={() => runViewAction('zoom-in')}
            >
              +
            </button>
            <button
              type='button'
              className='graph-nav-btn'
              aria-label={t('Zoom out')}
              title={t('Zoom out (-)')}
              disabled={isEmpty}
              onClick={() => runViewAction('zoom-out')}
            >
              −
            </button>
            <button
              type='button'
              className='graph-reset-btn'
              aria-label={t('Reset view')}
              title={t('Reset view (0)')}
              disabled={isEmpty}
              onClick={() => runViewAction('reset')}
            >
              {t('Reset view')}
            </button>
          </div>
          <div className='graph-pan-row'>
            <button
              type='button'
              className='graph-nav-btn'
              aria-label={t('Pan up')}
              title={t('Pan up (Up Arrow)')}
              disabled={isEmpty}
              onClick={() => runViewAction('pan-up')}
            >
              ↑
            </button>
            <button
              type='button'
              className='graph-nav-btn'
              aria-label={t('Pan left')}
              title={t('Pan left (Left Arrow)')}
              disabled={isEmpty}
              onClick={() => runViewAction('pan-left')}
            >
              ←
            </button>
            <button
              type='button'
              className='graph-nav-btn'
              aria-label={t('Pan down')}
              title={t('Pan down (Down Arrow)')}
              disabled={isEmpty}
              onClick={() => runViewAction('pan-down')}
            >
              ↓
            </button>
            <button
              type='button'
              className='graph-nav-btn'
              aria-label={t('Pan right')}
              title={t('Pan right (Right Arrow)')}
              disabled={isEmpty}
              onClick={() => runViewAction('pan-right')}
            >
              →
            </button>
          </div>
        </div>
        <div className='graph-legend' aria-label={t('Graph legend')}>
          <span className='graph-legend-item' style={{ color: 'var(--aff)' }}>
            <span aria-hidden='true'>{NODE_CATEGORIES.aff.symbol}</span> #aff
          </span>
          <span className='graph-legend-item' style={{ color: 'var(--neg)' }}>
            <span aria-hidden='true'>{NODE_CATEGORIES.neg.symbol}</span> #neg
          </span>
          <span className='graph-legend-item' style={{ color: 'var(--warning)' }}>
            <span aria-hidden='true'>{NODE_CATEGORIES.opponent.symbol}</span> #opponent
          </span>
          <span className='graph-legend-item' style={{ color: 'var(--text-muted)' }}>
            <span aria-hidden='true'>{NODE_CATEGORIES.default.symbol}</span> {t('Note')}
          </span>
        </div>
        <button
          type='button'
          className='graph-node-list-toggle'
          aria-expanded={showNodeList}
          aria-controls={nodeListId}
          onClick={() => setShowNodeList((open) => !open)}
        >
          {t('Nodes ({count})', { count: graph.nodes.length })}
        </button>
        {showNodeList && (
          <div
            id={nodeListId}
            className='graph-node-list'
            role='region'
            aria-label={t('Graph nodes')}
          >
            {isEmpty ? (
              <p className='graph-node-empty'>{t('No documents to display in the graph.')}</p>
            ) : (
              <ul>
                {graph.nodes.map((n) => {
                  const meta = NODE_CATEGORIES[n.category] || NODE_CATEGORIES.default;
                  const isActive = (n.path || n.id) === activePath;
                  const linksLabel =
                    n.degree === 1 ? t('1 link') : t('{count} links', { count: n.degree });
                  return (
                    <li key={n.id}>
                      <button
                        type='button'
                        className={`graph-node-btn${isActive ? ' active' : ''}${
                          focusedNodeId === n.id ? ' focused' : ''
                        }`}
                        aria-current={isActive ? 'page' : undefined}
                        onFocus={() => setFocusedNodeId(n.id)}
                        onBlur={() => setFocusedNodeId((cur) => (cur === n.id ? null : cur))}
                        onClick={(e) => onOpen(n.path || n.id, e.ctrlKey || e.metaKey)}
                      >
                        <span
                          className='graph-node-symbol'
                          aria-hidden='true'
                          style={{ color: `var(${isActive ? '--accent' : n.color})` }}
                        >
                          {meta.symbol}
                        </span>
                        <span className='graph-node-label'>{n.label}</span>
                        <span className='graph-node-meta'>{t(meta.categoryLabel)}</span>
                        <span className='graph-node-links'>{linksLabel}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
        <span className='sr-only' role='status' aria-live='polite'>
          {statusMessage}
        </span>
      </div>
    </div>
  );
}
