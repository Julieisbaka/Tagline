import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, Citation } from '../lib/editor/debateNodes.js';
import { parseTagDocument, serializeTagDocument } from '../lib/editor/tagDocument.js';
import { visualExtensions } from '../lib/editor/visualExtensions.js';
import { baseName } from '../lib/vault/vault.js';
import { useI18n } from '../lib/i18n/i18n.js';
import JsonEditor from './JsonEditor.jsx';

export default function TagDocumentView({
  path,
  content,
  mode,
  setMode,
  onChange,
  onOpenLink,
  onOpenHistory,
  onRename,
  settings,
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(() => baseName(path));
  const [renameError, setRenameError] = useState('');
  const [renameSubmitting, setRenameSubmitting] = useState(false);
  const [saveError, setSaveError] = useState('');
  const lastSaved = useRef(content);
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
          const next = serializeTagDocument({ ...parsed.document, content: current.getJSON() });
          lastSaved.current = next;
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
      },
    },
    [path, mode]
  );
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
  const insertNode = (node) => editor?.chain().focus().insertContent(node).run();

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
                        content: [{ type: 'text', text: 'Claim' }],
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
            </>
          )}
        </div>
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
            {saveError && (
              <div className='editor-notice error-text' role='alert'>
                {t('Could not save document edits: {error}', { error: saveError })}
              </div>
            )}
            <EditorContent editor={editor} />
          </>
        )}
      </div>
    </div>
  );
}
