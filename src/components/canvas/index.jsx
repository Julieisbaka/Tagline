import { useMemo } from 'react';
import { parseCanvas } from '../../lib/canvas/canvas.js';
import { useI18n } from '../../lib/i18n/i18n.js';
import JsonEditor from '../JsonEditor.jsx';
import JsonRecovery from '../JsonRecovery.jsx';
import NoteHeader from '../NoteHeader.jsx';
import CanvasEditor from './CanvasEditor.jsx';

export default function CanvasView({
  path,
  content,
  mode,
  setMode,
  onChange,
  onRestore,
  onRename,
  onOpenHistory,
  paths,
  contents,
  onOpenFile,
  onOpenUrl,
  onOpenLink,
  settings,
  extensions,
}) {
  const { t } = useI18n();
  const parsed = useMemo(() => {
    try {
      return { canvas: parseCanvas(content), error: null };
    } catch (error) {
      return { canvas: null, error: error.message };
    }
  }, [content]);
  const editorMode = mode === 'edit' ? 'source' : 'visual';

  return (
    <div className='note-view canvas-view'>
      <NoteHeader
        path={path}
        onRename={onRename}
        onOpenHistory={onOpenHistory}
        modeLabel={t('Canvas mode')}
        modeValue={editorMode}
        modeOptions={[
          { value: 'visual', label: t('Visual') },
          { value: 'source', label: t('JSON source') },
        ]}
        onModeChange={(value) => setMode(value === 'source' ? 'edit' : 'visual')}
      />
      {editorMode === 'source' ? (
        <>
          {parsed.error && (
            <div className='editor-notice source-fallback' role='alert'>
              {parsed.error}
              <JsonRecovery path={path} content={content} onRestore={onRestore} />
            </div>
          )}
          <JsonEditor
            className='canvas-json-editor'
            label={t('Canvas JSON')}
            value={content}
            onChange={onChange}
            height='100%'
            autoFocus
            settings={settings}
          />
        </>
      ) : parsed.error ? (
        <div className='canvas-invalid' role='alert'>
          <h2>{t('Invalid Canvas JSON')}</h2>
          <p>{parsed.error}</p>
          <button onClick={() => setMode('edit')}>{t('Open JSON source')}</button>
          <JsonRecovery path={path} content={content} onRestore={onRestore} />
        </div>
      ) : (
        <CanvasEditor
          canvas={parsed.canvas}
          path={path}
          minimap={settings.canvasMinimap === true}
          extensions={extensions}
          onChange={onChange}
          paths={paths}
          onEditSource={() => setMode('edit')}
          contents={contents}
          onOpenFile={onOpenFile}
          onOpenUrl={onOpenUrl}
          onOpenLink={onOpenLink}
          t={t}
          keybindings={settings.keybindings}
        />
      )}
    </div>
  );
}
