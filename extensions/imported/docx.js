import { unzipSync, strFromU8 } from 'fflate';
import { parseDocument } from 'htmlparser2';
import { documentResult, requireBytes } from './document.js';

const local = (node) => node.name?.split(':').at(-1);
const children = (node) => node?.children || [];
const elements = (node, name) => children(node).filter((child) => local(child) === name);
const first = (node, name) => elements(node, name)[0];
const attribute = (node, name) =>
  Object.entries(node?.attribs || {}).find(([key]) => key.split(':').at(-1) === name)?.[1];
const value = (node) => attribute(node, 'val');
const text = (node) => (node.type === 'text' ? node.data : children(node).map(text).join(''));
const enabled = (node) => node && !['0', 'false', 'off', 'none'].includes(value(node));

function xml(source) {
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) {
    throw new Error('DOCX XML declarations with document types or entities are not supported.');
  }
  const document = parseDocument(source, { xmlMode: true, decodeEntities: true });
  let count = 0;
  const visit = (node, depth) => {
    if (++count > 100_000 || depth > 100) {
      throw new Error('The DOCX XML is too complex to import safely.');
    }
    children(node).forEach((child) => visit(child, depth + 1));
  };
  visit(document, 0);
  return document;
}

export function importDocx(source) {
  requireBytes(source);
  let expanded = 0;
  let entries = 0;
  const wanted = new Set([
    'word/document.xml',
    'word/styles.xml',
    'word/numbering.xml',
    'word/_rels/document.xml.rels',
    'word/footnotes.xml',
    'word/endnotes.xml',
  ]);
  const warnings = new Set([
    'Review imported evidence. Page layout, images, comments, headers, footers, and advanced Word formatting are not preserved.',
  ]);
  const files = unzipSync(source, {
    filter(file) {
      if (++entries > 10_000) {
        throw new Error('The DOCX archive contains too many entries.');
      }
      if (!wanted.has(file.name)) {
        return false;
      }
      expanded += file.originalSize;
      if (expanded > 32 * 1024 * 1024) {
        throw new Error('The DOCX XML exceeds the 32 MB expanded import limit.');
      }
      return true;
    },
  });
  const read = (name) => {
    const bytes = files[`word/${name}`];
    return bytes ? xml(strFromU8(bytes)) : null;
  };
  const root = first(read('document.xml'), 'document');
  const body = first(root, 'body');
  if (!body) {
    throw new Error('This file is not a supported DOCX document.');
  }
  const styleRoot = first(read('styles.xml'), 'styles');
  const styles = new Map(
    elements(styleRoot, 'style').map((style) => [attribute(style, 'styleId'), style])
  );
  const styleChain = (id, seen = new Set()) => {
    if (!id || seen.has(id)) {
      return [];
    }
    if (seen.size > 30) {
      throw new Error('The DOCX style inheritance is too deep.');
    }
    seen.add(id);
    const style = styles.get(id);
    return [...styleChain(value(first(style, 'basedOn')), seen), style].filter(Boolean);
  };
  const relationships = new Map(
    elements(first(read('_rels/document.xml.rels'), 'Relationships'), 'Relationship')
      .filter((node) => attribute(node, 'Type')?.endsWith('/hyperlink'))
      .map((node) => [attribute(node, 'Id'), attribute(node, 'Target')])
  );
  const numbering = first(read('numbering.xml'), 'numbering');
  const abstract = new Map(
    elements(numbering, 'abstractNum').map((node) => [attribute(node, 'abstractNumId'), node])
  );
  const nums = new Map(elements(numbering, 'num').map((node) => [attribute(node, 'numId'), node]));
  const marksFor = (properties) => {
    const marks = new Map();
    for (const props of properties.filter(Boolean)) {
      for (const [name, type] of [
        ['b', 'bold'],
        ['i', 'italic'],
        ['u', 'underline'],
        ['strike', 'strike'],
        ['highlight', 'highlight'],
      ]) {
        const prop = first(props, name);
        if (prop) {
          if (enabled(prop)) {
            marks.set(type, { type });
          } else {
            marks.delete(type);
          }
        }
      }
    }
    return [...marks.values()];
  };
  const defaults = first(first(styleRoot, 'docDefaults'), 'rPrDefault');
  const inline = (node, properties = [], marks = []) => {
    const name = local(node);
    if (['del', 'moveFrom'].includes(name)) {
      warnings.add('Tracked changes were imported in their accepted (final-document) state.');
      return [];
    }
    if (['ins', 'moveTo'].includes(name)) {
      warnings.add('Tracked changes were imported in their accepted (final-document) state.');
    }
    if (name === 'r') {
      const props = first(node, 'rPr');
      const runStyles = styleChain(value(first(props, 'rStyle'))).map((style) =>
        first(style, 'rPr')
      );
      return children(node).flatMap((child) =>
        inline(child, properties, [...marksFor([...properties, ...runStyles, props]), ...marks])
      );
    }
    if (name === 't') {
      const content = text(node);
      return content ? [{ type: 'text', text: content, ...(marks.length ? { marks } : {}) }] : [];
    }
    if (name === 'tab') {
      return [{ type: 'text', text: '\t', ...(marks.length ? { marks } : {}) }];
    }
    if (['br', 'cr'].includes(name)) {
      return [{ type: 'hardBreak' }];
    }
    if (name === 'hyperlink') {
      const target = relationships.get(attribute(node, 'id'));
      const anchor = attribute(node, 'anchor');
      const href = target || (anchor ? `#${anchor}` : '');
      if (href && /^(https?:|mailto:|#)/i.test(href)) {
        return children(node).flatMap((child) =>
          inline(child, properties, [...marks, { type: 'link', attrs: { href } }])
        );
      }
      warnings.add('An unsupported hyperlink target was omitted; its label was retained.');
    }
    if (['footnoteReference', 'endnoteReference'].includes(name)) {
      return [{ type: 'text', text: `[${attribute(node, 'id')}]` }];
    }
    if (
      ['drawing', 'pict', 'object', 'fldSimple', 'fldChar', 'instrText', 'oMath'].includes(name)
    ) {
      warnings.add(
        'Images, embedded objects, formulas, and field instructions are not preserved; review their surrounding text.'
      );
    }
    if (['rPr', 'pPr', 'drawing', 'pict', 'object', 'instrText'].includes(name)) {
      return [];
    }
    return children(node).flatMap((child) => inline(child, properties, marks));
  };
  const listInfo = (props) => {
    const numPr = props
      .map((prop) => first(prop, 'numPr'))
      .filter(Boolean)
      .at(-1);
    const id = value(first(numPr, 'numId'));
    if (!id || id === '0') {
      return null;
    }
    const level = Number(value(first(numPr, 'ilvl')) || 0);
    const num = nums.get(id);
    const definition = abstract.get(value(first(num, 'abstractNumId')));
    const override = elements(num, 'lvlOverride').find(
      (node) => Number(attribute(node, 'ilvl')) === level
    );
    const lvl =
      first(override, 'lvl') ||
      elements(definition, 'lvl').find((node) => Number(attribute(node, 'ilvl')) === level);
    const format = value(first(lvl, 'numFmt'));
    if (!format || level > 8) {
      warnings.add('An unsupported list definition was imported as ordinary paragraphs.');
      return null;
    }
    if (!['bullet', 'decimal'].includes(format)) {
      warnings.add('Custom list numbering was normalized to decimal numbers.');
    }
    const start = Number(
      value(first(override, 'startOverride')) || value(first(lvl, 'start')) || 1
    );
    return { id, level, type: format === 'bullet' ? 'bulletList' : 'orderedList', start };
  };
  const blocks = (container) => {
    const result = [];
    const lists = [];
    const add = (node, info = null) => {
      if (!info) {
        lists.length = 0;
        result.push(node);
        return;
      }
      while (
        lists.length &&
        (lists.at(-1).level > info.level ||
          (lists.at(-1).level === info.level &&
            (lists.at(-1).id !== info.id || lists.at(-1).node.type !== info.type)))
      ) {
        lists.pop();
      }
      if (!lists.length || lists.at(-1).level < info.level) {
        const list = {
          type: info.type,
          ...(info.type === 'orderedList'
            ? {
                attrs: {
                  start: Number.isSafeInteger(info.start) && info.start > 0 ? info.start : 1,
                },
              }
            : {}),
          content: [],
        };
        if (lists.length) {
          lists.at(-1).node.content.at(-1).content.push(list);
        } else {
          result.push(list);
        }
        lists.push({ ...info, node: list });
      }
      lists.at(-1).node.content.push({ type: 'listItem', content: [node] });
    };
    const visit = (node) => {
      const name = local(node);
      if (['del', 'moveFrom'].includes(name)) {
        warnings.add('Tracked changes were imported in their accepted (final-document) state.');
        return;
      }
      if (name === 'altChunk') {
        throw new Error(
          'DOCX embedded document chunks require conversion in a word processor first.'
        );
      }
      if (name === 'p') {
        const props = first(node, 'pPr');
        const paragraphStyle = value(first(props, 'pStyle'));
        const chain = styleChain(paragraphStyle);
        const paragraphProps = [...chain.map((style) => first(style, 'pPr')), props].filter(
          Boolean
        );
        const outline = paragraphProps
          .map((prop) => value(first(prop, 'outlineLvl')))
          .filter((val) => val !== undefined)
          .at(-1);
        const styleName = [
          paragraphStyle,
          ...chain.map((style) => value(first(style, 'name')) || attribute(style, 'styleId')),
        ].join(' ');
        const heading =
          outline !== undefined
            ? Number(outline) + 1
            : Number(/heading\s*([1-6])/i.exec(styleName)?.[1]);
        const runProps = [first(defaults, 'rPr'), ...chain.map((style) => first(style, 'rPr'))];
        const content = children(node).flatMap((child) => inline(child, runProps));
        const info = listInfo(paragraphProps);
        add(
          {
            type: !info && heading >= 1 && heading <= 6 ? 'heading' : 'paragraph',
            ...(!info && heading >= 1 && heading <= 6 ? { attrs: { level: heading } } : {}),
            ...(content.length ? { content } : {}),
          },
          info
        );
      } else if (name === 'tbl') {
        const rows = elements(node, 'tr').map((row) => ({
          type: 'tableRow',
          content: elements(row, 'tc').map((cell) => {
            const props = first(cell, 'tcPr');
            if (first(props, 'vMerge')) {
              warnings.add('Vertically merged table cells were separated. Review table alignment.');
            }
            const span = Number(value(first(props, 'gridSpan')) || 1);
            return {
              type: 'tableCell',
              attrs: {
                colspan: Number.isSafeInteger(span) && span > 0 && span <= 100 ? span : 1,
                rowspan: 1,
              },
              content: blocks(cell),
            };
          }),
        }));
        if (rows.length && rows.every((row) => row.content.length)) {
          add({ type: 'table', content: rows });
        }
      } else {
        children(node).forEach(visit);
      }
    };
    children(container).forEach(visit);
    return result.length ? result : [{ type: 'paragraph' }];
  };
  const content = blocks(body);
  for (const kind of ['footnote', 'endnote']) {
    const notes = first(read(`${kind}s.xml`), `${kind}s`);
    const entries = elements(notes, kind).filter((note) => Number(attribute(note, 'id')) > 0);
    if (entries.length) {
      warnings.add('Footnotes and endnotes were appended as ordinary text with numbered labels.');
      for (const note of entries) {
        content.push(
          { type: 'paragraph', content: [{ type: 'text', text: `[${attribute(note, 'id')}]` }] },
          ...blocks(note)
        );
      }
    }
  }
  return documentResult(content, warnings);
}
