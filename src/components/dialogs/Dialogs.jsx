import { useState } from 'react';
import { useI18n } from '../../lib/i18n/i18n.js';
import ModalBackdrop from './ModalBackdrop.jsx';
export { Palette } from './Palette.jsx';
export { SettingsDialog } from './Dialogs/SettingsDialog.jsx';

export function PromptDialog({ title, initial = '', onSubmit, onClose }) {
  const { t } = useI18n();
  const [value, setValue] = useState(initial);
  const submit = () => {
    const submitted = value.trim();
    onClose();
    if (submitted) {
      onSubmit(submitted);
    }
  };
  return (
    <ModalBackdrop onMouseDown={onClose}>
      <div
        className='modal dialog'
        role='dialog'
        aria-modal='true'
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h3>{title}</h3>
        <input
          autoFocus
          aria-label={title}
          value={value}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              submit();
            }
            if (e.key === 'Escape') {
              onClose();
            }
          }}
        />
        <div className='dialog-buttons'>
          <button onClick={onClose}>{t('Cancel')}</button>
          <button className='primary' onClick={submit}>
            OK
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
