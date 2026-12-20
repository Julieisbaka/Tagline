import { parseDocument } from 'htmlparser2';

const hiddenTags = new Set([
  'audio',
  'button',
  'embed',
  'form',
  'iframe',
  'img',
  'input',
  'object',
  'script',
  'select',
  'source',
  'style',
  'textarea',
  'track',
  'video',
]);

function referenceLinks(content) {
  const links = new Map();
  for (const match of String(content || '').matchAll(/^\s{0,3}\[([^\]]+)\]:\s*(?:<[^>]+>|\S+)/gm)) {
    links.set(match[1].trim().toLowerCase(), true);
  }
  return links;
}

function textFromHtml(value) {
  const walk = (nodes) =>
    nodes
      .map((node) => {
        if (node.type === 'text') {
          return node.data;
        }
        if (node.type === 'comment' || hiddenTags.has(node.name)) {
          return '';
        }
        return node.children ? walk(node.children) : '';
      })
      .join('');
  return walk(parseDocument(value).children).replace(/\s+/g, ' ').trim();
}

function inlineText(source, references) {
  let text = String(source || '');
  let previous;
  do {
    previous = text;
    text = text
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  } while (text !== previous);

  text = text
    .replace(
      /!?\[\[([^\]|#]+)(#[^\]|]*)?(?:\|([^\]]*))?\]\]/g,
      (_, target, heading, alias) =>
        alias || `${target.trim()}${heading ? ` › ${heading.slice(1)}` : ''}`
    )
    .replace(/!?\[([^\]]*)\]\((?:<[^>]+>|[^)]*)\)/g, '$1')
    .replace(/\[([^\]]+)\]\s*\[([^\]]*)\]/g, (match, label, reference) =>
      references.has((reference || label).trim().toLowerCase()) ? label : match
    )
    .replace(/\[([^\]]+)\]/g, (match, reference) =>
      references.has(reference.trim().toLowerCase()) ? reference : match
    )
    .replace(/\\([\\`*_[\]{}()#+.!|>~-])/g, '$1')
    .replace(/(\*\*|__|~~|==|\+\+)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/`+([^`]+)`+/g, '$1')
    .replace(/(?<!\w)[*_](?=\S)|(?<=\S)[*_](?!\w)/g, '');
  return textFromHtml(text);
}

const hashSlug = (text) => {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash << 5) - hash + text.charCodeAt(i);
    hash |= 0;
  }
  return `h${Math.abs(hash).toString(36)}`;
};

function slugFromText(text) {
  const slug = text
    .toLowerCase()
    .replace(/&[a-z]+;/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
  return slug || hashSlug(text);
}

/** Return the visible text of an inline Markdown heading without rendering HTML. */
export function headingText(text, content) {
  return inlineText(text, referenceLinks(content));
}

/** Generate a stable lowercase anchor slug from a legacy Markdown heading. */
export function slugify(text, content) {
  return slugFromText(headingText(text, content));
}
