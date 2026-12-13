import { useState } from 'react';
import { useI18n } from '../../lib/i18n/i18n.js';
import { serializeTagDocument } from '../../lib/editor/tagDocument.js';

import ModalBackdrop from './ModalBackdrop.jsx';

export default function ImportDialog({ extensions, onImport, onClose }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const choose = async () => {
    setBusy(true);
    setError('');
    try {
      const doc = await window.api.importDocument();
      if (!doc.canceled) {
        const imported = await extensions.importDocument(doc.format, doc.source);
        if (
          !Array.isArray(imported.warnings) ||
          imported.warnings.some((warning) => typeof warning !== 'string')
        ) {
          throw new Error('The document importer returned invalid warnings.');
        }
        setResult({
          content: serializeTagDocument(imported.document),
          warnings: imported.warnings.join('\n'),
        });
        setName(doc.name);
      }
    } catch (e) {
      setResult(null);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const path = await onImport(
        name
          .trim()
          .replace(/[\\/:*?"<>|]/g, '-')
          .replace(/\.tagdoc$/i, '') + '.tagdoc',
        result.content
      );
      if (path) {
        onClose();
      } else {
        setError(t('Could not save imported note. Please try again.'));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <ModalBackdrop onMouseDown={() => !busy && onClose()}>
      <div
        className='modal dialog import-dialog'
        role='dialog'
        aria-modal='true'
        aria-label={t('Import document')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h3>{t('Import document')}</h3>
        <p>
          {t(
            'Choose a DOCX or PDF file. An enabled import extension converts it directly into a Tagline JSON document.'
          )}
        </p>
        <p>
          {t(
            'Review conversion warnings before saving. PDF imports extract text, not page layout; scanned PDFs require OCR outside Tagline.'
          )}
        </p>
        <button disabled={busy || extensions.loading} onClick={choose}>
          {t('Choose document')}
        </button>
        {result && (
          <>
            <label className='setting-row'>
              <span>{t('Note name')}</span>
              <input value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            {result.warnings && <pre role='status'>{result.warnings}</pre>}
            <textarea
              className='import-preview'
              aria-label={t('Imported JSON preview')}
              readOnly
              value={result.content}
            />
          </>
        )}
        {error && (
          <p role='alert' className='error-text'>
            {error}
          </p>
        )}
        <div className='dialog-buttons'>
          <button disabled={busy} onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className='primary' disabled={busy || !result || !name.trim()} onClick={save}>
            {t(busy ? 'Importing...' : 'Add to vault')}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
