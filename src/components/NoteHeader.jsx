import { useI18n } from '../lib/i18n/i18n.js';
import { useNoteTitleRename } from './useNoteTitleRename.js';

export default function NoteHeader({
  path,
  onRename,
  onOpenHistory,
  modeLabel,
  modeValue,
  modeOptions,
  onModeChange,
  leadingActions = null,
  children = null,
}) {
  const { t } = useI18n();
  const { title, setTitle, renameSubmitting, renameError, commitTitle } = useNoteTitleRename(
    path,
    onRename
  );

  return (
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
        {leadingActions}
        <button onClick={onOpenHistory}>{t('History')}</button>
        <select
          aria-label={modeLabel}
          value={modeValue}
          onChange={(event) => onModeChange(event.target.value)}
        >
          {modeOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {children}
      </div>
    </div>
  );
}
