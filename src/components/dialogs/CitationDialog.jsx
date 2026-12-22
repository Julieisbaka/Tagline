import { useState } from 'react';
import { dateValue, parseDate } from '../../lib/shared/calendar.js';
import { validateCitation } from '../../lib/evidence/citation.js';
import { citationLabel } from '../../lib/editor/debateNodes.js';
import { useI18n } from '../../lib/i18n/i18n.js';
import DatePicker from '../DatePicker.jsx';

import ModalBackdrop from './ModalBackdrop.jsx';

export default function CitationDialog({ onInsert, onClose, initialValues, editing = false }) {
  const { t } = useI18n();
  const [values, setValues] = useState({
    author: '',
    year: '',
    title: '',
    publication: '',
    url: '',
    accessed: editing ? '' : dateValue(new Date()),
    ...initialValues,
  });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const extract = async () => {
    setLoading(true);
    setError('');
    setMessage('');
    const original = { ...values };
    try {
      const fields = await window.api.extractCitation(original.url);
      setValues((current) => {
        if (current.url !== original.url) {
          return current;
        }
        const next = { ...current };
        if (fields.url) {
          next.url = fields.url;
        }
        for (const key of ['author', 'year', 'title', 'publication']) {
          if (!current[key].trim() && current[key] === original[key] && fields[key]) {
            next[key] = fields[key];
          }
        }
        return next;
      });
      setMessage(
        t(
          'Available fields extracted. Review the citation before using it; existing fields were kept.'
        )
      );
    } catch (error) {
      setError(t(error.message));
    } finally {
      setLoading(false);
    }
  };
  let citation = '';
  try {
    validateCitation(values);
    citation = citationLabel(values);
  } catch {
    /* Display validation errors on submission, not while typing. */
  }
  const perform = async (copy) => {
    setError('');
    try {
      if (values.accessed && !parseDate(values.accessed)) {
        throw new Error(t('Enter a valid date in YYYY-MM-DD format.'));
      }
      if (editing) {
        validateCitation({
          ...values,
          author: values.author || 'Author',
          year: values.year || '2000',
        });
      } else {
        validateCitation(values);
      }
      const text = citationLabel(values);
      if (copy) {
        await navigator.clipboard.writeText(text);
        setMessage(t('Copied citation'));
      } else {
        await onInsert(text, values);
        onClose();
      }
    } catch (e) {
      setError(t(e.message));
    }
  };
  return (
    <ModalBackdrop onMouseDown={onClose}>
      <form
        className='modal dialog citation-dialog'
        onMouseDown={(e) => e.stopPropagation()}
        role='dialog'
        aria-modal='true'
        aria-label={t(editing ? 'Edit citation fields' : 'Create citation')}
        onSubmit={(e) => {
          e.preventDefault();
          perform(false);
        }}
      >
        <h3>{t(editing ? 'Edit citation fields' : 'Create citation')}</h3>
        {editing && (
          <p>
            {t(
              'Existing citation text is kept unchanged. Empty citations are filled from the fields.'
            )}
          </p>
        )}
        <p>{t('Paste a public article URL or DOI.')}</p>
        <div className='citation-url'>
          <input
            name='url'
            type='url'
            aria-label={t('Article URL')}
            placeholder='https://...'
            value={values.url}
            disabled={loading}
            onChange={(e) => setValues({ ...values, url: e.target.value })}
          />
          <button type='button' disabled={loading || !values.url.trim()} onClick={extract}>
            {t(loading ? 'Extracting...' : 'Autofill from URL')}
          </button>
        </div>
        {Object.entries({
          author: 'Author',
          year: 'Year',
          title: 'Title',
          publication: 'Publication',
          accessed: 'Access date',
        }).map(([key, label]) =>
          key === 'accessed' ? (
            <div className='setting-row date-setting-row' key={key}>
              <span>{t(label)}</span>
              <DatePicker
                name={key}
                label={t(label)}
                value={values[key]}
                onChange={(value) => setValues((current) => ({ ...current, [key]: value }))}
              />
            </div>
          ) : (
            <label className='setting-row' key={key}>
              <span>{t(label)}</span>
              <input
                name={key}
                value={values[key]}
                autoFocus={key === 'author'}
                type='text'
                required={!editing && ['author', 'year'].includes(key)}
                onChange={(e) => setValues({ ...values, [key]: e.target.value })}
              />
            </label>
          )
        )}
        <pre className='citation-preview'>{citation}</pre>
        {error && (
          <p role='alert' className='error-text'>
            {error}
          </p>
        )}
        {message && <p role='status'>{message}</p>}
        <div className='dialog-buttons'>
          <button type='button' onClick={onClose}>
            {t('Cancel')}
          </button>
          {!editing && (
            <button type='button' onClick={() => perform(true)}>
              {t('Copy citation')}
            </button>
          )}
          <button type='submit' className='primary' disabled={!onInsert}>
            {t(editing ? 'Save citation fields' : 'Insert citation')}
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
}
