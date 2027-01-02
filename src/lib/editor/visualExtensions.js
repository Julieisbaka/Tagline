import { Extension, Mark, Node, mergeAttributes, nodeInputRule } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import FindAndReplace from '@tiptap/extension-find-and-replace';
import Highlight from '@tiptap/extension-highlight';
import { TableKit } from '@tiptap/extension-table';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Underline } from '@tiptap/extension-underline';
import { Blockquote } from '@tiptap/extension-blockquote';
import { Bold } from '@tiptap/extension-bold';
import { Code } from '@tiptap/extension-code';
import { CodeBlock } from '@tiptap/extension-code-block';
import { Document } from '@tiptap/extension-document';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Heading } from '@tiptap/extension-heading';
import { HorizontalRule } from '@tiptap/extension-horizontal-rule';
import { Italic } from '@tiptap/extension-italic';
import { Link } from '@tiptap/extension-link';
import { BulletList, ListItem, ListKeymap, OrderedList } from '@tiptap/extension-list';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Strike } from '@tiptap/extension-strike';
import { Text } from '@tiptap/extension-text';
import { Dropcursor, Gapcursor, UndoRedo } from '@tiptap/extensions';

/**
 * Tiptap inline atom node representing a parsed internal wiki link.
 * @type {import('@tiptap/core').Node}
 */
export const WikiLink = Node.create({
  name: 'wikiLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return {
      target: { default: '' },
      heading: { default: '' },
      alias: { default: '' },
      embed: { default: false },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-wiki-link]',
        getAttrs: (el) => ({
          target: el.dataset.target,
          heading: el.dataset.heading,
          alias: el.dataset.alias,
          embed: el.dataset.embed === 'true',
        }),
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    const a = node.attrs;
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-wiki-link': '',
        'data-target': a.target,
        'data-heading': a.heading,
        'data-alias': a.alias,
        'data-embed': String(a.embed),
        class: 'internal-link',
      }),
      a.alias || a.target + (a.heading ? ` > ${a.heading}` : ''),
    ];
  },
  addInputRules() {
    return [
      nodeInputRule({
        find: /(!?)\[\[([^\]|#\n]+)(?:#([^\]|\n]*))?(?:\|([^\]\n]*))?\]\]$/,
        type: this.type,
        getAttributes: (m) => ({
          target: m[2],
          heading: m[3] || '',
          alias: m[4] || '',
          embed: !!m[1],
        }),
      }),
    ];
  },
});

export const EvidenceCheckupComment = Node.create({
  name: 'evidenceCheckupComment',
  group: 'block',
  atom: true,
  addAttributes() {
    return { category: { default: 'citation' }, text: { default: '' } };
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-evidence-checkup-comment]',
        getAttrs: (element) => ({
          category: element.dataset.category,
          text: element.dataset.text,
        }),
      },
    ];
  },
  renderHTML({ node }) {
    return [
      'div',
      {
        'data-evidence-checkup-comment': '',
        'data-category': node.attrs.category,
        'data-text': node.attrs.text,
        class: 'evidence-editor-comment',
        contenteditable: 'false',
      },
      `Evidence checkup: ${node.attrs.text}`,
    ];
  },
});

function visibleHighlight(value) {
  const color = value.trim().toLowerCase().replace(/\s+/g, '');
  return !/^(?:transparent|none|initial|inherit|unset|white|#fff(?:fff)?|rgba?\(255,255,255(?:,1(?:\.0+)?)?\)|rgba\([^)]*,0(?:\.0+)?\))$/.test(
    color
  );
}

const ClipboardHighlight = Highlight.extend({
  parseHTML() {
    return [
      { tag: 'mark' },
      {
        style: 'background-color',
        getAttrs: (value) => (visibleHighlight(value) ? null : false),
      },
      {
        style: 'background-color',
        getAttrs: (value) => (visibleHighlight(value) ? false : null),
        clearMark: (mark) => mark.type.name === 'highlight',
      },
    ];
  },
}).configure({ HTMLAttributes: { style: 'background-color: #ffff00' } });

export function isGoogleDocsOptionalColor(value) {
  const object = (item) => item !== null && typeof item === 'object' && !Array.isArray(item);
  if (!object(value) || Object.keys(value).some((key) => key !== 'color')) {
    return false;
  }
  if (!Object.hasOwn(value, 'color')) {
    return true;
  }
  const color = value.color;
  if (
    !object(color) ||
    Object.keys(color).some((key) => key !== 'rgbColor') ||
    !object(color.rgbColor)
  ) {
    return false;
  }
  return Object.entries(color.rgbColor).every(
    ([key, channel]) =>
      ['red', 'green', 'blue'].includes(key) &&
      typeof channel === 'number' &&
      Number.isFinite(channel) &&
      channel >= 0 &&
      channel <= 1
  );
}

export const GoogleDocsColor = Mark.create({
  name: 'googleDocsColor',
  addAttributes() {
    return {
      foregroundColor: { default: null, rendered: false },
      backgroundColor: { default: null, rendered: false },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-tagline-google-docs-color]',
        getAttrs(element) {
          try {
            const attrs = JSON.parse(element.getAttribute('data-tagline-google-docs-color'));
            if (
              !attrs ||
              typeof attrs !== 'object' ||
              Array.isArray(attrs) ||
              Object.keys(attrs).some(
                (key) => !['foregroundColor', 'backgroundColor'].includes(key)
              ) ||
              ['foregroundColor', 'backgroundColor'].some(
                (key) => attrs[key] != null && !isGoogleDocsOptionalColor(attrs[key])
              )
            ) {
              return false;
            }
            return attrs;
          } catch {
            return false;
          }
        },
      },
    ];
  },
  renderHTML({ mark }) {
    return ['span', { 'data-tagline-google-docs-color': JSON.stringify(mark.attrs) }, 0];
  },
});

export const CardMarker = Node.create({
  name: 'cardMarker',
  group: 'block',
  atom: true,
  addAttributes() {
    return { kind: { default: 'start' } };
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-card-marker]',
        getAttrs: (element) => ({ kind: element.dataset.cardMarker }),
      },
    ];
  },
  renderHTML({ node }) {
    return [
      'div',
      {
        'data-card-marker': node.attrs.kind,
        class: 'evidence-editor-comment',
        contenteditable: 'false',
      },
      `Card ${node.attrs.kind}`,
    ];
  },
});

/**
 * Create the visual-editor extensions used by the app.
 * @returns {object[]} - An array of configured Tiptap extensions.
 */
export function visualExtensions() {
  return [
    EditorDiagnostics,
    Blockquote,
    Bold,
    BulletList,
    Code,
    CodeBlock,
    Document,
    Dropcursor,
    Gapcursor,
    HardBreak,
    Heading,
    UndoRedo,
    HorizontalRule,
    Italic,
    Link.configure({ openOnClick: false }),
    ListItem,
    ListKeymap,
    OrderedList,
    Paragraph,
    Strike,
    Text,
    Underline,
    ClipboardHighlight,
    GoogleDocsColor,
    TableKit,
    TaskList,
    TaskItem.configure({ nested: true }),
    WikiLink,
    EvidenceCheckupComment,
    CardMarker,
    FindAndReplace.configure({ injectCSS: false, searchDebounceMs: 0 }),
  ];
}

const diagnosticsKey = new PluginKey('taglineExtensionDiagnostics');
const EditorDiagnostics = Extension.create({
  name: 'taglineExtensionDiagnostics',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: diagnosticsKey,
        state: {
          init: () => DecorationSet.empty,
          apply(transaction, decorations) {
            const diagnostics = transaction.getMeta(diagnosticsKey);
            if (diagnostics) {
              return DecorationSet.create(
                transaction.doc,
                diagnostics.flatMap(({ from, to, message, severity, extensionId, quickFix }) =>
                  from >= 0 && to > from && to <= transaction.doc.content.size
                    ? [
                        Decoration.inline(from, to, {
                          class: `extension-diagnostic extension-diagnostic-${severity}`,
                          title: message,
                          ...(quickFix
                            ? {
                                'data-extension-id': extensionId,
                                'data-extension-command': quickFix.command,
                                'data-extension-quick-fix-token': quickFix.token,
                              }
                            : {}),
                        }),
                      ]
                    : []
                )
              );
            }
            return decorations.map(transaction.mapping, transaction.doc);
          },
        },
        props: { decorations: (state) => diagnosticsKey.getState(state) },
      }),
    ];
  },
});

export function setVisualDiagnostics(editor, diagnostics) {
  if (!editor?.view) {
    return;
  }
  editor.view.dispatch(editor.state.tr.setMeta(diagnosticsKey, diagnostics));
}
