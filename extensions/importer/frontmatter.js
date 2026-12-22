import { isMap, parseDocument } from 'yaml';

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

export function readFrontmatter(content) {
  const parts = splitFrontmatter(content);
  if (parts.error || parts.raw === null) {
    return { ...parts, data: {} };
  }
  try {
    const document = parseDocument(parts.raw);
    const problem = document.errors[0] || document.warnings[0];
    if (problem) {
      throw new Error(problem.message);
    }
    if (document.contents !== null && !isMap(document.contents)) {
      throw new Error('YAML frontmatter must be a mapping.');
    }
    const data = document.toJS({ maxAliasCount: 50 }) || {};
    return { ...parts, data };
  } catch (error) {
    return { ...parts, data: {}, error: error.message };
  }
}
