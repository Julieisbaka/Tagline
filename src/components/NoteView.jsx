import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cardStats, formatDuration, getSectionAt } from '../lib/evidence/card.js';
import { readFrontmatter, splitFrontmatter } from '../lib/markdown/frontmatter.js';
import { FrontmatterStep, recordFrontmatter } from '../lib/editor/frontmatterHistory.js';
import { headingText } from '../lib/markdown/markdown.js';
import { useI18n } from '../lib/i18n/i18n.js';
import { binding, displayBinding } from '../lib/commands/keybindings.js';
import { calibrateReading, readingAssessment, readingSeconds } from '../lib/speech/readTime.js';
import { baseName, isFlow, outline } from '../lib/vault/vault.js';
import { visualBlocker, visualSelection } from '../lib/editor/visualHelpers.js';
import { deferred } from './Deferred.jsx';
import Icon from './Icon.jsx';
import NoteProperties from './NoteProperties.jsx';

const Editor = deferred(() => import('./Editor.jsx'));
const FlowEditor = deferred(() => import('./flow-editor/FlowEditor.jsx'));
const Preview = deferred(() => import('./Preview.jsx'));
const VisualEditor = deferred(() => import('./VisualEditor.jsx'));

export default function NoteView({
  path,
  content,
  mode,
  setMode,
  highlightOnly,
  setHighlightOnly,
  jump,
  noteNames,
  notePaths,
  notify,
  resolve,
  onChange,
  onOpenLink,
  onTagClick,
  onSendCard,
  onCursor,
  onCursorStats,
  onRename,
  editorRef,
  visualRef,
  onVisualEditorReady,
  onExport,
  onTestHypothesis,
  onSummarize,
  onCreateCitation,
  onOpenHistory,
  onRestore,
  settings,
  onDismissVisualNotice,
  extensions,
  tabId,
  tabLayout,
  onTabLayoutChange,
}) {
  const { t } = useI18n();
  const previousMode = useRef({ path, mode });
  const [modeAnnouncement, setModeAnnouncement] = useState('');
  const split = tabLayout?.split === true;
  const splitPosition = Math.max(20, Math.min(80, tabLayout?.splitPosition ?? 50));
  const previewScrollTop = tabLayout?.previewScrollTop;
  const previewPaneRef = useRef(null);
  const savedPreviewScroll = useRef(previewScrollTop);
  savedPreviewScroll.current = previewScrollTop;
  const pendingPreviewScroll = useRef(null);
  const previewScrollTimer = useRef(null);
  const splitDrag = useRef(false);
  const restorePreviewScroll = useCallback(() => {
    if (previewPaneRef.current && Number.isFinite(savedPreviewScroll.current)) {
      previewPaneRef.current.scrollTop = savedPreviewScroll.current;
    }
  }, []);
  const flushPreviewScroll = useCallback(() => {
    clearTimeout(previewScrollTimer.current);
    previewScrollTimer.current = null;
    const pending = pendingPreviewScroll.current;
    pendingPreviewScroll.current = null;
    if (pending) {
      onTabLayoutChange?.(pending.tabId, { previewScrollTop: pending.scrollTop });
    }
  }, [onTabLayoutChange]);
  useEffect(() => () => flushPreviewScroll(), [tabId, path, mode, split, flushPreviewScroll]);
  const updateTabLayout = (layout) => onTabLayoutChange?.(tabId, layout);
  useEffect(() => {
    const previous = previousMode.current;
    previousMode.current = { path, mode };
    if (previous.path === path && previous.mode !== mode) {
      const label = isFlow(path)
        ? t(mode === 'edit' ? 'JSON source' : 'Visual')
        : t(mode === 'visual' ? 'Visual' : mode === 'edit' ? 'Source' : 'Read');
      setModeAnnouncement(t('Editor mode changed to {mode}', { mode: label }));
    }
  }, [path, mode, t]);
  const modeStatus = (
    <span
      className='sr-only'
      data-announcement='editor-mode'
      role='status'
      aria-live='polite'
      aria-atomic='true'
    >
      {modeAnnouncement}
    </span>
  );
  const metadata = useMemo(() => (isFlow(path) ? null : readFrontmatter(content)), [path, content]);
  const contentRef = useRef(content);
  contentRef.current = content;
  const changeProperties = (next) => {
    const before = splitFrontmatter(contentRef.current).prefix;
    const after = splitFrontmatter(next).prefix;
    if (visualRef.current && before !== after) {
      recordFrontmatter(visualRef.current, before, after);
    } else {
      contentRef.current = next;
      onChange(next);
    }
  };
  const applyFrontmatterTransaction = (transaction) => {
    const step = transaction.steps.findLast((item) => item instanceof FrontmatterStep);
    if (step) {
      const next = step.after + splitFrontmatter(contentRef.current).body;
      contentRef.current = next;
      onChange(next);
    }
  };
  const localRef = useRef(null);
  const viewRef = editorRef || localRef;
  const blocker = mode === 'visual' ? visualBlocker(content) : null;
  const sourceMode = mode === 'edit' || !!blocker;
  const sendCurrent = () => {
    if (!sourceMode) {
      return onSendCard(0, visualRef.current ? visualSelection(visualRef.current) : '');
    }
    const view = viewRef.current;
    const selection = view?.state.selection.main;
    return onSendCard(
      selection?.head ?? cursor,
      view ? view.state.sliceDoc(selection.from, selection.to) : ''
    );
  };
  const [cursor, setCursorState] = useState(0);
  const [visualSection, setVisualSection] = useState('');
  const setCursor = (pos) => {
    setCursorState(pos);
    onCursor?.(pos);
  };
  const [title, setTitle] = useState(baseName(path));
  const [renameSubmitting, setRenameSubmitting] = useState(false);
  const [renameError, setRenameError] = useState('');
  useEffect(() => setTitle(baseName(path)), [path]);

  // Status-bar stats: whole document plus the card under the cursor.
  const docStats = useMemo(() => (isFlow(path) ? null : cardStats(content)), [content, path]);
  const section = useMemo(
    () =>
      isFlow(path) || mode === 'read'
        ? null
        : sourceMode
          ? getSectionAt(content, cursor)
          : getSectionAt(visualSection, 0),
    [content, cursor, mode, path, sourceMode, visualSection]
  );
  const sectionStats = useMemo(() => (section ? cardStats(section.text) : null), [section]);
  const calibration = useMemo(() => {
    try {
      return { profile: calibrateReading(settings.readingSamples), error: '' };
    } catch (error) {
      return { profile: null, error: error.message };
    }
  }, [settings.readingSamples]);

  const publishCursorStats = useCallback(() => {
    if (!docStats) {
      return onCursorStats(null);
    }
    const spm = settings.syllablesPerMinute || 375;
    const profile = calibration.profile;
    const assessment = readingAssessment(docStats, spm, profile);
    const parts = {
      cards: t('{count} cards', { count: docStats.cards }),
      words: t('{count} words', { count: docStats.words }),
      highlighted: t('{count} highlighted (~{time} read)', {
        count: docStats.highlighted,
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
    if (calibration.error) {
      parts.error = calibration.error;
    }
    if (section && sectionStats) {
      parts.section = t('“{title}”: {count} hl / ~{time}', {
        title: headingText(outline(section.text)[0]?.text ?? section.title, content).slice(0, 30),
        count: sectionStats.highlighted,
        time: formatDuration(readingSeconds(sectionStats, spm, profile)),
      });
    }
    onCursorStats(parts);
  }, [
    docStats,
    sectionStats,
    section,
    content,
    settings.syllablesPerMinute,
    calibration,
    onCursorStats,
    t,
  ]);
  useEffect(() => {
    const timer = setTimeout(publishCursorStats, 200);
    return () => clearTimeout(timer);
  }, [publishCursorStats]);

  const commitTitle = () => {
    const t = title.trim();
    if (renameSubmitting) {
      return;
    }
    if (t && t !== baseName(path)) {
      setRenameSubmitting(true);
      onRename(path, t, (error, result) => {
        setRenameSubmitting(false);
        if (error) {
          setRenameError(error || 'Rename failed');
          // Restore previous title on error
          setTitle(baseName(path));
        } else {
          setRenameError('');
          setTitle(result ? result : baseName(path));
        }
      });
    } else if (t || !t) {
      // When field is empty or matches current name, just reset to base name
      setTitle(baseName(path));
    }
  };

  if (isFlow(path)) {
    return (
      <div className='note-view'>
        {modeStatus}
        <div className='note-header'>
          <input
            className='note-title'
            aria-label={t('Note title')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
            disabled={renameSubmitting}
            title={renameError || ''}
          />
          {renameError && (
            <span className='error-text' role='alert'>
              {renameError}
            </span>
          )}
          <div className='note-actions'>
            <button onClick={onOpenHistory}>{t('History')}</button>
            <select
              aria-label={t('Flow mode')}
              value={mode === 'edit' ? 'source' : 'visual'}
              onChange={(event) => setMode(event.target.value === 'source' ? 'edit' : 'visual')}
            >
              <option value='visual'>{t('Visual')}</option>
              <option value='source'>{t('JSON source')}</option>
            </select>
          </div>
        </div>
        <FlowEditor
          path={path}
          mode={mode}
          content={content}
          jump={jump?.path === path ? jump : null}
          notePaths={notePaths}
          resolve={resolve}
          onOpenLink={onOpenLink}
          onChange={onChange}
          onRestore={onRestore}
          focusNewFlowRow={settings.focusNewFlowRow}
          keybindings={settings.keybindings}
          settings={settings}
          extensions={extensions}
        />
      </div>
    );
  }

  return (
    <div className='note-view'>
      {modeStatus}
      <div className='note-header'>
        <input
          className='note-title'
          aria-label={t('Note title')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
          disabled={renameSubmitting}
          title={renameError || ''}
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
            onChange={(e) => setMode(e.target.value)}
          >
            <option value='visual'>{t('Visual')}</option>
            <option value='edit'>{t('Source')}</option>
            <option value='read'>{t('Read')}</option>
          </select>
          {mode !== 'read' && (
            <button aria-pressed={split} onClick={() => updateTabLayout({ split: !split })}>
              {t('Split view')}
            </button>
          )}
          <button onClick={onExport}>{t('Export')}</button>
          {onTestHypothesis && (
            <button
              title={t('Test a hypothesis against this note (Political DEBATE)')}
              onClick={onTestHypothesis}
            >
              {t('Hypothesis')}
            </button>
          )}
          {onSummarize && <button onClick={onSummarize}>{t('Summarize')}</button>}
          {mode !== 'read' && <button onClick={onCreateCitation}>{t('Create citation')}</button>}
          {mode === 'read' && (
            <button
              className={`icon-btn${highlightOnly ? ' active' : ''}`}
              aria-label={t('Show highlighted text only')}
              title={t('Show highlighted text only')}
              onClick={() => setHighlightOnly(!highlightOnly)}
            >
              <Icon name='highlighter' />
            </button>
          )}
          {mode !== 'read' && (
            <button
              className='icon-btn'
              aria-label={t('Send card')}
              title={`${t('Send card')} ${displayBinding(binding('send-card', settings.keybindings))}`}
              onClick={sendCurrent}
            >
              <Icon name='send' />
            </button>
          )}
          <button
            className='icon-btn'
            aria-label={t(mode !== 'read' ? 'Read note' : 'Edit note')}
            title={`${t(mode !== 'read' ? 'Read' : 'Edit')} ${displayBinding(binding('toggle-mode', settings.keybindings))}`}
            onClick={() => setMode(mode !== 'read' ? 'read' : settings.editorMode)}
          >
            <Icon name={mode !== 'read' ? 'eye' : 'edit'} />
          </button>
        </div>
      </div>
      {mode === 'visual' && !blocker && !settings.internalFlags?.visualNoticeDismissed && (
        <div className='editor-notice dismissible-notice'>
          <span>
            {t(
              'Visual edits normalize Markdown formatting. Source mode preserves exact syntax. Ctrl+click a wiki link to follow it.'
            )}
          </span>
          <button
            className='icon-btn'
            aria-label={t('Dismiss visual editor notice')}
            onClick={onDismissVisualNotice}
          >
            &times;
          </button>
        </div>
      )}
      {blocker && (
        <div className='editor-notice source-fallback' role='status'>
          {t(
            'This note contains {kind}. Showing source to preserve it; visual mode will not rewrite this note.',
            { kind: t(blocker) }
          )}
        </div>
      )}
      {metadata?.error && (
        <div className='editor-notice error-text' role='alert'>
          {t('Invalid YAML frontmatter: {error}', { error: metadata.error })}
        </div>
      )}
      {!sourceMode && (mode === 'visual' || metadata?.prefix) && (
        <NoteProperties
          content={content}
          onChange={changeProperties}
          editable={mode === 'visual'}
          notify={notify}
          onEditSource={() => setMode('edit')}
          visualRef={visualRef}
          getContent={() => contentRef.current}
        />
      )}
      <div
        className={`note-body${split && mode !== 'read' ? ' split-view' : ''}${settings.readableWidth ? ' readable' : ''}${settings.editorFocusOutline ? ' editor-focus-outline' : ''}`}
        style={split && mode !== 'read' ? { '--note-split': `${splitPosition}%` } : undefined}
      >
        <div className='note-edit-pane'>
          {sourceMode ? (
            <Editor
              jump={jump?.path === path ? jump : null}
              keybindings={settings.keybindings}
              settings={settings}
              value={content}
              onChange={onChange}
              noteNames={noteNames}
              notePaths={notePaths}
              notify={notify}
              onOpenLink={onOpenLink}
              onSendCard={onSendCard}
              onCursor={setCursor}
              viewRef={viewRef}
            />
          ) : mode === 'visual' ? (
            <VisualEditor
              value={content}
              onChange={(next) => {
                contentRef.current = next;
                onChange(next);
              }}
              onOpenLink={onOpenLink}
              spellcheck={settings.visualSpellcheck}
              onReady={onVisualEditorReady}
              keybindings={settings.keybindings}
              onSendCard={sendCurrent}
              onSection={setVisualSection}
              noteNames={noteNames}
              notePaths={notePaths}
              notify={notify}
              visualRef={visualRef}
              onFrontmatterTransaction={applyFrontmatterTransaction}
              jump={jump?.path === path ? jump : null}
              toolbarVisible={settings.visualToolbar}
            />
          ) : (
            <Preview
              content={content}
              resolve={resolve}
              onOpenLink={onOpenLink}
              onTagClick={onTagClick}
              highlightOnly={highlightOnly}
              scrollTo={jump && jump.path === path ? jump : null}
            />
          )}
        </div>
        {split && mode !== 'read' && (
          <>
            <div
              className='note-splitter'
              role='separator'
              aria-orientation='vertical'
              aria-label={t('Resize editor and preview')}
              aria-valuemin={20}
              aria-valuemax={80}
              aria-valuenow={Math.round(splitPosition)}
              tabIndex={0}
              title={t('Drag to resize; double-click to reset')}
              onPointerDown={(event) => {
                if (event.button !== 0) {
                  return;
                }
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                splitDrag.current = true;
                document.body.classList.add('resizing-panels');
              }}
              onPointerMove={(event) => {
                if (!splitDrag.current) {
                  return;
                }
                const bounds = event.currentTarget.parentElement.getBoundingClientRect();
                const position = ((event.clientX - bounds.left) / bounds.width) * 100;
                updateTabLayout({
                  splitPosition: Math.round(Math.max(20, Math.min(80, position))),
                });
              }}
              onPointerUp={(event) => {
                if (!splitDrag.current) {
                  return;
                }
                splitDrag.current = false;
                document.body.classList.remove('resizing-panels');
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onPointerCancel={(event) => {
                if (!splitDrag.current) {
                  return;
                }
                splitDrag.current = false;
                document.body.classList.remove('resizing-panels');
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onLostPointerCapture={() => {
                splitDrag.current = false;
                document.body.classList.remove('resizing-panels');
              }}
              onDoubleClick={() => updateTabLayout({ splitPosition: 50 })}
              onKeyDown={(event) => {
                const amount = event.shiftKey ? 8 : 2;
                if (event.key === 'ArrowRight') {
                  updateTabLayout({ splitPosition: Math.min(80, splitPosition + amount) });
                } else if (event.key === 'ArrowLeft') {
                  updateTabLayout({ splitPosition: Math.max(20, splitPosition - amount) });
                } else if (event.key === 'Home') {
                  updateTabLayout({ splitPosition: 20 });
                } else if (event.key === 'End') {
                  updateTabLayout({ splitPosition: 80 });
                } else if (event.key === 'Enter') {
                  updateTabLayout({ splitPosition: 50 });
                } else {
                  return;
                }
                event.preventDefault();
              }}
            />
            <div
              ref={previewPaneRef}
              className='note-preview-pane'
              role='region'
              aria-label={t('Live preview')}
              onScroll={(event) => {
                pendingPreviewScroll.current = { tabId, scrollTop: event.currentTarget.scrollTop };
                clearTimeout(previewScrollTimer.current);
                previewScrollTimer.current = setTimeout(flushPreviewScroll, 250);
              }}
            >
              <Preview
                content={content}
                resolve={resolve}
                onOpenLink={onOpenLink}
                onTagClick={onTagClick}
                highlightOnly={false}
                onReady={restorePreviewScroll}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
