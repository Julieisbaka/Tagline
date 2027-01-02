import { generateHTML } from '@tiptap/core';
import DOMPurify from 'dompurify';
import { Card, Citation } from './debateNodes.js';
import { parseTagDocument } from './tagDocument.js';
import { visualExtensions } from './visualExtensions.js';

const UNSAFE_TAGS = [
  'style',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'img',
  'audio',
  'video',
  'source',
  'track',
];

export function renderTagDocumentContentHtml(docContent) {
  return DOMPurify.sanitize(generateHTML(docContent, [...visualExtensions(), Card, Citation]), {
    FORBID_TAGS: UNSAFE_TAGS,
  });
}

export function renderTagDocumentHtml(content) {
  return renderTagDocumentContentHtml(parseTagDocument(content).content);
}
