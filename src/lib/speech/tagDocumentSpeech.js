import { spokenCitations } from '../evidence/citation.js';
import { parseTagDocument, serializeTagDocument } from '../editor/tagDocument.js';
import { speechStats } from './readTime.js';

export function appendSpeechCard(source, card, sourcePath) {
  if (!sourcePath || typeof sourcePath !== 'string' || card?.type !== 'card') {
    throw new Error('Choose a structured card and its source document.');
  }
  const document = parseTagDocument(source);
  document.content.content ||= [];
  document.content.content.push(
    {
      type: 'paragraph',
      content: [{ type: 'wikiLink', attrs: { target: sourcePath, alias: sourcePath } }],
    },
    card
  );
  return serializeTagDocument(document);
}

export function tagDocumentSpeechText(source, scope) {
  if (scope !== 'full' && scope !== 'evidence') {
    throw new Error('Unknown reading scope.');
  }

  const document = parseTagDocument(source);
  function text(node) {
    if (node.type === 'text') {
      return node.text;
    }
    if (node.type === 'hardBreak') {
      return '\n';
    }
    if (node.type === 'wikiLink') {
      return node.attrs?.alias || node.attrs?.target || '';
    }
    return (node.content || []).map(text).join('');
  }
  function visit(node) {
    if (node.type === 'evidenceCheckupComment' || node.type === 'cardMarker') {
      return '';
    }
    if (scope === 'full') {
      if (node.type === 'text' || node.type === 'hardBreak' || node.type === 'wikiLink') {
        return text(node);
      }
      const children = (node.content || []).map(visit).join('');
      return ['paragraph', 'heading', 'citation'].includes(node.type)
        ? `\n${children}\n`
        : children;
    }
    if (node.type === 'citation') {
      const lead =
        node.attrs?.author && node.attrs?.year
          ? `${node.attrs.author} ${node.attrs.year}`
          : text(node);
      return `\n${spokenCitations(`**${lead}**`)}\n`;
    }
    if (node.type === 'text') {
      return node.marks?.some((mark) => mark.type === 'highlight') ? node.text : ' ';
    }
    if (node.type === 'hardBreak') {
      return '\n';
    }
    const children = (node.content || []).map(visit).join('');
    return ['paragraph', 'heading'].includes(node.type) ? `\n${children}\n` : children;
  }
  return visit(document.content)
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

export function tagDocumentStats(source) {
  const document = parseTagDocument(source);
  let cards = 0;
  const text = (node, highlightsOnly = false) => {
    if (['evidenceCheckupComment', 'cardMarker'].includes(node.type)) {
      return '';
    }
    if (node.type === 'card' && !highlightsOnly) {
      cards++;
    }
    if (node.type === 'heading' || (highlightsOnly && node.type === 'citation')) {
      return '';
    }
    if (node.type === 'text') {
      return !highlightsOnly || node.marks?.some((mark) => mark.type === 'highlight')
        ? node.text
        : ' ';
    }
    if (node.type === 'wikiLink') {
      return highlightsOnly ? ' ' : node.attrs?.alias || node.attrs?.target || '';
    }
    if (node.type === 'hardBreak') {
      return '\n';
    }
    const children = (node.content || []).map((child) => text(child, highlightsOnly)).join('');
    return ['paragraph', 'citation', 'codeBlock'].includes(node.type) ? `${children}\n` : children;
  };
  const body = text(document.content);
  const highlighted = text(document.content, true);
  const count = (value) => (value.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
  return {
    ...speechStats(tagDocumentSpeechText(source, 'evidence')),
    cards,
    words: count(body),
    highlighted: count(highlighted),
  };
}
