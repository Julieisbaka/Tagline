import { parseTagDocument } from '../../src/lib/editor/tagDocument.js';
import { citationLabel } from '../../src/lib/editor/debateNodes.js';

const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character]
  );

function linkHref(value) {
  if (typeof value !== 'string' || /[\u0000-\u0020\\]/.test(value)) {
    return '';
  }
  try {
    const url = new URL(value, 'https://tagline.invalid');
    return ['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol) ? value : '';
  } catch {
    return '';
  }
}

function renderMarks(text, marks = []) {
  return marks.reduce((result, mark) => {
    if (mark.type === 'googleDocsColor') {
      return result;
    }
    const tags = {
      bold: 'strong',
      italic: 'em',
      strike: 's',
      underline: 'u',
      code: 'code',
      highlight: 'mark',
    };
    if (mark.type === 'link') {
      const href = linkHref(mark.attrs?.href);
      return href ? `<a href="${escape(href)}">${result}</a>` : result;
    }
    const tag = tags[mark.type];
    if (!tag) {
      throw new Error(`Unsupported HTML mark: ${mark.type}.`);
    }
    return `<${tag}>${result}</${tag}>`;
  }, text);
}

function renderNode(node) {
  if (node.type === 'text') {
    return renderMarks(escape(node.text), node.marks);
  }
  const children = () => (node.content || []).map(renderNode).join('');
  const wrap = (tag, attributes = '') => `<${tag}${attributes}>${children()}</${tag}>`;
  switch (node.type) {
    case 'doc':
      return children();
    case 'paragraph':
      return wrap('p');
    case 'heading': {
      const level = node.attrs?.level;
      if (!Number.isInteger(level) || level < 1 || level > 6) {
        throw new Error('Invalid heading level.');
      }
      return wrap(`h${level}`);
    }
    case 'card':
      return wrap('section');
    case 'citation':
      return `<p>${children() || escape(citationLabel(node.attrs || {}))}</p>`;
    case 'blockquote':
      return wrap('blockquote');
    case 'bulletList':
    case 'taskList':
      return wrap('ul');
    case 'orderedList': {
      const start = node.attrs?.start;
      return wrap('ol', Number.isSafeInteger(start) && start !== 1 ? ` start="${start}"` : '');
    }
    case 'listItem':
      return wrap('li');
    case 'taskItem':
      return `<li>${node.attrs?.checked ? '[x] ' : '[ ] '}${children()}</li>`;
    case 'codeBlock':
      return `<pre><code>${children()}</code></pre>`;
    case 'hardBreak':
      return '<br>';
    case 'horizontalRule':
      return '<hr>';
    case 'table':
      return wrap('table');
    case 'tableRow':
      return wrap('tr');
    case 'tableCell':
    case 'tableHeader': {
      const attrs = ['colspan', 'rowspan']
        .filter((name) => Number.isSafeInteger(node.attrs?.[name]) && node.attrs[name] > 1)
        .map((name) => ` ${name}="${node.attrs[name]}"`)
        .join('');
      return wrap(node.type === 'tableCell' ? 'td' : 'th', attrs);
    }
    case 'wikiLink': {
      const attrs = node.attrs || {};
      return renderMarks(
        escape(attrs.alias || `${attrs.target || ''}${attrs.heading ? ` > ${attrs.heading}` : ''}`),
        node.marks
      );
    }
    case 'evidenceCheckupComment':
    case 'cardMarker':
      return '';
    default:
      throw new Error(`Unsupported HTML node: ${node.type}.`);
  }
}

export function exportHtml(title, source) {
  const document = parseTagDocument(source);
  const body = renderNode(document.content);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escape(title)}</title><style>body{max-width:56rem;margin:3rem auto;padding:0 1.5rem;font:16px/1.6 system-ui;color:#111;background:#fff}mark{background:#fff176;color:#111}table{border-collapse:collapse}td,th{border:1px solid #555;padding:.4rem}pre{white-space:pre-wrap}a{color:#003c8f}</style></head><body>${body}</body></html>`;
}
