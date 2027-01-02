import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

const highlightStyle = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.7em', fontWeight: '700', color: 'var(--h1)' },
  { tag: t.heading2, fontSize: '1.45em', fontWeight: '700', color: 'var(--h2)' },
  { tag: t.heading3, fontSize: '1.25em', fontWeight: '700', color: 'var(--h3)' },
  { tag: t.heading4, fontSize: '1.1em', fontWeight: '700', color: 'var(--h4)' },
  { tag: [t.heading5, t.heading6], fontWeight: '700' },
  { tag: t.strong, fontWeight: '700', color: 'var(--text-strong)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, class: 'cm-link' },
  { tag: t.url, class: 'cm-url' },
  { tag: t.monospace, fontFamily: 'var(--font-mono)', color: 'var(--code)' },
  { tag: t.quote, color: 'var(--text-muted)', fontStyle: 'italic' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--text-faint)' },
  { tag: t.list, color: 'var(--accent)' },
  { tag: t.propertyName, color: 'var(--accent)' },
  { tag: t.string, color: 'var(--text-strong)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--code)' },
  { tag: t.punctuation, color: 'var(--text-muted)' },
]);

export const editorHighlighting = syntaxHighlighting(highlightStyle);

export const settingsCodeMirrorTheme = EditorView.theme(
  {
    '&': { color: 'var(--text)' },
    '.cm-content': { caretColor: 'var(--accent)', color: 'var(--text)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
      backgroundColor: 'var(--selection) !important',
    },
    '.cm-content ::selection': {
      backgroundColor: 'var(--selection) !important',
      color: 'var(--selection-text) !important',
    },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
    '.cm-tooltip': {
      backgroundColor: 'var(--bg-elevated)',
      border: '1px solid var(--border)',
      color: 'var(--text)',
    },
    '.cm-tooltip-autocomplete ul': { backgroundColor: 'var(--bg-elevated)', color: 'var(--text)' },
    '.cm-tooltip-autocomplete ul li': {
      backgroundColor: 'var(--bg-elevated)',
      color: 'var(--text)',
    },
    '.cm-tooltip-autocomplete ul li[aria-selected]': {
      backgroundColor: 'var(--bg-hover)',
      color: 'var(--text-strong)',
      borderLeft: '2px solid var(--accent)',
    },
    '.cm-completionLabel': { color: 'inherit' },
    '.cm-completionDetail': { color: 'var(--text-muted)' },
    '.cm-tooltip-autocomplete ul li[aria-selected] .cm-completionDetail': {
      color: 'var(--text-strong)',
    },
    '.cm-completionMatchedText': {
      color: 'inherit',
      fontWeight: '700',
      textDecoration: 'underline',
    },
  },
  { dark: true }
);
