import { formatDate } from '../shared/calendar.js';
import { parseTagDocument, serializeTagDocument, tagDocumentText } from './tagDocument.js';

export function templateFolderName(settings) {
  return (settings?.templateFolder || 'Templates').replace(/^\/+|\/+$/g, '') || 'Templates';
}

export function templatePaths(paths, folder) {
  const prefix = `${folder.toLowerCase()}/`;
  return paths
    .filter((path) => path.toLowerCase().startsWith(prefix) && /\.tagdoc$/i.test(path))
    .sort();
}

export function fillDocumentTemplate(
  source,
  title,
  { path = '', content = '', vars = {}, cursor = false } = {}
) {
  const template = parseTagDocument(source);
  const current = content ? parseTagDocument(content) : null;
  const now = new Date();
  const values = {
    title,
    path,
    content: current ? tagDocumentText(content) : '',
    properties: current ? JSON.stringify(current.metadata) : '',
    cursor: cursor ? '{{cursor}}' : '',
  };
  const expand = (value) =>
    value.replace(
      /{{(?:(date|time)(?::([^}]*))?|(title|path|content|properties|cursor)|([A-Za-z_][\w-]*))}}/g,
      (match, clock, format, key, custom) => {
        if (clock) {
          return formatDate(now, format?.trim() || (clock === 'date' ? 'YYYY-MM-DD' : 'HH:mm'));
        }
        return key ? values[key] : Object.hasOwn(vars, custom) ? vars[custom] : match;
      }
    );
  const visitValue = (value) => {
    if (typeof value === 'string') {
      return expand(value);
    }
    if (Array.isArray(value)) {
      return value.map(visitValue);
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, visitValue(item)])
      );
    }
    return value;
  };
  const visitNode = (node) => {
    const result = Object.fromEntries(
      Object.entries(node)
        .filter(([key]) => key !== 'content')
        .map(([key, value]) => [key, visitValue(value)])
    );
    if (node.content) {
      result.content = node.content.flatMap((item) => {
        if (
          current &&
          item?.type === 'paragraph' &&
          item.content?.length === 1 &&
          item.content[0].type === 'text' &&
          item.content[0].text === '{{content}}' &&
          !item.content[0].marks?.length
        ) {
          return current.content.content || [];
        }
        const next = visitNode(item);
        return next?.type === 'text' && !next.text ? [] : [next];
      });
    }
    return result;
  };
  const filled = {
    ...template,
    metadata: visitValue(template.metadata),
    content: visitNode(template.content),
  };
  return parseTagDocument(serializeTagDocument(filled));
}

export function applyDocumentTemplate(currentSource, template, choice) {
  const current = parseTagDocument(currentSource);
  const incoming = parseTagDocument(serializeTagDocument(template));
  if (!['keep', 'append', 'replace'].includes(choice)) {
    throw new Error('Unknown template application mode.');
  }
  const blocks = {
    keep: current.content.content || [],
    append: [...(current.content.content || []), ...(incoming.content.content || [])],
    replace: incoming.content.content || [],
  }[choice];
  return serializeTagDocument({
    ...current,
    metadata: { ...incoming.metadata, ...current.metadata },
    content: { ...current.content, content: blocks },
  });
}
