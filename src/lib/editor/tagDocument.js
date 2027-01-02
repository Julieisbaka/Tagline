import { getSchema } from '@tiptap/core';
import { Card, Citation, CITATION_ATTRIBUTES } from './debateNodes.js';
import { isGoogleDocsOptionalColor, visualExtensions } from './visualExtensions.js';

const schema = getSchema([...visualExtensions(), Card, Citation]);
const envelopeKeys = new Set(['type', 'version', 'metadata', 'content']);
const nodeKeys = new Set(['type', 'attrs', 'content', 'marks', 'text']);
const markKeys = new Set(['type', 'attrs']);
const nodeAttrKeys = new Map(
  Object.entries(schema.nodes).map(([name, type]) => [
    name,
    new Set(Object.keys(type.spec.attrs || {})),
  ])
);
const markAttrKeys = new Map(
  Object.entries(schema.marks).map(([name, type]) => [
    name,
    new Set(Object.keys(type.spec.attrs || {})),
  ])
);

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function checkJsonValue(value, ancestors = new Set()) {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0))
  ) {
    return;
  }
  if (!object(value) && !Array.isArray(value)) {
    throw new Error('Document contains a value that JSON cannot preserve.');
  }
  if (ancestors.has(value)) {
    throw new Error('Document contains a circular reference.');
  }
  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype &&
    Object.getPrototypeOf(value) !== null
  ) {
    throw new Error('Document contains a value that JSON cannot preserve.');
  }
  if (Object.getOwnPropertySymbols(value).length) {
    throw new Error('Document contains a value that JSON cannot preserve.');
  }
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (Array.isArray(value) && key === 'length') {
      continue;
    }
    if (
      !descriptor.enumerable ||
      !Object.hasOwn(descriptor, 'value') ||
      (Array.isArray(value) && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length))
    ) {
      throw new Error('Document contains a value that JSON cannot preserve.');
    }
  }
  ancestors.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) {
        throw new Error('Document contains a sparse array.');
      }
      checkJsonValue(value[i], ancestors);
    }
  } else {
    for (const child of Object.values(value)) {
      checkJsonValue(child, ancestors);
    }
  }
  ancestors.delete(value);
}

function checkParsedJsonValue(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Object.is(value, -0)) {
      throw new Error('Document contains a value that JSON cannot preserve.');
    }
    return;
  }
  if (value === null || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      checkParsedJsonValue(value[i]);
    }
    return;
  }
  for (const key in value) {
    checkParsedJsonValue(value[key]);
  }
}

function checkKeys(value, allowed, label) {
  if (!object(value)) {
    throw new Error(`${label} must be an object.`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new Error(`Unknown ${label} field: ${key}.`);
    }
  }
}

function checkAttributes(value, allowed, label) {
  if (value === undefined) {
    return;
  }
  checkKeys(value, allowed, `${label} attributes`);
}

function checkNode(node) {
  checkKeys(node, nodeKeys, 'node');
  if (typeof node.type !== 'string' || !Object.hasOwn(schema.nodes, node.type)) {
    throw new Error(`Unknown document node: ${String(node.type)}.`);
  }
  checkAttributes(node.attrs, nodeAttrKeys.get(node.type), node.type);
  if (node.type === 'citation' && node.attrs) {
    for (const field of CITATION_ATTRIBUTES) {
      if (node.attrs[field] !== undefined && typeof node.attrs[field] !== 'string') {
        throw new Error(`Citation ${field} must be a string.`);
      }
    }
  }
  if (node.type === 'text') {
    if (typeof node.text !== 'string' || !node.text || node.content !== undefined) {
      throw new Error('Text nodes must contain nonempty text and no child content.');
    }
  } else if (node.text !== undefined) {
    throw new Error(`Node ${node.type} cannot contain a text field.`);
  }
  if (node.marks !== undefined) {
    if (!Array.isArray(node.marks)) {
      throw new Error('Node marks must be an array.');
    }
    for (const mark of node.marks) {
      checkKeys(mark, markKeys, 'mark');
      if (typeof mark.type !== 'string' || !Object.hasOwn(schema.marks, mark.type)) {
        throw new Error(`Unknown document mark: ${String(mark.type)}.`);
      }
      checkAttributes(mark.attrs, markAttrKeys.get(mark.type), mark.type);
      if (mark.type === 'googleDocsColor' && mark.attrs) {
        for (const key of ['foregroundColor', 'backgroundColor']) {
          if (mark.attrs[key] != null && !isGoogleDocsOptionalColor(mark.attrs[key])) {
            throw new Error(`Invalid Google Docs ${key}.`);
          }
        }
      }
    }
  }
  if (node.content !== undefined) {
    if (!Array.isArray(node.content)) {
      throw new Error('Node content must be an array.');
    }
    node.content.forEach(checkNode);
  }
}

function knownNode(node) {
  if (!object(node) || typeof node.type !== 'string' || !Object.hasOwn(schema.nodes, node.type)) {
    return null;
  }
  const result = Object.fromEntries(Object.entries(node).filter(([key]) => nodeKeys.has(key)));
  if (object(result.attrs)) {
    const attrs = schema.nodes[node.type].spec.attrs || {};
    result.attrs = Object.fromEntries(
      Object.entries(result.attrs).filter(([key]) => Object.hasOwn(attrs, key))
    );
  }
  if (Array.isArray(result.marks)) {
    result.marks = result.marks
      .filter(
        (mark) =>
          object(mark) && typeof mark.type === 'string' && Object.hasOwn(schema.marks, mark.type)
      )
      .map((mark) => {
        const attrs = schema.marks[mark.type].spec.attrs || {};
        const known = { type: mark.type };
        if (object(mark.attrs)) {
          known.attrs = Object.fromEntries(
            Object.entries(mark.attrs).filter(([key]) => Object.hasOwn(attrs, key))
          );
        }
        return known;
      });
  }
  if (Array.isArray(result.content)) {
    result.content = result.content.map(knownNode).filter(Boolean);
  }
  if (node.type === 'doc' && !result.content?.length) {
    result.content = [{ type: 'paragraph' }];
  }
  return result;
}

function parseTagDocumentWithNode(source, { allowUnsupported = false } = {}) {
  if (typeof source !== 'string') {
    throw new Error('Document source must be a JSON string.');
  }
  let document;
  try {
    document = JSON.parse(source);
  } catch (error) {
    throw new Error(`Invalid document JSON: ${error.message}`, { cause: error });
  }
  checkParsedJsonValue(document);
  if (!object(document) || document.type !== 'tagline-document') {
    throw new Error('Invalid document type.');
  }
  if (document.version !== 1) {
    if (!allowUnsupported) {
      throw new Error(`Unsupported document version: ${String(document.version)}.`);
    }
    document = {
      type: document.type,
      version: 1,
      metadata: document.metadata,
      content: knownNode(document.content),
    };
  }
  checkKeys(document, envelopeKeys, 'document');
  if (!object(document.metadata)) {
    throw new Error('Document metadata must be an object.');
  }
  checkNode(document.content);
  if (document.content.type !== 'doc') {
    throw new Error('Document content must be a Tiptap doc.');
  }
  let node;
  try {
    node = schema.nodeFromJSON(document.content);
    node.check();
  } catch (error) {
    throw new Error(`Invalid document content: ${error.message}`, { cause: error });
  }
  return { document, node };
}

export function parseTagDocument(source, options) {
  return parseTagDocumentWithNode(source, options).document;
}

export function serializeTagDocument(document) {
  checkJsonValue(document);
  const source = JSON.stringify(document, null, 2);
  parseTagDocument(source);
  return `${source}\n`;
}

export function createTagDocument(content = { type: 'doc', content: [{ type: 'paragraph' }] }) {
  return { type: 'tagline-document', version: 1, metadata: {}, content };
}

export function tagDocumentNodeText(content, from = 0, to = content.content.size) {
  return content.textBetween(from, to, '\n', (node) => {
    if (node.type.name === 'hardBreak') {
      return '\n';
    }
    if (node.type.name === 'wikiLink') {
      return (
        node.attrs.alias ||
        node.attrs.target + (node.attrs.heading ? ` > ${node.attrs.heading}` : '')
      );
    }
    if (node.type.name === 'evidenceCheckupComment') {
      return `Evidence checkup: ${node.attrs.text}`;
    }
    if (node.type.name === 'cardMarker') {
      return `Card ${node.attrs.kind}`;
    }
    return '';
  });
}

function countNewlines(text, from, to) {
  let count = 0;
  for (let i = from; i < to; i++) {
    if (text.charCodeAt(i) === 10) {
      count++;
    }
  }
  return count;
}

export function tagDocumentSearchIndex(
  source,
  {
    positions: includePositions = true,
    headings: includeHeadings = true,
    links: includeLinks = true,
  } = {}
) {
  const { document, node } = parseTagDocumentWithNode(source);
  const text = tagDocumentNodeText(node);
  const links = includeLinks ? [] : undefined;
  const positions = includePositions ? new Map() : undefined;
  const headings = includeHeadings ? [] : undefined;
  if (includeLinks || includePositions || includeHeadings) {
    let offset = 0;
    let line = 0;
    node.descendants((child, position) => {
      if (includeLinks && child.type.name === 'wikiLink' && child.attrs.target) {
        links.push(child.attrs.target);
        return;
      }
      if (!child.isTextblock) {
        return;
      }
      const isHeading = includeHeadings && child.type.name === 'heading';
      if (includePositions || isHeading) {
        const block = tagDocumentNodeText(child);
        if (isHeading) {
          headings.push({
            level: child.attrs.level,
            text: block,
            position,
          });
        }
        if (includePositions && block) {
          const start = text.indexOf(block, offset);
          if (start >= 0) {
            line += countNewlines(text, offset, start);
            const blockLines = countNewlines(block, 0, block.length);
            for (let i = 0; i <= blockLines; i++) {
              positions.set(line + i, position + 1);
            }
            line += blockLines;
            offset = start + block.length;
          }
        }
      }
      if (!includeLinks) {
        return false;
      }
    });
  }
  return {
    text,
    tags: document.metadata.tags,
    ...(includeLinks ? { links } : {}),
    ...(includePositions ? { positions } : {}),
    ...(includeHeadings ? { headings } : {}),
  };
}

export function tagDocumentSearchData(source) {
  return tagDocumentSearchIndex(source, { positions: false, headings: false });
}

export function tagDocumentSearchPositions(source) {
  return tagDocumentSearchIndex(source, { positions: true, headings: false, links: false })
    .positions;
}

export function tagDocumentText(source) {
  return tagDocumentSearchIndex(source, { positions: false, headings: false, links: false }).text;
}

export function tagDocumentHeadingSlug(text) {
  const value = String(text || '');
  const slug = value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
  if (slug) {
    return slug;
  }
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return `h${Math.abs(hash).toString(36)}`;
}

export function tagDocumentOutline(source) {
  const { node } = parseTagDocumentWithNode(source);
  const headings = [];
  node.descendants((child, position) => {
    if (child.type.name === 'heading') {
      headings.push({
        level: child.attrs.level,
        text: tagDocumentNodeText(child),
        position,
      });
    }
  });
  return headings;
}
