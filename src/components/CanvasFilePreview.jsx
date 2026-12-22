import { memo, useMemo } from 'react';
import { parseFlow } from '../../electron/flow.mjs';
import { parseCanvas } from '../lib/canvas/canvas.js';
import { renderTagDocumentHtml } from '../lib/editor/renderTagDocument.js';
import { tagDocumentHeadingSlug } from '../lib/editor/tagDocument.js';
import { useI18n } from '../lib/i18n/i18n.js';
import { isCanvas, isFlow, isTagDocument } from '../lib/vault/vault.js';

export default memo(function CanvasFilePreview({ path, subpath, contents, onOpenLink, onOpenUrl }) {
  const { t } = useI18n();
  const content = path ? contents[path] : undefined;
  const parsed = useMemo(() => {
    if (content === undefined) {
      return {};
    }
    try {
      if (isFlow(path)) {
        return { flow: parseFlow(content) };
      }
      if (isCanvas(path)) {
        return { canvas: parseCanvas(content) };
      }
      if (isTagDocument(path)) {
        const html = renderTagDocumentHtml(content);
        if (!subpath?.startsWith('#')) {
          return { html };
        }
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const headings = [...doc.body.querySelectorAll('h1,h2,h3,h4,h5,h6')];
        const start = headings.findIndex(
          (node) =>
            tagDocumentHeadingSlug(node.textContent) === tagDocumentHeadingSlug(subpath.slice(1))
        );
        if (start < 0) {
          return { html };
        }
        const end = headings
          .slice(start + 1)
          .find(
            (heading) =>
              Number(heading.tagName.slice(1)) <= Number(headings[start].tagName.slice(1))
          );
        const range = doc.createRange();
        range.setStartBefore(headings[start]);
        if (end) {
          range.setEndBefore(end);
        } else {
          range.setEndAfter(doc.body.lastChild);
        }
        const wrapper = doc.createElement('div');
        wrapper.append(range.cloneContents());
        return { html: wrapper.innerHTML };
      }
      return { text: content };
    } catch (error) {
      return { error: error.message };
    }
  }, [path, content, subpath]);
  const nodesById = useMemo(
    () => new Map(parsed.canvas?.nodes.map((node) => [node.id, node])),
    [parsed.canvas]
  );
  if (!path) {
    return null;
  }
  if (content === undefined) {
    return <p role='status'>{t('Loading…')}</p>;
  }
  if (parsed.error) {
    return (
      <p className='error-text' role='alert'>
        {parsed.error}
      </p>
    );
  }
  if (isTagDocument(path)) {
    return (
      <div
        className='canvas-node-preview document-body'
        onClick={(event) => {
          const link = event.target.closest('[data-wiki-link]');
          if (link) {
            event.preventDefault();
            onOpenLink(link.dataset.target, link.dataset.heading, event.ctrlKey || event.metaKey);
            return;
          }
          const anchor = event.target.closest('a[href]');
          if (anchor) {
            event.preventDefault();
            onOpenUrl(anchor.getAttribute('href'));
          }
        }}
        dangerouslySetInnerHTML={{ __html: parsed.html }}
      />
    );
  }
  if (parsed.flow) {
    return (
      <div className='canvas-node-preview canvas-file-flow'>
        {parsed.flow.sheets.map((sheet, index) => (
          <section key={index}>
            <strong>{sheet.name}</strong>
            <table>
              <thead>
                <tr>
                  {sheet.columns.map((column, c) => (
                    <th key={c}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sheet.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    );
  }
  const nodes = parsed.canvas?.nodes || [];
  const left = Math.min(0, ...nodes.map((node) => node.x));
  const top = Math.min(0, ...nodes.map((node) => node.y));
  const width = Math.max(1, ...nodes.map((node) => node.x + node.width)) - left;
  const height = Math.max(1, ...nodes.map((node) => node.y + node.height)) - top;
  return (
    <svg
      className='canvas-file-map'
      role='img'
      aria-label={t('Canvas preview')}
      viewBox={`${left - 10} ${top - 10} ${width + 20} ${height + 20}`}
    >
      {parsed.canvas?.edges.map((edge) => {
        const from = nodesById.get(edge.fromNode);
        const to = nodesById.get(edge.toNode);
        return (
          <line
            key={edge.id}
            x1={from.x + from.width / 2}
            y1={from.y + from.height / 2}
            x2={to.x + to.width / 2}
            y2={to.y + to.height / 2}
          />
        );
      })}
      {nodes.map((node) => (
        <g key={node.id}>
          <rect x={node.x} y={node.y} width={node.width} height={node.height} />
          <text x={node.x + 8} y={node.y + 20}>
            {(node.text || node.file || node.url || node.label || '').slice(0, 40)}
          </text>
        </g>
      ))}
    </svg>
  );
});
