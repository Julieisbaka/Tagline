import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { Fragment, Slice } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { splitFrontmatter } from '../lib/markdown/frontmatter.js';
import { useI18n } from '../lib/i18n/i18n.js';
import { binding, KEYBINDINGS, matchesBinding } from '../lib/commands/keybindings.js';
import { slugify } from '../lib/markdown/markdown.js';
import { outline } from '../lib/vault/vault.js';
import { draggedNoteLink, draggedNotePath, hasNoteDrag } from '../lib/vault/noteDrag.js';
import { isCardLead } from '../lib/editor/smartPaste.js';
import { cachedDocument, cacheDocument } from '../lib/editor/visualCache.js';
import { setVisualDiagnostics, visualExtensions } from '../lib/editor/visualExtensions.js';
import { visualSelection } from '../lib/editor/visualHelpers.js';
import { wordRangeAt } from '../lib/editor/wordSelection.js';
import EditorLinkForm from './EditorLinkForm.jsx';
import EditorToolbar from './EditorToolbar.jsx';
import VisualFindReplace from './VisualFindReplace.jsx';

export default function VisualEditor({
  value,
  onChange,
  onOpenLink,
  onSendCard,
  onSection,
  noteNames,
  notePaths,
  notify,
  visualRef,
  jump,
  keybindings,
  toolbarVisible = true,
  spellcheck = true,
  onReady,
  onFrontmatterTransaction,
}) {
  const metadata = useMemo(() => splitFrontmatter(value), [value]);
  const live = useRef({});
  live.current = {
    value,
    onChange: (body) =>
      onChange(
        metadata.prefix +
          (metadata.prefix && !metadata.prefix.endsWith('\n') && body ? '\n' : '') +
          body
      ),
    onOpenLink,
    onSendCard,
    onSection,
    keybindings,
    notePaths,
    notify,
    onFrontmatterTransaction,
  };
  return (
    <MemoizedDocument
      value={metadata.body}
      noteNames={noteNames}
      visualRef={visualRef}
      jump={jump}
      live={live}
      keybindings={keybindings}
      toolbarVisible={toolbarVisible}
      spellcheck={spellcheck}
      onReady={onReady}
    />
  );
}

function VisualDocument({
  value,
  noteNames,
  visualRef,
  jump,
  live,
  keybindings,
  toolbarVisible,
  spellcheck,
  onReady,
}) {
  const { t } = useI18n();
  const lastMarkdown = useRef(value);
  const lastProp = useRef(value);
  const diagnostics = useRef(new Map());
  const initialContent = useRef(null);
  if (!initialContent.current) {
    const cached = cachedDocument(value);
    initialContent.current = {
      content: cached || value,
      contentType: cached ? 'json' : 'markdown',
    };
  }
  const extensions = useMemo(visualExtensions, []);
  const [linkOpen, setLinkOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const editor = useEditor({
    shouldRerenderOnTransaction: false,
    extensions,
    ...initialContent.current,
    onCreate({ editor: ed }) {
      cacheDocument(value, ed.getJSON());
      live.current.onSection(visualSelection(ed, true));
    },
    onSelectionUpdate({ editor: ed }) {
      live.current.onSection(visualSelection(ed, true));
    },
    onUpdate({ editor: ed }) {
      const text = ed.getMarkdown();
      lastMarkdown.current = text;
      cacheDocument(text, ed.getJSON());
      live.current.onChange(text);
      live.current.onSection(visualSelection(ed, true));
    },
    onTransaction({ transaction }) {
      live.current.onFrontmatterTransaction?.(transaction);
    },
    editorProps: {
      attributes: {
        class: 'markdown-body visual-document',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': t('Visual note editor'),
      },
      transformPasted(slice) {
        const nodes = [];
        slice.content.forEach((node) => nodes.push(node));
        if (
          nodes.length < 3 ||
          nodes[0].type.name !== 'paragraph' ||
          nodes[1].type.name !== 'paragraph' ||
          !isCardLead(
            nodes[0].textContent,
            nodes[1].textContent,
            nodes
              .slice(2)
              .map((node) => node.textContent)
              .join('\n')
          )
        ) {
          return slice;
        }
        const schema = nodes[0].type.schema;
        nodes[0] = schema.nodes.heading.create({ level: 4 }, nodes[0].content);
        const bold = schema.marks.bold.create();
        const citation = [];
        nodes[1].content.forEach((node) => citation.push(node.mark(bold.addToSet(node.marks))));
        nodes[1] = nodes[1].copy(Fragment.fromArray(citation));
        return new Slice(Fragment.fromArray(nodes), 0, slice.openEnd);
      },
      handleDOMEvents: {
        dragover(_view, event) {
          if (!hasNoteDrag(event.dataTransfer)) {
            return false;
          }
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          return true;
        },
      },
      handleDrop(view, event) {
        const path = draggedNotePath(event.dataTransfer, live.current.notePaths);
        if (!path) {
          return false;
        }
        event.preventDefault();
        const position = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (!position) {
          live.current.notify(t('Could not insert a link at the drop position.'));
          return true;
        }
        try {
          draggedNoteLink(path);
        } catch (error) {
          live.current.notify(t(error.message));
          return true;
        }
        const inserted = visualRef.current
          ?.chain()
          .insertContentAt(position.pos, {
            type: 'wikiLink',
            attrs: { target: path, heading: '', alias: '', embed: false },
          })
          .focus()
          .run();
        if (!inserted) {
          live.current.notify(t('Could not insert a link at the drop position.'));
        }
        return true;
      },
      handleClick(view, pos, event) {
        const link = event.target.closest('[data-wiki-link]');
        if (link && (event.ctrlKey || event.metaKey)) {
          live.current.onOpenLink(link.dataset.target, link.dataset.heading, event.shiftKey);
          return true;
        }
        return false;
      },
      handleDoubleClick(view, pos) {
        const $pos = view.state.doc.resolve(pos);
        if (!$pos.parent.isTextblock) {
          return false;
        }
        let text = '';
        $pos.parent.forEach((node) => {
          text += node.isText ? node.text : '\u0000'.repeat(node.nodeSize);
        });
        const offset = $pos.parentOffset;
        const child = $pos.parent.childAfter(offset).node;
        if (child && !child.isText && text[offset] === '\u0000') {
          return false;
        }
        const range = wordRangeAt(text, offset);
        if (!range) {
          return false;
        }
        const start = $pos.start() + range[0];
        const end = $pos.start() + range[1];
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start, end)));
        return true;
      },
      handleKeyDown(view, event) {
        if (event.isComposing) {
          return false;
        }
        const command = KEYBINDINGS.find(
          (item) =>
            item.scope === 'editor' &&
            matchesBinding(event, binding(item.id, live.current.keybindings))
        );
        if (command) {
          event.preventDefault();
          const ed = visualRef.current;
          const cmd = ed.commands;
          const heading = ['pocket', 'hat', 'block', 'tag'].indexOf(command.id);
          if (command.id === 'find') {
            setFindOpen(true);
          } else if (heading >= 0) {
            cmd.toggleHeading({ level: heading + 1 });
          } else if (['bold', 'cite'].includes(command.id)) {
            cmd.toggleBold();
          } else if (command.id === 'italic') {
            cmd.toggleItalic();
          } else if (['underline', 'underline-alt'].includes(command.id)) {
            cmd.toggleUnderline();
          } else if (command.id === 'emphasis') {
            ed.chain().toggleBold().toggleUnderline().run();
          } else if (command.id === 'highlight') {
            cmd.toggleHighlight();
          } else if (command.id === 'clear-format') {
            cmd.unsetAllMarks();
          }
          return true;
        }
        // Suppress old primary bindings after remapping or removing them.
        if (
          KEYBINDINGS.some((item) => item.scope === 'editor' && matchesBinding(event, item.key))
        ) {
          return true;
        }
        return false;
      },
    },
  });
  useEditorState({
    editor,
    selector: ({ editor: ed }) =>
      ed
        ? [
            ...[1, 2, 3, 4].map((level) => ed.isActive('heading', { level })),
            ed.isActive('bold'),
            ed.isActive('underline'),
            ed.isActive('highlight'),
          ]
        : [],
  });

  useEffect(() => {
    if (!editor) {
      return;
    }
    editor.setOptions({
      editorProps: {
        ...editor.options.editorProps,
        attributes: { ...editor.options.editorProps.attributes, spellcheck: String(spellcheck) },
      },
    });
  }, [editor, spellcheck]);

  useEffect(() => {
    const update = (event) => {
      diagnostics.current.set(
        event.detail.extensionId,
        event.detail.diagnostics.map((item) => ({ ...item, extensionId: event.detail.extensionId }))
      );
      setVisualDiagnostics(editor, [...diagnostics.current.values()].flat());
    };
    window.addEventListener('tagline-extension-diagnostics', update);
    return () => window.removeEventListener('tagline-extension-diagnostics', update);
  }, [editor]);

  useEffect(() => {
    visualRef.current = editor;
    onReady?.(editor);
    return () => {
      if (visualRef.current === editor) {
        visualRef.current = null;
      }
      onReady?.(null);
    };
  }, [editor, visualRef, onReady]);

  useEffect(() => {
    if (!editor || value === lastProp.current) {
      return;
    }
    lastProp.current = value;
    if (value !== lastMarkdown.current) {
      const cached = cachedDocument(value);
      editor.commands.setContent(cached || value, {
        contentType: cached ? 'json' : 'markdown',
        emitUpdate: false,
      });
      cacheDocument(value, editor.getJSON());
      lastMarkdown.current = value;
      live.current.onSection(visualSelection(editor, true));
    }
  }, [value, editor, live]);

  useEffect(() => {
    if (!editor || !jump) {
      return;
    }
    const heading = jump.heading;
    if (!heading) {
      return;
    }
    const headings = outline(live.current.value, { includeNested: true });
    const visualHeadings = outline(live.current.value, {
      includeNested: true,
      skipListItemHeadings: true,
    });
    const listHeadings = headings.filter(
      (item) => !visualHeadings.some((visualHeading) => visualHeading.line === item.line)
    );
    const target = visualHeadings.findIndex((item) => item.line === jump.line);
    const fallback = visualHeadings.findIndex(
      (item) => slugify(item.text, live.current.value) === slugify(heading, live.current.value)
    );
    const targetIndex =
      target >= 0 ? target : headings.some((item) => item.line === jump.line) ? -1 : fallback;
    let index = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && index++ === targetIndex) {
        editor
          .chain()
          .setTextSelection(pos + 1)
          .focus()
          .scrollIntoView()
          .run();
      }
    });
    const listHeading = listHeadings.find((item) => item.line === jump.line);
    if (listHeading) {
      const targetSlug = slugify(listHeading.text, live.current.value);
      const targetOccurrence = listHeadings
        .filter((item) => slugify(item.text, live.current.value) === targetSlug)
        .findIndex((item) => item.line === listHeading.line);
      let occurrence = 0;
      let listItemPosition = null;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== 'listItem' || !node.firstChild?.isTextblock) {
          return;
        }
        if (slugify(node.firstChild.textContent, live.current.value) === targetSlug) {
          if (occurrence++ === targetOccurrence) {
            listItemPosition = pos + 2;
          }
        }
      });
      if (listItemPosition !== null) {
        editor.chain().setTextSelection(listItemPosition).focus().scrollIntoView().run();
      }
    }
    if (targetIndex < 0 && !headings.some((item) => item.line === jump.line)) {
      let found = false;
      editor.state.doc.descendants((node, pos) => {
        if (found) {
          return false;
        }
        if (node.type.name === 'heading') {
          const markdown = editor.markdown.serialize({ type: 'doc', content: [node.toJSON()] });
          const title = outline(markdown)[0]?.text;
          if (title && slugify(title) === slugify(heading)) {
            found = true;
            editor
              .chain()
              .setTextSelection(pos + 1)
              .focus()
              .scrollIntoView()
              .run();
          }
        }
        return undefined;
      });
    }
  }, [jump, editor, live]);

  if (!editor) {
    return null;
  }
  const insertLink = (target) => {
    const m = /^([^\]|#]+)(?:#([^\]|]*))?(?:\|([^\]]*))?$/.exec(target);
    editor
      .chain()
      .focus()
      .insertContent({
        type: 'wikiLink',
        attrs: {
          target: m[1],
          heading: m[2] || '',
          alias: m[3] || '',
          embed: false,
        },
      })
      .run();
    setLinkOpen(false);
  };
  return (
    <div className='visual-editor'>
      {toolbarVisible && (
        <EditorToolbar
          keybindings={keybindings}
          active={{
            ...Object.fromEntries(
              ['pocket', 'hat', 'block', 'tag'].map((id, index) => [
                id,
                editor.isActive('heading', { level: index + 1 }),
              ])
            ),
            cite: editor.isActive('bold'),
            underline: editor.isActive('underline'),
            highlight: editor.isActive('highlight'),
            find: findOpen,
            link: linkOpen,
          }}
          actions={{
            ...Object.fromEntries(
              ['pocket', 'hat', 'block', 'tag'].map((id, index) => [
                id,
                () =>
                  editor
                    .chain()
                    .focus()
                    .toggleHeading({ level: index + 1 })
                    .run(),
              ])
            ),
            cite: () => editor.chain().focus().toggleBold().run(),
            underline: () => editor.chain().focus().toggleUnderline().run(),
            emphasis: () => editor.chain().focus().toggleBold().toggleUnderline().run(),
            highlight: () => editor.chain().focus().toggleHighlight().run(),
            'mark-card': () => {
              const { from, to, empty } = editor.state.selection;
              if (empty) {
                live.current.notify(t('Select content outside existing card markers.'));
                return;
              }
              const start = editor.state.doc.resolve(from);
              const end = editor.state.doc.resolve(to - 1);
              if (!start.depth || !end.depth) {
                return;
              }
              const fromBlock = start.before(1);
              const toBlock = end.after(1);
              let open = null;
              let overlaps = false;
              editor.state.doc.forEach((item, offset) => {
                if (item.type.name !== 'cardMarker') {
                  return;
                }
                if (offset >= fromBlock && offset < toBlock) {
                  overlaps = true;
                }
                if (item.attrs.kind === 'start') {
                  open = offset;
                } else if (item.attrs.kind === 'end' && open !== null) {
                  if (fromBlock < offset + item.nodeSize && toBlock > open) {
                    overlaps = true;
                  }
                  open = null;
                }
              });
              if (overlaps) {
                live.current.notify(t('Select content outside existing card markers.'));
                return;
              }
              const node = editor.state.schema.nodes.cardMarker;
              const transaction = editor.state.tr
                .insert(toBlock, node.create({ kind: 'end' }))
                .insert(fromBlock, node.create({ kind: 'start' }));
              editor.view.dispatch(transaction);
              editor.view.focus();
            },
            'clear-format': () => editor.chain().focus().unsetAllMarks().run(),
            link: () => setLinkOpen((open) => !open),
            find: () => setFindOpen((open) => !open),
            'send-card': () => live.current.onSendCard(),
          }}
        />
      )}
      {findOpen && <VisualFindReplace editor={editor} onClose={() => setFindOpen(false)} />}
      {linkOpen && (
        <EditorLinkForm
          noteNames={noteNames}
          onInsert={insertLink}
          onClose={() => {
            setLinkOpen(false);
            editor.view.focus();
          }}
        />
      )}
      <EditorContent editor={editor} />
    </div>
  );
}

const MemoizedDocument = memo(VisualDocument);
