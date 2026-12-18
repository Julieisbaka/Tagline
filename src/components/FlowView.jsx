import { useEffect, useRef, useState } from 'react';
import { baseName } from '../lib/vault/vault.js';
import { useI18n } from '../lib/i18n/i18n.js';
import { deferred } from './Deferred.jsx';

const FlowEditor = deferred(() => import('./flow-editor/FlowEditor.jsx'));

export default function FlowView({
  path,
  content,
  mode,
  setMode,
  jump,
  notePaths,
  resolve,
  onChange,
  onOpenLink,
  onRename,
  onOpenHistory,
  onRestore,
  settings,
  extensions,
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(baseName(path));
  const [renameSubmitting, setRenameSubmitting] = useState(false);
  const [renameError, setRenameError] = useState('');
  const [modeAnnouncement, setModeAnnouncement] = useState('');
  const previousMode = useRef({ path, mode });
  useEffect(() => setTitle(baseName(path)), [path]);
  useEffect(() => {
    const previous = previousMode.current;
    previousMode.current = { path, mode };
    if (previous.path === path && previous.mode !== mode) {
      setModeAnnouncement(
        t('Editor mode changed to {mode}', { mode: t(mode === 'edit' ? 'JSON source' : 'Visual') })
      );
    }
  }, [path, mode, t]);

  const commitTitle = () => {
    const next = title.trim();
    if (renameSubmitting) {
      return;
    }
    if (!next || next === baseName(path)) {
      setTitle(baseName(path));
      return;
    }
    setRenameSubmitting(true);
    onRename(path, next, (error, result) => {
      setRenameSubmitting(false);
      setRenameError(error || '');
      setTitle(error ? baseName(path) : baseName(result || path));
    });
  };

  return (
    <div className='note-view'>
      <span
        className='sr-only'
        data-announcement='editor-mode'
        role='status'
        aria-live='polite'
        aria-atomic='true'
      >
        {modeAnnouncement}
      </span>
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
