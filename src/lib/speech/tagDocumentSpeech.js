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

const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

function plainNodeText(node) {
  if (node.type === 'text') {
    return node.text;
  }
  if (node.type === 'hardBreak') {
    return '\n';
  }
  if (node.type === 'wikiLink') {
    return node.attrs?.alias || node.attrs?.target || '';
  }
  return (node.content || []).map(plainNodeText).join('');
}

function normalizeSpeechText(value) {
  return value
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

export function tagDocumentSpeechTextFromDocument(document, scope) {
  if (scope !== 'full' && scope !== 'evidence') {
    throw new Error('Unknown reading scope.');
  }

  function visit(node) {
    if (node.type === 'evidenceCheckupComment' || node.type === 'cardMarker') {
      return '';
    }
    if (scope === 'full') {
      if (node.type === 'text' || node.type === 'hardBreak' || node.type === 'wikiLink') {
        return plainNodeText(node);
      }
      const children = (node.content || []).map(visit).join('');
      return ['paragraph', 'heading', 'citation'].includes(node.type)
        ? `\n${children}\n`
        : children;
    }
    if (node.type === 'citation') {
      const lead = [node.attrs?.author, node.attrs?.year].filter(Boolean).join(' ');
      return `\n${lead || plainNodeText(node)}\n`;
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

  return normalizeSpeechText(visit(document.content));
}

export function tagDocumentSpeechText(source, scope) {
  if (scope !== 'full' && scope !== 'evidence') {
    throw new Error('Unknown reading scope.');
  }
  return tagDocumentSpeechTextFromDocument(parseTagDocument(source), scope);
}

export function tagDocumentStatsFromDocument(document) {
  let cards = 0;
  const bodyParts = [];
  const highlightedParts = [];
  const evidenceParts = [];

  function walk(node, inHeading, inCitation) {
    const { type } = node;
    if (type === 'evidenceCheckupComment' || type === 'cardMarker') {
      return;
    }
    if (type === 'card') {
      cards++;
    }
    if (type === 'text') {
      const hasHighlight = node.marks?.some((mark) => mark.type === 'highlight');
      if (!inHeading) {
        bodyParts.push(node.text);
        if (!inCitation) {
          highlightedParts.push(hasHighlight ? node.text : ' ');
        }
      }
      if (!inCitation) {
        evidenceParts.push(hasHighlight ? node.text : ' ');
      }
      return;
    }
    if (type === 'wikiLink') {
      if (!inHeading) {
        bodyParts.push(node.attrs?.alias || node.attrs?.target || '');
        if (!inCitation) {
          highlightedParts.push(' ');
        }
      }
      return;
    }
    if (type === 'hardBreak') {
      if (!inHeading) {
        bodyParts.push('\n');
        if (!inCitation) {
          highlightedParts.push('\n');
        }
      }
      if (!inCitation) {
        evidenceParts.push('\n');
      }
      return;
    }

    const isHeading = type === 'heading';
    const isCitation = type === 'citation';
    const nextInHeading = inHeading || isHeading;
    const nextInCitation = inCitation || isCitation;

    if (isCitation && !inCitation) {
      const lead = [node.attrs?.author, node.attrs?.year].filter(Boolean).join(' ');
      evidenceParts.push('\n', lead || plainNodeText(node), '\n');
    } else if (!inCitation && (type === 'paragraph' || isHeading)) {
      evidenceParts.push('\n');
    }

    if (node.content) {
      for (const child of node.content) {
        walk(child, nextInHeading, nextInCitation);
      }
    }

    if (!inHeading && (type === 'paragraph' || isCitation || type === 'codeBlock')) {
      bodyParts.push('\n');
      if (!inCitation && !isCitation) {
        highlightedParts.push('\n');
      }
    }
    if (!inCitation && !isCitation && (type === 'paragraph' || isHeading)) {
      evidenceParts.push('\n');
    }
  }

  walk(document.content, false, false);
  const count = (value) => (value.match(WORD_PATTERN) || []).length;
  return {
    ...speechStats(normalizeSpeechText(evidenceParts.join(''))),
    cards,
    words: count(bodyParts.join('')),
    highlighted: count(highlightedParts.join('')),
  };
}

export function tagDocumentStats(source) {
  return tagDocumentStatsFromDocument(parseTagDocument(source));
}
