import { jsonLanguage } from '@codemirror/lang-json';
import { TextSelection } from '@tiptap/pm/state';
import { parseTagDocument, serializeTagDocument } from './tagDocument.js';

function childValue(node, key, source) {
  if (node.name === 'Array') {
    return [...nodeChildren(node)].filter(
      (child) => child.name !== '[' && child.name !== ']' && child.name !== ','
    )[key];
  }
  for (const property of nodeChildren(node)) {
    if (property.name !== 'Property') {
      continue;
    }
    const name = property.firstChild;
    if (JSON.parse(source.slice(name.from, name.to)) === key) {
      return property.lastChild;
    }
  }
  return null;
}

function* nodeChildren(node) {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    yield child;
  }
}

function valueAtPath(source, path) {
  let node = jsonLanguage.parser.parse(source).topNode.firstChild;
  for (const key of path) {
    node = node && childValue(node, key, source);
  }
  return node;
}

export function resolveDocumentTemplateCursor(document, isTemplatePath = () => true) {
  let marker = null;
  const visit = (value, path = []) => {
    if (typeof value === 'string') {
      if (!isTemplatePath(path)) {
        return value;
      }
      const offset = value.indexOf('{{cursor}}');
      if (!marker && offset >= 0) {
        marker = { path, prefix: value.slice(0, offset) };
      }
      return value.replace(/{{cursor}}/g, '');
    }
    if (Array.isArray(value)) {
      return value
        .map((item, index) => visit(item, [...path, index]))
        .filter(
          (item) =>
            path[0] !== 'content' || path.at(-1) !== 'content' || item?.type !== 'text' || item.text
        );
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, visit(item, [...path, key])])
      );
    }
    return value;
  };
  const source = serializeTagDocument(visit(document));
  let cursor = null;
  if (marker) {
    const node = valueAtPath(source, marker.path);
    if (node?.name === 'String') {
      cursor = node.from + JSON.stringify(marker.prefix).length - 1;
    } else {
      const parent = valueAtPath(source, marker.path.slice(0, -3));
      cursor = parent?.from ?? 0;
    }
  }
  return { source, cursor };
}

export function insertDocumentTemplateSource(source, document, position) {
  const current = parseTagDocument(source);
  if (!Number.isInteger(position) || position < 0 || position > source.length) {
    throw new Error('The JSON source cursor is not available.');
  }
  const body = valueAtPath(source, ['content', 'content']);
  if (!body || position < body.from || position > body.to) {
    throw new Error('Place the JSON source cursor inside the document body content array.');
  }
  const blocks = current.content.content || [];
  const blockNodes = [...nodeChildren(body)].filter((node) => node.name === 'Object');
  let index = blocks.length;
  for (let i = 0; i < blocks.length; i++) {
    const block = blockNodes[i];
    if (position <= block.from) {
      index = i;
      break;
    }
    if (position <= block.to) {
      index = i + 1;
      break;
    }
  }
  const inserted = document.content.content || [];
  const marked = {
    ...current,
    content: {
      ...current.content,
      content: [...blocks.slice(0, index), ...inserted, ...blocks.slice(index)],
    },
  };
  const result = resolveDocumentTemplateCursor(
    marked,
    (path) =>
      path[0] === 'content' &&
      path[1] === 'content' &&
      path[2] >= index &&
      path[2] < index + inserted.length
  );
  if (result.cursor === null && inserted.length) {
    result.cursor = valueAtPath(result.source, ['content', 'content', index])?.from ?? body.from;
  }
  return result;
}

export function insertDocumentTemplateVisual(editor, document) {
  const incoming = parseTagDocument(
    resolveDocumentTemplateCursor(document, (path) => path.at(-1) !== 'text').source
  );
  const chain = editor
    .chain()
    .focus()
    .insertContent(incoming.content.content || []);
  if (!JSON.stringify(incoming.content).includes('{{cursor}}')) {
    return chain.run();
  }
  return chain
    .command(({ tr }) => {
      const ranges = [];
      tr.mapping.maps.forEach((map, index) =>
        map.forEach((_from, _to, from, to) => {
          const remaining = tr.mapping.slice(index + 1);
          ranges.push({ from: remaining.map(from, -1), to: remaining.map(to, 1) });
        })
      );
      const markers = [];
      tr.doc.descendants((node, position) => {
        if (!node.isText) {
          return;
        }
        for (const match of node.text.matchAll(/{{cursor}}/g)) {
          const from = position + match.index;
          const to = from + match[0].length;
          if (ranges.some((range) => from >= range.from && to <= range.to)) {
            markers.push({ from, to });
          }
        }
      });
      if (markers.length) {
        const start = tr.mapping.maps.length;
        for (const marker of [...markers].reverse()) {
          tr.delete(marker.from, marker.to);
        }
        const position = tr.mapping.slice(start).map(markers[0].from, -1);
        tr.setSelection(TextSelection.near(tr.doc.resolve(position)));
      }
      return true;
    })
    .run();
}
