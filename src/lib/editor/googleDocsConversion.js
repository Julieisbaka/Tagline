import { createTagDocument, parseTagDocument, serializeTagDocument } from './tagDocument.js';
import { citationLabel } from './debateNodes.js';
import { isGoogleDocsOptionalColor } from './visualExtensions.js';

const MARKS = [
  ['bold', 'bold'],
  ['italic', 'italic'],
  ['underline', 'underline'],
  ['strikethrough', 'strike'],
];

function warn(warnings, message) {
  warnings.add(message);
}

function googleBody(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('Google document must be an object.');
  }
  if (source.tabs?.length) {
    if (source.tabs.length !== 1 || source.tabs[0].childTabs?.length) {
      throw new Error('Google documents with multiple tabs are not supported.');
    }
    if (!Array.isArray(source.tabs[0].documentTab?.body?.content)) {
      throw new Error('Google document tab content is missing.');
    }
    return source.tabs[0].documentTab;
  }
  if (!source.body || !Array.isArray(source.body.content)) {
    throw new Error('Google document body is missing. Fetch all document content first.');
  }
  return source;
}

function namedStyle(source, name) {
  return (
    source.namedStyles?.styles?.find((style) => style.namedStyleType === name)?.textStyle || {}
  );
}

function backgroundIsVisible(background, warnings) {
  if (!background?.color) {
    return false;
  }
  if (!background.color.rgbColor) {
    warn(warnings, 'A theme-based highlight could not be preserved.');
    return false;
  }
  const { red = 0, green = 0, blue = 0 } = background.color.rgbColor;
  return red < 1 || green < 1 || blue < 1;
}

function readMarks(style, warnings) {
  const marks = MARKS.filter(([key]) => style[key]).map(([, type]) => ({ type }));
  const highlighted = backgroundIsVisible(style.backgroundColor, warnings);
  if (highlighted) {
    marks.push({ type: 'highlight' });
  }
  if (style.link?.url) {
    marks.push({ type: 'link', attrs: { href: style.link.url } });
  } else if (style.link) {
    warn(warnings, 'Internal Google Docs links were omitted.');
  }
  const colors = { foregroundColor: null, backgroundColor: null };
  for (const [key, value] of [
    ['foregroundColor', style.foregroundColor],
    ['backgroundColor', highlighted ? style.backgroundColor : undefined],
  ]) {
    if (value !== undefined) {
      if (isGoogleDocsOptionalColor(value)) {
        colors[key] = structuredClone(value);
      } else {
        warn(warnings, `An unsupported Google ${key} was omitted.`);
      }
    }
  }
  if (Object.values(colors).some((value) => value !== null)) {
    marks.push({ type: 'googleDocsColor', attrs: colors });
  }
  if (style.fontSize || style.weightedFontFamily || style.baselineOffset) {
    warn(warnings, 'Font sizes, fonts, and baseline offsets are not preserved.');
  }
  return marks;
}

function appendText(content, text, marks) {
  if (!text) {
    return;
  }
  const previous = content.at(-1);
  if (previous?.type === 'text' && JSON.stringify(previous.marks || []) === JSON.stringify(marks)) {
    previous.text += text;
  } else {
    content.push({ type: 'text', text, ...(marks.length ? { marks } : {}) });
  }
}

function readParagraph(paragraph, source, warnings) {
  const name = paragraph.paragraphStyle?.namedStyleType || 'NORMAL_TEXT';
  const heading = /^HEADING_([1-6])$/.exec(name);
  const node = heading
    ? { type: 'heading', attrs: { level: Number(heading[1]) } }
    : { type: 'paragraph' };
  if (!heading && name !== 'NORMAL_TEXT') {
    warn(warnings, `Google paragraph style ${name} was normalized to a paragraph.`);
  }
  const inherited = { ...namedStyle(source, 'NORMAL_TEXT'), ...namedStyle(source, name) };
  const inlines = [];
  for (const element of paragraph.elements || []) {
    if (element.textRun) {
      const style = { ...inherited, ...element.textRun.textStyle };
      const text = element.textRun.content;
      if (typeof text !== 'string') {
        throw new Error('Google text run has invalid content.');
      }
      appendText(inlines, text, readMarks(style, warnings));
    } else {
      const kind = Object.keys(element).find((key) => !['startIndex', 'endIndex'].includes(key));
      warn(warnings, `Google inline element ${kind || 'unknown'} was omitted.`);
    }
  }
  const last = inlines.at(-1);
  if (last?.text.endsWith('\n')) {
    last.text = last.text.slice(0, -1);
    if (!last.text) {
      inlines.pop();
    }
  }
  if (inlines.some((item) => item.text.includes('\n'))) {
    warn(warnings, 'Line breaks inside a Google paragraph were normalized to spaces.');
    for (const item of inlines) {
      item.text = item.text.replace(/\n/g, ' ');
    }
  }
  if (inlines.length) {
    node.content = inlines;
  }
  if (paragraph.positionedObjectIds?.length) {
    warn(warnings, 'Positioned images and objects were omitted.');
  }
  return node;
}

function listKind(source, bullet, warnings) {
  const level = bullet.nestingLevel || 0;
  const definition = source.lists?.[bullet.listId]?.listProperties?.nestingLevels?.[level];
  if (!definition) {
    warn(warnings, 'A list definition was missing; its paragraphs were kept as ordinary text.');
    return null;
  }
  if (definition.startNumber && definition.startNumber !== 1) {
    warn(warnings, 'Custom list starting numbers were normalized to 1.');
  }
  if (
    definition.glyphType &&
    !['GLYPH_TYPE_UNSPECIFIED', 'DECIMAL'].includes(definition.glyphType)
  ) {
    warn(warnings, 'Custom ordered-list numbering was normalized to decimal.');
  }
  return definition.glyphType && definition.glyphType !== 'GLYPH_TYPE_UNSPECIFIED'
    ? 'orderedList'
    : 'bulletList';
}

function readBlocks(elements, source, warnings) {
  const result = [];
  const stack = [];
  for (const element of elements) {
    if (element.paragraph) {
      const paragraph = readParagraph(element.paragraph, source, warnings);
      const bullet = element.paragraph.bullet;
      const level = bullet?.nestingLevel || 0;
      const kind = bullet && listKind(source, bullet, warnings);
      if (!kind || !Number.isInteger(level) || level < 0 || level > stack.length || level > 8) {
        if (kind) {
          warn(warnings, 'An unsupported list nesting level was kept as an ordinary paragraph.');
        }
        stack.length = 0;
        result.push(paragraph);
        continue;
      }
      while (
        stack.length > level + 1 ||
        (stack.length === level + 1 &&
          (stack.at(-1).id !== bullet.listId || stack.at(-1).node.type !== kind))
      ) {
        stack.pop();
      }
      if (stack.length === level) {
        const list = { type: kind, content: [] };
        if (level) {
          stack.at(-1).node.content.at(-1).content.push(list);
        } else {
          result.push(list);
        }
        stack.push({ id: bullet.listId, node: list });
      }
      if (paragraph.type === 'heading') {
        warn(warnings, 'Headings in Google lists were normalized to paragraphs.');
        paragraph.type = 'paragraph';
        delete paragraph.attrs;
      }
      stack.at(-1).node.content.push({ type: 'listItem', content: [paragraph] });
    } else if (element.table) {
      stack.length = 0;
      const rows = (element.table.tableRows || []).map((row) => ({
        type: 'tableRow',
        content: (row.tableCells || []).map((cell) => {
          if (cell.tableCellStyle?.rowSpan > 1 || cell.tableCellStyle?.columnSpan > 1) {
            warn(warnings, 'Merged table cells were normalized.');
          }
          const content = readBlocks(cell.content || [], source, warnings);
          return { type: 'tableCell', content: content.length ? content : [{ type: 'paragraph' }] };
        }),
      }));
      if (rows.length && rows.every((row) => row.content.length)) {
        result.push({ type: 'table', content: rows });
      } else {
        warn(warnings, 'An empty Google table was omitted.');
      }
    } else if (!element.sectionBreak) {
      stack.length = 0;
      const kind = Object.keys(element).find((key) => !['startIndex', 'endIndex'].includes(key));
      warn(warnings, `Google structural element ${kind || 'unknown'} was omitted.`);
    }
  }
  return result;
}

export function googleDocsToTagDocument(googleDocument) {
  const source = googleBody(googleDocument);
  const warnings = new Set();
  const pending = [source];
  let visited = 0;
  while (pending.length) {
    const item = pending.pop();
    if (!item || typeof item !== 'object') {
      continue;
    }
    if (++visited > 200000) {
      throw new Error('Google document is too complex to convert.');
    }
    for (const [key, value] of Object.entries(item)) {
      if (key.startsWith('suggested') && value && Object.keys(value).length) {
        warn(
          warnings,
          'Google suggestions were not preserved; review the requested suggestions view.'
        );
      }
      if (value && typeof value === 'object') {
        pending.push(value);
      }
    }
  }
  for (const key of ['headers', 'footers', 'footnotes', 'positionedObjects']) {
    if (source[key] && Object.keys(source[key]).length) {
      warn(warnings, `Google ${key} were omitted.`);
    }
  }
  const blocks = readBlocks(source.body?.content || [], source, warnings);
  const document = createTagDocument({
    type: 'doc',
    content: blocks.length ? blocks : [{ type: 'paragraph' }],
  });
  serializeTagDocument(document);
  return { document, warnings: [...warnings] };
}

function writeTextStyle(marks, warnings) {
  const style = {};
  const googleColors = marks?.find((mark) => mark.type === 'googleDocsColor')?.attrs;
  for (const mark of marks || []) {
    const google = MARKS.find(([, type]) => type === mark.type);
    if (google) {
      style[google[0]] = true;
    } else if (mark.type === 'highlight') {
      style.backgroundColor = { color: { rgbColor: { red: 1, green: 1, blue: 0 } } };
    } else if (mark.type === 'link' && mark.attrs?.href) {
      style.link = { url: mark.attrs.href };
      if (Object.keys(mark.attrs).some((key) => key !== 'href' && mark.attrs[key] != null)) {
        warn(warnings, 'Link attributes other than the URL were omitted.');
      }
    } else if (mark.type !== 'googleDocsColor') {
      warn(warnings, `TagDoc mark ${mark.type} was omitted.`);
    }
  }
  if (googleColors?.foregroundColor != null) {
    style.foregroundColor = structuredClone(googleColors.foregroundColor);
  }
  if (style.backgroundColor && googleColors?.backgroundColor != null) {
    style.backgroundColor = structuredClone(googleColors.backgroundColor);
  }
  return style;
}

function writeParagraph(node, warnings, bullet) {
  const elements = [];
  const addText = (content, textStyle) => {
    if (!content) {
      return;
    }
    const previous = elements.at(-1)?.textRun;
    if (previous && JSON.stringify(previous.textStyle) === JSON.stringify(textStyle)) {
      previous.content += content;
    } else {
      elements.push({ textRun: { content, textStyle } });
    }
  };
  for (const inline of node.content || []) {
    if (inline.type === 'text') {
      const content = inline.text.replace(/[\n\r]/g, ' ');
      if (content !== inline.text) {
        warn(warnings, 'Line breaks inside text were normalized to spaces.');
      }
      addText(content, writeTextStyle(inline.marks, warnings));
    } else if (inline.type === 'hardBreak') {
      warn(warnings, 'Hard line breaks were normalized to spaces.');
      addText(' ', {});
    } else if (inline.type === 'wikiLink') {
      const attrs = inline.attrs || {};
      const label =
        attrs.alias || `${attrs.target || ''}${attrs.heading ? ` > ${attrs.heading}` : ''}`;
      if (label) {
        addText(label, writeTextStyle(inline.marks, warnings));
      }
      warn(warnings, 'Wiki links were converted to plain text.');
    } else {
      throw new Error(`Unsupported TagDoc inline node: ${inline.type}.`);
    }
  }
  if (node.type === 'citation') {
    if (!elements.length) {
      const label = citationLabel(node.attrs || {});
      if (label) {
        addText(label, {});
      }
    }
    warn(warnings, 'Citation fields were converted to visible text.');
  }
  elements.push({ textRun: { content: '\n', textStyle: {} } });
  return {
    paragraph: {
      elements,
      paragraphStyle: {
        namedStyleType:
          node.type === 'heading' ? `HEADING_${node.attrs?.level ?? 1}` : 'NORMAL_TEXT',
      },
      ...(bullet ? { bullet } : {}),
    },
  };
}

function writeBlocks(blocks, warnings, state, listContext = null) {
  const result = [];
  for (const node of blocks) {
    if (['paragraph', 'heading', 'citation'].includes(node.type)) {
      result.push(writeParagraph(node, warnings, listContext));
    } else if (node.type === 'card' || node.type === 'blockquote') {
      warn(warnings, `${node.type} structure was flattened.`);
      result.push(...writeBlocks(node.content || [], warnings, state, listContext));
    } else if (node.type === 'bulletList' || node.type === 'orderedList') {
      const level = listContext ? listContext.nestingLevel + 1 : 0;
      if (level > 8) {
        throw new Error('Google Docs supports at most nine list nesting levels.');
      }
      const listId = listContext?.listId || `list-${++state.nextList}`;
      if (node.attrs?.start && node.attrs.start !== 1) {
        warn(warnings, 'Custom list starting numbers were normalized to 1.');
      }
      if (!state.lists[listId]) {
        state.lists[listId] = {
          listProperties: { nestingLevels: Array.from({ length: 9 }, () => ({})) },
        };
        state.listKinds[listId] = {};
      }
      const kinds = state.listKinds[listId];
      if (kinds[level] && kinds[level] !== node.type) {
        warn(warnings, 'Mixed list styles at the same nesting level were normalized.');
      } else {
        kinds[level] = node.type;
        state.lists[listId].listProperties.nestingLevels[level] =
          node.type === 'orderedList' ? { glyphType: 'DECIMAL' } : { glyphSymbol: '•' };
      }
      for (const item of node.content || []) {
        const children = item.content || [];
        if (
          children.filter((child) => ['paragraph', 'heading', 'citation'].includes(child.type))
            .length > 1
        ) {
          warn(warnings, 'Multiple paragraphs in a list item were converted to separate items.');
        }
        result.push(...writeBlocks(children, warnings, state, { listId, nestingLevel: level }));
      }
    } else if (node.type === 'table') {
      result.push({
        table: {
          tableRows: (node.content || []).map((row) => ({
            tableCells: (row.content || []).map((cell) => {
              if (
                cell.type === 'tableHeader' ||
                cell.attrs?.colspan > 1 ||
                cell.attrs?.rowspan > 1
              ) {
                warn(warnings, 'Table headers and merged cells were normalized.');
              }
              return { content: writeBlocks(cell.content || [], warnings, state) };
            }),
          })),
        },
      });
    } else if (node.type === 'codeBlock') {
      warn(warnings, 'Code blocks were converted to paragraphs.');
      result.push(writeParagraph({ type: 'paragraph', content: node.content }, warnings));
    } else if (node.type === 'taskList') {
      warn(warnings, 'Task lists were converted to bulleted lists; checked state was omitted.');
      result.push(...writeBlocks([{ type: 'bulletList', content: node.content }], warnings, state));
    } else if (
      node.type === 'horizontalRule' ||
      node.type === 'cardMarker' ||
      node.type === 'evidenceCheckupComment'
    ) {
      warn(warnings, `TagDoc ${node.type} was omitted.`);
    } else {
      throw new Error(`Unsupported TagDoc block node: ${node.type}.`);
    }
  }
  return result;
}

export function tagDocumentToGoogleDocs(tagDocument) {
  const document = parseTagDocument(serializeTagDocument(tagDocument));
  const warnings = new Set();
  if (Object.keys(document.metadata).length) {
    warn(warnings, 'TagDoc metadata was omitted.');
  }
  const state = { lists: {}, listKinds: {}, nextList: 0 };
  let content = writeBlocks(document.content.content, warnings, state);
  if (!content.length) {
    content = [writeParagraph({ type: 'paragraph' }, warnings)];
  }
  return { document: { body: { content }, lists: state.lists }, warnings: [...warnings] };
}

export function tagDocumentToGoogleDocsRequests(tagDocument) {
  const converted = tagDocumentToGoogleDocs(tagDocument);
  const paragraphs = converted.document.body.content;
  if (paragraphs.some((element) => !element.paragraph)) {
    throw new Error(
      'Writing tables to Google Docs requires a staged update and is not supported yet.'
    );
  }
  if (paragraphs.some((element) => element.paragraph.bullet?.nestingLevel)) {
    throw new Error('Writing nested lists to Google Docs is not supported yet.');
  }
  const chunks = [];
  const styleRequests = [];
  const paragraphRequests = [];
  const bulletRanges = [];
  let index = 1;
  for (const { paragraph } of paragraphs) {
    const start = index;
    for (const { textRun } of paragraph.elements) {
      const { content, textStyle } = textRun;
      chunks.push(content);
      if (content !== '\n') {
        const style = {
          bold: !!textStyle.bold,
          italic: !!textStyle.italic,
          underline: !!textStyle.underline,
          strikethrough: !!textStyle.strikethrough,
          ...(textStyle.foregroundColor ? { foregroundColor: textStyle.foregroundColor } : {}),
          ...(textStyle.backgroundColor ? { backgroundColor: textStyle.backgroundColor } : {}),
          ...(textStyle.link ? { link: textStyle.link } : {}),
        };
        styleRequests.push({
          updateTextStyle: {
            range: { startIndex: index, endIndex: index + content.length },
            textStyle: style,
            fields: [
              'bold',
              'italic',
              'underline',
              'strikethrough',
              'backgroundColor',
              'link',
              ...(textStyle.foregroundColor ? ['foregroundColor'] : []),
            ].join(','),
          },
        });
      }
      index += content.length;
    }
    paragraphRequests.push({
      updateParagraphStyle: {
        range: { startIndex: start, endIndex: index },
        paragraphStyle: paragraph.paragraphStyle,
        fields: 'namedStyleType',
      },
    });
    if (paragraph.bullet) {
      const list = converted.document.lists[paragraph.bullet.listId];
      const type = list.listProperties.nestingLevels[0].glyphType
        ? 'NUMBERED_DECIMAL_ALPHA_ROMAN'
        : 'BULLET_DISC_CIRCLE_SQUARE';
      const previous = bulletRanges.at(-1);
      if (previous?.endIndex === start && previous.listId === paragraph.bullet.listId) {
        previous.endIndex = index;
      } else {
        bulletRanges.push({
          startIndex: start,
          endIndex: index,
          listId: paragraph.bullet.listId,
          type,
        });
      }
    }
  }
  const text = chunks.join('').slice(0, -1);
  if (/[\u0000-\u0008\u000c-\u001f\ue000-\uf8ff]/.test(text)) {
    throw new Error(
      'Google Docs cannot preserve control or private-use characters in this document.'
    );
  }
  const requests = [];
  if (text) {
    requests.push({ insertText: { location: { index: 1 }, text } });
  }
  requests.push(...paragraphRequests, ...styleRequests);
  for (const { startIndex, endIndex, type } of bulletRanges) {
    requests.push({
      createParagraphBullets: {
        range: { startIndex, endIndex },
        bulletPreset: type,
      },
    });
  }
  return { requests, warnings: converted.warnings };
}
