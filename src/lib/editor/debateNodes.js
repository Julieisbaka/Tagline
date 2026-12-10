import { Node, mergeAttributes } from '@tiptap/core';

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
  parseHTML() {
    return [{ tag: 'p[data-tagline-citation]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['p', mergeAttributes(HTMLAttributes, { 'data-tagline-citation': '' }), 0];
  },
});
