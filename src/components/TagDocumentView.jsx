import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { binding, KEYBINDINGS, matchesBinding } from '../lib/commands/keybindings.js';
import { Card, Citation, citationLabel, selectedCard } from '../lib/editor/debateNodes.js';
import { formatDuration } from '../lib/evidence/card.js';
import {
  parseTagDocument,
  serializeTagDocument,
  tagDocumentHeadingSlug,
  tagDocumentOutline,
} from '../lib/editor/tagDocument.js';
import { visualExtensions } from '../lib/editor/visualExtensions.js';
import { GOOGLE_DOCS_LINK } from '../lib/editor/googleDocsLinked.js';
import { renderTagDocumentContentHtml } from '../lib/editor/renderTagDocument.js';
import { calibrateReading, readingAssessment } from '../lib/speech/readTime.js';
import { tagDocumentStatsFromDocument } from '../lib/speech/tagDocumentSpeech.js';
import { baseName, isTagDocument } from '../lib/vault/vault.js';
import { draggedNoteLink, draggedNotePath, hasNoteDrag } from '../lib/vault/noteDrag.js';
import { useI18n } from '../lib/i18n/i18n.js';
import { deferred } from './Deferred.jsx';
import EditorLinkForm from './EditorLinkForm.jsx';
import EditorToolbar from './EditorToolbar.jsx';
import Icon from './Icon.jsx';
import JsonEditor from './JsonEditor.jsx';
import NoteProperties from './NoteProperties.jsx';
import NoteSplitter from './NoteSplitter.jsx';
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
  content: sourceContent,
  jump,
  mode,
  setMode,
  highlightOnly,
  setHighlightOnly,
  noteNames,
  onChange,
  onCursorStats,
  onOpenLink,
  onOpenHistory,
  onExport,
  onRefreshGoogleDoc,
  onOpenGoogleDoc,
  onRename,
  notify,
  settings,
  visualRef,
  paths,
  onSendCard,
  onVisualEditorReady,
  sourceRef,
  tabId,
  tabLayout,
  onTabLayoutChange,
}) {
  const { t } = useI18n();
  const [forced, setForced] = useState(null);
  const [forceError, setForceError] = useState('');
  const content =
    mode !== 'edit' && forced?.path === path && forced.source === sourceContent
      ? forced.content
      : sourceContent;
  const loadAnyway = () => {
    try {
      const document = parseTagDocument(sourceContent, { allowUnsupported: true });
      setForced({ path, source: sourceContent, content: serializeTagDocument(document) });
      setForceError('');
      setMode('visual');
    } catch (error) {
      setForceError(error.message);
    }
  };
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
  const split = tabLayout?.split === true && mode !== 'read';
  const splitPosition = Math.max(20, Math.min(80, tabLayout?.splitPosition ?? 50));
  const previewRef = useRef(null);
  const savedPreviewScroll = useRef(tabLayout?.previewScrollTop);
  const previewTimer = useRef(null);
  const pendingScroll = useRef(null);
  savedPreviewScroll.current = tabLayout?.previewScrollTop;
  useEffect(() => {
    if (split && previewRef.current && Number.isFinite(savedPreviewScroll.current)) {
      previewRef.current.scrollTop = savedPreviewScroll.current;
    }
    return () => {
      clearTimeout(previewTimer.current);
      if (pendingScroll.current !== null) {
        onTabLayoutChange?.(tabId, { previewScrollTop: pendingScroll.current });
        pendingScroll.current = null;
      }
    };
  }, [split, tabId, onTabLayoutChange]);
  const lastSaved = useRef(content);
  const lastSerialized = useRef({ source: null, document: null });
  const contentRef = useRef(content);
  contentRef.current = content;
  const parsed = useMemo(() => {
    if (lastSerialized.current.source === content && lastSerialized.current.document) {
      return { document: lastSerialized.current.document, error: '' };
    }
    try {
      const document = parseTagDocument(content);
      lastSerialized.current = { source: content, document };
      return { document, error: '' };
    } catch (error) {
      return { document: null, error: error.message };
    }
  }, [content]);
  const preview = useMemo(() => {
    if (!split || !parsed.document) {
      return null;
    }
    try {
      return { html: renderTagDocumentContentHtml(parsed.document.content) };
    } catch (error) {
      return { error: error.message };
    }
  }, [parsed.document, split]);
  const extensions = useMemo(() => [...visualExtensions(), Card, Citation], []);
  const live = useRef({ paths, notify, t });
  live.current = { paths, notify, t };
  const editor = useEditor(
    {
      extensions,
      content: parsed.document?.content,
      editable: mode === 'visual',
      onUpdate({ editor: current }) {
        try {
          const baseDocument =
            lastSerialized.current.source === contentRef.current && lastSerialized.current.document
              ? lastSerialized.current.document
              : parseTagDocument(contentRef.current);
          const nextDocument = {
            ...baseDocument,
            content: current.getJSON(),
          };
          const next = serializeTagDocument(nextDocument);
          lastSerialized.current = { source: next, document: nextDocument };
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
          class: 'document-body visual-document',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': t('Visual document editor'),
          spellcheck: String(settings.visualSpellcheck),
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
          const target = draggedNotePath(event.dataTransfer, live.current.paths);
          if (!target) {
            return false;
          }
          event.preventDefault();
          const position = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (!position) {
            live.current.notify(live.current.t('Could not insert a link at the drop position.'));
            return true;
          }
          try {
            draggedNoteLink(target);
          } catch (error) {
            live.current.notify(live.current.t(error.message));
            return true;
          }
          const inserted = editorRef.current
            ?.chain()
            .insertContentAt(position.pos, {
              type: 'wikiLink',
              attrs: { target, heading: '', alias: '', embed: false },
            })
            .focus()
            .run();
          if (!inserted) {
            live.current.notify(live.current.t('Could not insert a link at the drop position.'));
          }
          return true;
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
  useEffect(() => {
    if (!editor) {
      return;
    }
    editor.setOptions({
      editorProps: {
        ...editor.options.editorProps,
        attributes: {
          ...editor.options.editorProps.attributes,
          spellcheck: String(settings.visualSpellcheck),
        },
      },
    });
  }, [editor, settings.visualSpellcheck]);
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
  const activeCard = useEditorState({
    editor,
    selector: ({ editor: current }) => (current ? selectedCard(current.state.selection) : null),
  });
  useEffect(() => {
    if (!editor || !parsed.document || content === lastSaved.current) {
      return;
    }
    editor.commands.setContent(parsed.document.content, { emitUpdate: false });
    lastSaved.current = content;
  }, [content, editor, parsed]);
  const documentStats = useMemo(() => {
    if (!parsed.document) {
      return null;
    }
    try {
      const stats = tagDocumentStatsFromDocument(parsed.document);
      let profile = null;
      let calibrationError = '';
      try {
        profile = calibrateReading(settings.readingSamples);
      } catch (error) {
        calibrationError = error.message;
      }
      const assessment = readingAssessment(stats, settings.syllablesPerMinute || 375, profile);
      const parts = {
        cards: t('{count} cards', { count: stats.cards }),
        words: t('{count} words', { count: stats.words }),
        highlighted: t('{count} highlighted (~{time} read)', {
          count: stats.highlighted,
          time: formatDuration(assessment.seconds),
        }),
        estimate: t(profile ? 'Personal speech estimate' : 'Default speech estimate'),
      };
      if (assessment.readingEase !== null) {
        parts.readability = t('Readability {score} / effort {effort}', {
          score: assessment.readingEase.toFixed(0),
          effort: assessment.effort.toFixed(0),
        });
      }
      if (calibrationError) {
        parts.error = calibrationError;
      }
      return { parts, profile };
    } catch (error) {
      return { error: error.message };
    }
  }, [parsed.document, settings.readingSamples, settings.syllablesPerMinute, t]);
  const cardSection = useMemo(() => {
    if (
      !parsed.document ||
      !documentStats ||
      documentStats.error ||
      mode !== 'visual' ||
      !activeCard
    ) {
      return null;
    }
    try {
      const cardStats = tagDocumentStatsFromDocument({
        ...parsed.document,
        content: { type: 'doc', content: [activeCard.toJSON()] },
      });
      const heading = activeCard.content.content.find((node) => node.type.name === 'heading');
      return {
        section: t('“{title}”: {count} hl / ~{time}', {
          title: heading?.textContent.slice(0, 30) || t('Card'),
          count: cardStats.highlighted,
          time: formatDuration(
            readingAssessment(cardStats, settings.syllablesPerMinute || 375, documentStats.profile)
              .seconds
          ),
        }),
      };
    } catch (error) {
      return { error: error.message };
    }
  }, [activeCard, documentStats, mode, parsed.document, settings.syllablesPerMinute, t]);
  useEffect(() => {
    if (!documentStats) {
      onCursorStats(null);
      return;
    }
    if (documentStats.error) {
      onCursorStats({ error: documentStats.error });
      return;
    }
    if (cardSection?.error) {
      onCursorStats({ error: cardSection.error });
      return;
    }
    onCursorStats(
      cardSection?.section
        ? { ...documentStats.parts, section: cardSection.section }
        : documentStats.parts
    );
  }, [cardSection, documentStats, onCursorStats]);
  useEffect(() => () => onCursorStats(null), [onCursorStats]);
  const completedJump = useRef(null);
  const sourceEditor = useRef(null);
  useEffect(() => {
    if (mode !== 'edit') {
      return;
    }
    if (sourceRef) {
      sourceRef.current = sourceEditor.current;
    }
    return () => {
      if (sourceRef?.current === sourceEditor.current) {
        sourceRef.current = null;
      }
      sourceEditor.current = null;
    };
  }, [mode, sourceRef]);
  useEffect(() => {
    if (!jump || completedJump.current === jump || !parsed.document) {
      return;
    }
    if (Number.isInteger(jump.sourcePosition)) {
      if (mode !== 'edit') {
        setMode('edit');
        return;
      }
      const view = sourceEditor.current;
      if (mode === 'edit' && view && view.state.doc.toString() === content) {
        completedJump.current = jump;
        view.dispatch({
          selection: { anchor: Math.min(jump.sourcePosition, view.state.doc.length) },
          scrollIntoView: true,
        });
        view.focus();
      }
      return;
    }
    if (mode === 'edit') {
      setMode('visual');
      return;
    }
    if (!editor) {
      return;
    }
    if (Number.isInteger(jump.position) && !jump.heading) {
      completedJump.current = jump;
      if (jump.position >= 0 && jump.position <= editor.state.doc.content.size) {
        editor.chain().setTextSelection(jump.position).scrollIntoView().run();
        // ProseMirror's focus syncs the DOM selection immediately; Tiptap's
        // focus command defers it to requestAnimationFrame, which may not run
        // while the window is hidden or occluded.
        editor.view.focus();
      }
      return;
    }
    const headings = tagDocumentOutline(content);
    const target =
      headings.find((item) => item.position === jump.position && item.text === jump.heading) ||
      headings.find(
        (item) => tagDocumentHeadingSlug(item.text) === tagDocumentHeadingSlug(jump.heading || '')
      );
    completedJump.current = jump;
    if (target) {
      editor
        .chain()
        .setTextSelection(target.position + 1)
        .scrollIntoView()
        .run();
      editor.view.focus();
    }
  }, [jump, content, editor, mode, parsed.document, setMode]);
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
    const card = selectedCard(editor.state.selection);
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
          {parsed.document && Object.hasOwn(parsed.document.metadata, GOOGLE_DOCS_LINK) && (
            <>
              <button onClick={onOpenGoogleDoc}>{t('Open Google Doc')}</button>
              <button onClick={onRefreshGoogleDoc}>{t('Refresh Google Doc')}</button>
            </>
          )}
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
          {mode !== 'read' && (
            <button
              aria-pressed={split}
              onClick={() => onTabLayoutChange?.(tabId, { split: !split })}
            >
              {t('Split view')}
            </button>
          )}
          <button onClick={onExport}>{t('Export')}</button>
          {mode === 'read' && (
            <button
              className={`icon-btn${highlightOnly ? ' active' : ''}`}
              aria-label={t('Show highlighted text only')}
              aria-pressed={highlightOnly}
              title={t('Show highlighted text only')}
              onClick={() => setHighlightOnly(!highlightOnly)}
            >
              <Icon name='highlighter' />
            </button>
          )}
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
      <div
        className={`note-body${settings.readableWidth ? ' readable' : ''}${split ? ' split-view' : ''}`}
        style={split ? { '--note-split': `${splitPosition}%` } : undefined}
      >
        <div className='note-edit-pane'>
          {mode === 'edit' ? (
            <>
              {parsed.error && (
                <div className='editor-notice error-text' role='alert'>
                  {t('This JSON document is invalid: {error}', { error: parsed.error })}
                  {parsed.error.startsWith('Unsupported document version:') && (
                    <button onClick={loadAnyway}>{t('Load anyway')}</button>
                  )}
                  {forceError && <p role='alert'>{forceError}</p>}
                </div>
              )}
              <JsonEditor
                label={t('Tagline document JSON source')}
                settings={settings}
                value={content}
                onChange={onChange}
                onCreateEditor={(view) => {
                  sourceEditor.current = view;
                  if (sourceRef) {
                    sourceRef.current = view;
                  }
                  if (Number.isInteger(jump?.sourcePosition)) {
                    view.dispatch({
                      selection: { anchor: Math.min(jump.sourcePosition, view.state.doc.length) },
                      scrollIntoView: true,
                    });
                    view.focus();
                    completedJump.current = jump;
                  }
                }}
              />
            </>
          ) : parsed.error ? (
            <div className='editor-notice error-text' role='alert'>
              {t('This JSON document cannot be rendered safely: {error}', { error: parsed.error })}
              {parsed.error.startsWith('Unsupported document version:') && (
                <button onClick={loadAnyway}>{t('Load anyway')}</button>
              )}
              {forceError && <p role='alert'>{forceError}</p>}
              <button onClick={() => setMode('edit')}>{t('Open JSON source')}</button>
            </div>
          ) : (
            <>
              <NoteProperties
                content={content}
                metadata={parsed.document.metadata}
                getContent={() => contentRef.current}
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
              <div
                className={`visual-editor${mode === 'read' && highlightOnly ? ' highlighted-reading' : ''}`}
              >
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
        {split && (
          <>
            <NoteSplitter
              position={splitPosition}
              onChange={(position) => onTabLayoutChange?.(tabId, { splitPosition: position })}
            />
            <div
              ref={previewRef}
              className='note-preview-pane'
              role='region'
              aria-label={t('Live preview')}
              onScroll={(event) => {
                pendingScroll.current = event.currentTarget.scrollTop;
                clearTimeout(previewTimer.current);
                previewTimer.current = setTimeout(() => {
                  onTabLayoutChange?.(tabId, { previewScrollTop: pendingScroll.current });
                  pendingScroll.current = null;
                }, 250);
              }}
            >
              {parsed.error || preview?.error ? (
                <p className='editor-notice error-text' role='alert'>
                  {t('This JSON document cannot be rendered safely: {error}', {
                    error: parsed.error || preview.error,
                  })}
                </p>
              ) : (
                <div
                  className='preview document-body'
                  onClick={(event) => {
                    const link = event.target.closest('[data-wiki-link]');
                    if (link) {
                      event.preventDefault();
                      onOpenLink(
                        link.dataset.target,
                        link.dataset.heading,
                        event.ctrlKey || event.metaKey
                      );
                    } else {
                      const anchor = event.target.closest('a[href]');
                      if (anchor) {
                        event.preventDefault();
                        window.api
                          .websiteAction('external', anchor.getAttribute('href'))
                          .catch((error) => notify(error.message));
                      }
                    }
                  }}
                  dangerouslySetInnerHTML={{ __html: preview?.html || '' }}
                />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
