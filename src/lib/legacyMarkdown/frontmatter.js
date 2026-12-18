import { isMap, parseDocument } from 'yaml';

/**
 * Split a leading YAML block from Markdown without parsing or rewriting it.
 * @param {string} content
 * @returns {object}
 */
export function splitFrontmatter(content) {
  const opening = /^(?:\uFEFF)?---[ \t]*\r?\n/.exec(content);
  if (!opening) {
    return { prefix: '', raw: null, body: content, offset: 0, error: '' };
  }
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/gm;
  closing.lastIndex = opening[0].length;
  const end = closing.exec(content);
  if (!end) {
    return {
      prefix: '',
      raw: null,
      body: content,
      offset: 0,
      error: 'Missing closing YAML frontmatter delimiter.',
    };
  }
  const offset = end.index + end[0].length;
  return {
    prefix: content.slice(0, offset),
    raw: content.slice(opening[0].length, end.index),
    body: content.slice(offset),
    offset,
    error: '',
  };
}

/**
 * Parse YAML frontmatter as a mapping, throwing on malformed or non-mapping YAML.
 * @param {string} raw
 * @returns {object}
 */
function metadataDocument(raw) {
  const document = parseDocument(raw);
  const problem = document.errors[0] || document.warnings[0];
  if (problem) {
    throw new Error(problem.message);
  }
  if (document.contents !== null && !isMap(document.contents)) {
    throw new Error('YAML frontmatter must be a mapping.');
  }
  return document;
}

/**
 * Read YAML frontmatter and return its parsed data, body, original prefix, and any parse error.
 * @param {string} content
 * @returns {object}
 */
export function readFrontmatter(content) {
  const parts = splitFrontmatter(content);
  if (parts.error || parts.raw === null) {
    return { ...parts, data: {} };
  }
  try {
    const data = metadataDocument(parts.raw).toJS({ maxAliasCount: 50 }) || {};
    return { ...parts, data };
  } catch (error) {
    return { ...parts, data: {}, error: error.message };
  }
}
