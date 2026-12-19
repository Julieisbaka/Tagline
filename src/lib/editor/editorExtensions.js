// CodeMirror diagnostics, highlighting, and theme.
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

export const extensionDiagnosticsEffect = StateEffect.define();
export const extensionDiagnostics = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(extensionDiagnosticsEffect)) {
        value = Decoration.set(
          effect.value.flatMap(({ from, to, message, severity, extensionId, quickFix }) =>
            from >= 0 && to > from && to <= transaction.newDoc.length
              ? [
                  Decoration.mark({
                    class: `extension-diagnostic extension-diagnostic-${severity}`,
                    attributes: {
                      title: message,
                      ...(quickFix
                        ? {
                            'data-extension-id': extensionId,
                            'data-extension-command': quickFix.command,
                            'data-extension-quick-fix-token': quickFix.token,
                            'data-diagnostic-from': String(from),
                            'data-diagnostic-to': String(to),
                          }
                        : {}),
                    },
                  }).range(from, to),
                ]
              : []
          )
        );
      }
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// Return the [[link]] target under a document position, if any.
/** Find the wiki-link target and optional heading at a CodeMirror document position. @param {object} state @param {number} pos @returns {{target:string,heading:string}|null} */
export function linkAt(state, pos) {
  const line = state.doc.lineAt(pos);
  const re = /\[\[([^\]|#]+)(#[^\]|]*)?(\|[^\]]*)?\]\]/g;
  for (const m of line.text.matchAll(re)) {
    const from = line.from + m.index;
    if (pos >= from && pos <= from + m[0].length) {
      return { target: m[1].trim(), heading: (m[2] || '').slice(1) };
    }
  }
  return null;
}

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

export const editorTheme = [
  EditorView.theme(
    {
      '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--text)' },
      '.cm-scroller': {
        fontFamily: 'var(--font-text)',
        fontSize: 'var(--editor-font-size)',
        lineHeight: 'var(--visual-line-height, 1.65)',
      },
      '.cm-content': {
        padding: '24px 28px 40vh',
        caretColor: 'var(--accent)',
        color: 'var(--text)',
      },
      '.cm-line': { padding: '0 4px' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
        backgroundColor: 'var(--selection) !important',
      },
      '.cm-content ::selection': {
        color: 'var(--selection-text)',
      },
      '.cm-activeLine': { backgroundColor: 'transparent' },
      '.cm-gutters': {
        backgroundColor: 'var(--bg-secondary)',
        color: 'var(--text-muted)',
        borderRight: '1px solid var(--border)',
      },
      '.cm-searchMatch': {
        backgroundColor: 'var(--highlight-bg)',
        color: 'var(--highlight-text)',
        outline: '1px solid var(--border)',
      },
      '.cm-searchMatch-selected': {
        backgroundColor: 'var(--highlight-bg)',
        color: 'var(--highlight-text)',
        outline: '2px solid var(--accent)',
      },
    },
    { dark: true }
  ),
  editorHighlighting,
  settingsCodeMirrorTheme,
];
