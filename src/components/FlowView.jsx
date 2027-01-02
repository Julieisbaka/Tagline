import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n/i18n.js';
import { deferred } from './Deferred.jsx';
import NoteHeader from './NoteHeader.jsx';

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
  const [modeAnnouncement, setModeAnnouncement] = useState('');
  const previousMode = useRef({ path, mode });
  useEffect(() => {
    const previous = previousMode.current;
    previousMode.current = { path, mode };
    if (previous.path === path && previous.mode !== mode) {
      setModeAnnouncement(
        t('Editor mode changed to {mode}', { mode: t(mode === 'edit' ? 'JSON source' : 'Visual') })
      );
    }
  }, [path, mode, t]);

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
      <NoteHeader
        path={path}
        onRename={onRename}
        onOpenHistory={onOpenHistory}
        modeLabel={t('Flow mode')}
        modeValue={mode === 'edit' ? 'source' : 'visual'}
        modeOptions={[
          { value: 'visual', label: t('Visual') },
          { value: 'source', label: t('JSON source') },
        ]}
        onModeChange={(value) => setMode(value === 'source' ? 'edit' : 'visual')}
      />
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
