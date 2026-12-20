import { MarkdownManager } from '@tiptap/markdown';
import { isAlias, isMap, isPair, isScalar, parseDocument, visit } from 'yaml';
import { readFrontmatter } from '../../src/lib/legacyMarkdown/frontmatter.js';
import { createTagDocument, serializeTagDocument } from '../../src/lib/editor/tagDocument.js';
import { markdownExtensions } from './markdownExtensions.js';

function canonicalDecimal(source) {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(source.replace(/_/g, ''));
  if (!match || (!match[2] && !match[3])) {
    return null;
  }
  const exponent = Number(match[4] || 0) - (match[3] || '').length;
  if (!Number.isSafeInteger(exponent)) {
    return null;
  }
  const digits = (match[2] + (match[3] || '')).replace(/^0+/, '');
  if (!digits) {
    return '0';
  }
  const significant = digits.replace(/0+$/, '');
  return `${match[1] === '-' ? '-' : ''}${significant}e${exponent + digits.length - significant.length}`;
}

function convertMetadata(metadata) {
  if (metadata.raw === null) {
    return {};
  }
  const yaml = parseDocument(metadata.raw);
  if (yaml.errors.length || yaml.warnings.length || (yaml.contents && !isMap(yaml.contents))) {
    throw new Error('Cannot import invalid YAML frontmatter.');
  }
  if (yaml.comment || yaml.commentBefore || yaml.directives?.yaml?.explicit) {
    throw new Error('YAML comments or directives require manual review before import.');
  }
  visit(yaml, (_key, node) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    if (node.comment || node.commentBefore || node.anchor || node.tag || isAlias(node)) {
      throw new Error(
        'YAML comments, anchors, aliases, and tags require manual review before import.'
      );
    }
    if (isPair(node) && (!isScalar(node.key) || typeof node.key.value !== 'string')) {
      throw new Error('YAML mapping keys must be strings.');
    }
    if (isScalar(node) && typeof node.value === 'number') {
      const sourceDecimal = canonicalDecimal(node.source);
      if (
        !Number.isFinite(node.value) ||
        (Number.isInteger(node.value) && !Number.isSafeInteger(node.value)) ||
        (sourceDecimal !== null && sourceDecimal !== canonicalDecimal(String(node.value)))
      ) {
        throw new Error(
          'YAML numeric values that may lose precision require manual review before import.'
        );
      }
    }
  });
  return yaml.toJS({ maxAliasCount: 0 }) || {};
}

function structureExplicitCards(content, warnings) {
  const output = [];
  for (let i = 0; i < content.length; i++) {
    const node = content[i];
    if (node.type !== 'cardMarker' || node.attrs?.kind !== 'start') {
      if (node.type === 'cardMarker') {
        warnings.push('Unmatched card end marker was kept unchanged.');
      } else if (node.type === 'heading' && node.attrs?.level === 4) {
        warnings.push('A heading may be a card; it was kept as ordinary content.');
      }
      output.push(node);
      continue;
    }
    let depth = 1;
    let nested = false;
    let end = i + 1;
    for (; end < content.length && depth; end++) {
      const marker = content[end];
      if (marker.type !== 'cardMarker') {
        continue;
      }
      if (marker.attrs?.kind === 'start') {
        depth++;
        nested = true;
      } else if (marker.attrs?.kind === 'end') {
        depth--;
      }
    }
    if (depth || nested || end === i + 2) {
      warnings.push('Ambiguous or empty card markers were kept unchanged.');
      output.push(...content.slice(i, end));
    } else {
      output.push({ type: 'card', content: content.slice(i + 1, end - 1) });
      warnings.push('Any citations in this explicit card were kept unchanged for review.');
    }
    i = end - 1;
  }
  return output;
}

export function importMarkdown(source) {
  if (typeof source !== 'string') {
    throw new Error('Markdown source must be a string.');
  }
  const metadata = readFrontmatter(source);
  if (metadata.error) {
    throw new Error(`Cannot import YAML frontmatter: ${metadata.error}`);
  }
  const properties = convertMetadata(metadata);
  const markdown = new MarkdownManager({
    extensions: markdownExtensions(),
    markedOptions: { gfm: true, breaks: true },
  });
  const body = metadata.body.replace(/\r\n/g, '\n');
  const parsed = markdown.parse(body);
  const normalized = (text) => text.replace(/\n$/, '');
  if (normalized(markdown.serialize(parsed)) !== normalized(body)) {
    throw new Error('Markdown cannot be imported without changes; manual review is required.');
  }
  const warnings = [];
  const content = structureExplicitCards(parsed.content || [], warnings);
  const document = createTagDocument({
    type: 'doc',
    content: content.length ? content : [{ type: 'paragraph' }],
  });
  document.metadata = properties;
  serializeTagDocument(document);
  return { document, warnings };
}
