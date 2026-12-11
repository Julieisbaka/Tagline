import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { binding, KEYBINDINGS, matchesBinding } from '../lib/commands/keybindings.js';
import { Card, Citation, citationLabel } from '../lib/editor/debateNodes.js';
import { parseTagDocument, serializeTagDocument } from '../lib/editor/tagDocument.js';
import { visualExtensions } from '../lib/editor/visualExtensions.js';
import { baseName, isTagDocument } from '../lib/vault/vault.js';
import { useI18n } from '../lib/i18n/i18n.js';
import { deferred } from './Deferred.jsx';
import EditorLinkForm from './EditorLinkForm.jsx';
import EditorToolbar from './EditorToolbar.jsx';
import JsonEditor from './JsonEditor.jsx';
import NoteProperties from './NoteProperties.jsx';
import VisualFindReplace from './VisualFindReplace.jsx';
import ModalBackdrop from './dialogs/ModalBackdrop.jsx';

const CitationDialog = deferred(() => import('./dialogs/CitationDialog.jsx'), true);

const toolbarItems = [
  'pocket',
  'hat',
  'block',
  'tag',
  'cite',
  'underline',
  'emphasis',
  'highlight',
  'clear-format',
  'link',
  'find',
];

export default function TagDocumentView({
  path,
  content,
  mode,
  setMode,
  noteNames,
  onChange,
  onOpenLink,
  onOpenHistory,
  onRename,
  notify,
  settings,
  visualRef,
  paths,
  onSendCard,
  onVisualEditorReady,
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(() => baseName(path));
  const [renameError, setRenameError] = useState('');
  const [renameSubmitting, setRenameSubmitting] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [linkOpen, setLinkOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [citationFields, setCitationFields] = useState(null);
  const [speechCard, setSpeechCard] = useState(null);
  const [speechTarget, setSpeechTarget] = useState('');
  const [speechError, setSpeechError] = useState('');
  const lastSaved = useRef(content);
  const contentRef = useRef(content);
  contentRef.current = content;
  const parsed = useMemo(() => {
    try {
      return { document: parseTagDocument(content), error: '' };
    } catch (error) {
      return { document: null, error: error.message };
    }
  }, [content]);
  const extensions = useMemo(() => [...visualExtensions(), Card, Citation], []);
  const editor = useEditor(
    {
      extensions,
      content: parsed.document?.content,
      editable: mode === 'visual',
      onUpdate({ editor: current }) {
        try {
          const next = serializeTagDocument({
            ...parseTagDocument(contentRef.current),
            content: current.getJSON(),
          });
          lastSaved.current = next;
          contentRef.current = next;
          setSaveError('');
          onChange(next);
        } catch (error) {
          setSaveError(error.message);
        }
      },
      editorProps: {
        attributes: {
          class: 'markdown-body visual-document',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': t('Visual document editor'),
          spellcheck: String(settings.visualSpellcheck),
        },
        handleClick(_view, _position, event) {
          const link = event.target.closest('[data-wiki-link]');
          if (link && (event.ctrlKey || event.metaKey)) {
            onOpenLink(link.dataset.target, link.dataset.heading, event.shiftKey);
            return true;
          }
          return false;
        },
        handleKeyDown(_view, event) {
          if (event.isComposing || mode !== 'visual') {
            return false;
          }
          const command = KEYBINDINGS.find(
            (item) =>
              item.scope === 'editor' &&
              matchesBinding(event, binding(item.id, settings.keybindings))
          );
          const current = editorRef.current;
          if (!command || !current) {
            return false;
          }
          const level = ['pocket', 'hat', 'block', 'tag'].indexOf(command.id);
          if (level >= 0) {
            current.commands.toggleHeading({ level: level + 1 });
          } else if (['bold', 'cite'].includes(command.id)) {
            current.commands.toggleBold();
          } else if (command.id === 'italic') {
            current.commands.toggleItalic();
          } else if (['underline', 'underline-alt'].includes(command.id)) {
            current.commands.toggleUnderline();
          } else if (command.id === 'emphasis') {
            current.chain().toggleBold().toggleUnderline().run();
          } else if (command.id === 'highlight') {
            current.commands.toggleHighlight();
          } else if (command.id === 'clear-format') {
            current.commands.unsetAllMarks();
          } else if (command.id === 'find') {
            setFindOpen(true);
          } else {
            return false;
          }
          event.preventDefault();
          return true;
        },
      },
    },
    [path, mode]
  );
  const editorRef = useRef(null);
  editorRef.current = editor;
  const documentValid = !!parsed.document;
  useEffect(() => {
    if (!editor || mode !== 'visual' || !documentValid) {
      onVisualEditorReady?.(null);
      return;
    }
    visualRef.current = editor;
    onVisualEditorReady?.(editor);
    return () => {
      if (visualRef.current === editor) {
        visualRef.current = null;
      }
      onVisualEditorReady?.(null);
    };
  }, [editor, mode, documentValid, visualRef, onVisualEditorReady]);
  const editorState = useEditorState({
    editor,
    selector: ({ editor: current }) =>
      current
        ? [
            ...[1, 2, 3, 4].map((level) => current.isActive('heading', { level })),
            current.isActive('bold'),
            current.isActive('underline'),
            current.isActive('highlight'),
            current.isActive('citation'),
          ]
        : [],
  });
  useEffect(() => {
    if (!editor || !parsed.document || content === lastSaved.current) {
      return;
    }
    editor.commands.setContent(parsed.document.content, { emitUpdate: false });
    lastSaved.current = content;
  }, [content, editor, parsed]);
  const commitTitle = () => {
    const next = title.trim();
    if (!next || next === baseName(path) || renameSubmitting) {
      setTitle(baseName(path));
      return;
    }
    setRenameSubmitting(true);
    onRename(path, next, (error, result) => {
      setRenameSubmitting(false);
      if (error) {
        setRenameError(error);
        setTitle(baseName(path));
      } else {
        setRenameError('');
        setTitle(result || baseName(path));
      }
    });
  };
  const insertNode = (node) => {
    const inserted = editor?.chain().focus().insertContent(node).run();
    if (!inserted) {
      notify(t('Could not insert content at the current position.'));
    }
    return inserted;
  };
  const prepareSpeechCard = () => {
    const selection = editor.state.selection;
    let card = selection.node?.type.name === 'card' ? selection.node : null;
    for (let depth = selection.$from.depth; !card && depth > 0; depth--) {
      if (selection.$from.node(depth).type.name === 'card') {
        card = selection.$from.node(depth);
      }
    }
    if (!card) {
      notify(t('Place the cursor inside a card first.'));
      return;
    }
    setSpeechTarget('');
    setSpeechError('');
    setSpeechCard(card.toJSON());
  };
  const insertLink = (target) => {
    const match = /^([^\]|#]+)(?:#([^\]|]*))?(?:\|([^\]]*))?$/.exec(target);
    if (!match) {
      return;
    }
    if (
      insertNode({
        type: 'wikiLink',
        attrs: { target: match[1], heading: match[2] || '', alias: match[3] || '', embed: false },
      })
    ) {
      setLinkOpen(false);
    }
  };

  return (
    <div className='note-view'>
      <div className='note-header'>
        <input
          className='note-title'
          aria-label={t('Note title')}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={commitTitle}
          onKeyDown={(event) => event.key === 'Enter' && event.target.blur()}
          disabled={renameSubmitting}
          title={renameError}
        />
        {renameError && (
          <span className='error-text' role='alert'>
            {renameError}
          </span>
        )}
        <div className='note-actions'>
          <button onClick={onOpenHistory}>{t('History')}</button>
          <select
            aria-label={t('Editor mode')}
            value={mode}
            onChange={(event) => setMode(event.target.value)}
          >
            <option value='visual'>{t('Visual')}</option>
            <option value='edit'>{t('JSON source')}</option>
            <option value='read'>{t('Read')}</option>
          </select>
          {mode === 'visual' && parsed.document && (
            <>
              <button
                onClick={() =>
                  insertNode({
                    type: 'card',
                    content: [
                      {
                        type: 'heading',
                        attrs: { level: 4 },
                        content: [{ type: 'text', text: t('Claim') }],
                      },
                      { type: 'paragraph' },
                    ],
                  })
                }
              >
                {t('Insert card')}
              </button>
              <button onClick={() => insertNode({ type: 'citation' })}>
                {t('Insert citation')}
              </button>
              <button onClick={prepareSpeechCard}>{t('Send card to speech document')}</button>
              <button
                disabled={!editorState?.at(-1)}
                onClick={() => setCitationFields(editor.getAttributes('citation'))}
              >
                {t('Edit citation fields')}
              </button>
            </>
          )}
        </div>
        {citationFields && (
          <CitationDialog
            editing
            initialValues={citationFields}
            onClose={() => setCitationFields(null)}
            onInsert={(_text, values) => {
              const chain = editor.chain().focus().updateAttributes('citation', values);
              if (editor.state.selection.$from.parent.content.size === 0) {
                const label = citationLabel(values);
                if (label) {
                  chain.insertContent({ type: 'text', text: label });
                }
              }
              if (!chain.run()) {
                throw new Error(t('Could not update citation fields.'));
              }
            }}
          />
        )}
        {speechCard && (
          <ModalBackdrop onMouseDown={() => setSpeechCard(null)}>
            <form
              className='modal dialog'
              role='dialog'
              aria-modal='true'
              aria-label={t('Send card to speech document')}
              onMouseDown={(event) => event.stopPropagation()}
              onSubmit={(event) => {
                event.preventDefault();
                try {
                  onSendCard(speechTarget, speechCard);
                  setSpeechCard(null);
                } catch (error) {
                  setSpeechError(error.message);
                }
              }}
            >
              <h3>{t('Send card to speech document')}</h3>
              <label className='setting-row'>
                <span>{t('Destination document')}</span>
                <select
                  aria-label={t('Destination document')}
                  value={speechTarget}
                  onChange={(event) => setSpeechTarget(event.target.value)}
                >
                  <option value=''>{t('Choose a document')}</option>
                  {paths
                    .filter((item) => item !== path && isTagDocument(item))
                    .map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                </select>
              </label>
              {!paths.some((item) => item !== path && isTagDocument(item)) && (
                <p>{t('Create another JSON document to use as a speech document.')}</p>
              )}
              {speechError && (
                <p className='error-text' role='alert'>
                  {speechError}
                </p>
              )}
              <div className='dialog-buttons'>
                <button type='button' onClick={() => setSpeechCard(null)}>
                  {t('Cancel')}
                </button>
                <button className='primary' type='submit' disabled={!speechTarget}>
                  {t('Send card')}
                </button>
              </div>
            </form>
          </ModalBackdrop>
        )}
      </div>
      <div className='note-body'>
        {mode === 'edit' ? (
          <>
            {parsed.error && (
              <div className='editor-notice error-text' role='alert'>
                {t('This JSON document is invalid: {error}', { error: parsed.error })}
              </div>
            )}
            <JsonEditor
              label={t('Tagline document JSON source')}
              settings={settings}
              value={content}
              onChange={onChange}
            />
          </>
        ) : parsed.error ? (
          <div className='editor-notice error-text' role='alert'>
            {t('This JSON document cannot be rendered safely: {error}', { error: parsed.error })}
            <button onClick={() => setMode('edit')}>{t('Open JSON source')}</button>
          </div>
        ) : (
          <>
            <NoteProperties
              content={content}
              getContent={() => contentRef.current}
              tagDocument
              editable={mode === 'visual'}
              notify={notify}
              onChange={(next) => {
                contentRef.current = next;
                lastSaved.current = next;
                onChange(next);
              }}
              onEditSource={() => setMode('edit')}
            />
            {saveError && (
              <div className='editor-notice error-text' role='alert'>
                {t('Could not save document edits: {error}', { error: saveError })}
              </div>
            )}
            <div className='visual-editor'>
              {mode === 'visual' && editor && settings.visualToolbar && (
                <EditorToolbar
                  items={toolbarItems}
                  keybindings={settings.keybindings}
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
                    link: linkOpen,
                    find: findOpen,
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
                    'clear-format': () => editor.chain().focus().unsetAllMarks().run(),
                    link: () => setLinkOpen((open) => !open),
                    find: () => setFindOpen((open) => !open),
                  }}
                />
              )}
              {mode === 'visual' && editor && findOpen && (
                <VisualFindReplace editor={editor} onClose={() => setFindOpen(false)} />
              )}
              {mode === 'visual' && editor && linkOpen && (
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
          </>
        )}
      </div>
    </div>
  );
}
