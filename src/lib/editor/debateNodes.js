import { Node, mergeAttributes } from '@tiptap/core';

export const CITATION_ATTRIBUTES = ['author', 'year', 'title', 'publication', 'url', 'accessed'];

export function selectedCard(selection) {
  if (selection.node?.type.name === 'card') {
    return selection.node;
  }
  for (let depth = selection.$from.depth; depth > 0; depth--) {
    const node = selection.$from.node(depth);
    if (node.type.name === 'card') {
      return node;
    }
  }
  return null;
}

export function citationLabel(values) {
  return [
    [values.author, values.year].filter(Boolean).join(' '),
    values.title,
    values.publication,
    values.url,
    values.accessed ? `Accessed ${values.accessed}` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

export const Card = Node.create({
  name: 'card',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML() {
    return [{ tag: 'section[data-tagline-card]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['section', mergeAttributes(HTMLAttributes, { 'data-tagline-card': '' }), 0];
  },
});

export const Citation = Node.create({
  name: 'citation',
  group: 'block',
  content: 'inline*',
  defining: true,
  addAttributes() {
    return Object.fromEntries(
      CITATION_ATTRIBUTES.map((field) => [
        field,
        {
          default: '',
          parseHTML: (element) => element.getAttribute(`data-citation-${field}`) || '',
          renderHTML: (attributes) =>
            attributes[field] ? { [`data-citation-${field}`]: attributes[field] } : {},
        },
      ])
    );
  },
  parseHTML() {
    return [{ tag: 'p[data-tagline-citation]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['p', mergeAttributes(HTMLAttributes, { 'data-tagline-citation': '' }), 0];
  },
});
