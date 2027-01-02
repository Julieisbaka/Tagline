import { useEffect, useMemo, useRef, useState } from 'react';
import { scanCards } from '../../lib/evidence/evidenceCheckup.js';
import { useI18n } from '../../lib/i18n/i18n.js';
import { verifyQuote } from '../../lib/evidence/quoteVerification.js';
import {
  cancelOperation,
  createOperationId,
  formatUrlHost,
  isAbortError,
} from '../../lib/shared/networkOperation.js';
import ModalBackdrop from './ModalBackdrop.jsx';
import NetworkProgressStrip from './NetworkProgressStrip.jsx';

export default function QuoteVerificationDialog({ contents, onClose }) {
  const { t } = useI18n();
  const scan = useMemo(() => {
    try {
      return { cards: scanCards(contents), error: '' };
    } catch (error) {
      return { cards: [], error: error.message };
    }
  }, [contents]);
  const { cards } = scan;
  const [selected, setSelected] = useState('');
  const [url, setUrl] = useState('');
  const [quote, setQuote] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const activeRunRef = useRef(0);
  const activeOpRef = useRef('');
  const canceledRunsRef = useRef(new Set());

  const cancelActive = ({ showCanceled = false } = {}) => {
    if (activeRunRef.current) {
      canceledRunsRef.current.add(activeRunRef.current);
    }
    const opId = activeOpRef.current;
    activeOpRef.current = '';
    if (opId) {
      cancelOperation(opId);
    }
    if (mountedRef.current) {
      setBusy(false);
      setElapsedSeconds(0);
      if (showCanceled) {
        setError('');
        setMessage(t('Canceled.'));
      }
    }
  };

  const handleClose = () => {
    cancelActive({ showCanceled: false });
    onClose();
  };

  useEffect(() => {
    mountedRef.current = true;
    const canceledRuns = canceledRunsRef.current;
    return () => {
      mountedRef.current = false;
      if (activeRunRef.current) {
        canceledRuns.add(activeRunRef.current);
      }
      const opId = activeOpRef.current;
      activeOpRef.current = '';
      if (opId) {
        cancelOperation(opId);
      }
    };
  }, []);

  useEffect(() => {
    if (!busy) {
      setElapsedSeconds(0);
      return undefined;
    }
    const timer = setInterval(() => {
      setElapsedSeconds((seconds) => seconds + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [busy]);

  const selectCard = (value) => {
    setSelected(value);
    const card = cards[Number(value)];
    setQuote(value === '' ? '' : card.quote);
    setUrl(value === '' ? '' : card.citation?.url || '');
    setResult(null);
    setError('');
    setMessage('');
  };
  const run = async () => {
    const runId = ++runIdRef.current;
    activeRunRef.current = runId;
    const isCanceled = () => !mountedRef.current || canceledRunsRef.current.has(runId);
    const operationId = createOperationId('quote-source');
    activeOpRef.current = operationId;
    setBusy(true);
    setElapsedSeconds(0);
    setError('');
    setMessage('');
    setResult(null);
    try {
      const source = await window.api.fetchQuoteSource(url.trim(), { operationId });
      if (isCanceled()) {
        return;
      }
      setResult({ ...source, ...verifyQuote(quote, source.text) });
    } catch (e) {
      if (
        !isCanceled() &&
        !isAbortError(e) &&
        mountedRef.current &&
        activeRunRef.current === runId
      ) {
        setError(e.message);
      }
    } finally {
      if (activeOpRef.current === operationId) {
        activeOpRef.current = '';
      }
      if (mountedRef.current && activeRunRef.current === runId) {
        setBusy(false);
        setElapsedSeconds(0);
      }
    }
  };
  const labels = {
    match: 'Words found in sequence; punctuation and case were ignored.',
    omission:
      'Possible truncation or omitted words: matching passages are separated or an ellipsis is present.',
    review:
      'Some words were not found in order. Possible paraphrase, alteration, or unavailable text; review manually.',
    unverified: 'No comparable words were found. Review manually.',
  };
  const highlighted = [];
  if (result) {
    let position = 0;
    for (const [index, range] of result.ranges.entries()) {
      highlighted.push(result.text.slice(position, range.start));
      highlighted.push(<mark key={index}>{result.text.slice(range.start, range.end)}</mark>);
      position = range.end;
    }
    highlighted.push(result.text.slice(position));
  }
  return (
    <ModalBackdrop onMouseDown={handleClose}>
      <div
        className='modal dialog analysis-dialog'
        role='dialog'
        aria-modal='true'
        aria-labelledby='quote-title'
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h3 id='quote-title'>{t('Quote verification')}</h3>
        <p className='hint'>
          {t('Select a card or paste its evidence, then review the quote and URL before fetching.')}
        </p>
        <fieldset disabled={busy} className='analysis-fields'>
          <label>
            {t('Card')}
            <select value={selected} onChange={(e) => selectCard(e.target.value)}>
              <option value=''>{t('Paste evidence instead')}</option>
              {cards.map((card, index) => (
                <option key={`${card.path}:${card.lineIndex}`} value={index}>
                  {card.path} — {card.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Source URL')}
            <input
              type='url'
              value={url}
              maxLength={2048}
              onChange={(e) => {
                setUrl(e.target.value);
                setResult(null);
              }}
            />
          </label>
          <label>
            {t('Evidence to compare')}
            <textarea
              rows={7}
              maxLength={20000}
              value={quote}
              onChange={(e) => {
                setQuote(e.target.value);
                setResult(null);
              }}
            />
          </label>
        </fieldset>
        <p className='hint'>
          {t(
            'Matches ignore punctuation and case. This cannot verify meaning, context, hidden text, or selective shortening. Review the original source.'
          )}
        </p>
        {busy && (
          <NetworkProgressStrip
            label={t('Fetching source')}
            counter={elapsedSeconds > 0 ? t('{seconds}s elapsed', { seconds: elapsedSeconds }) : ''}
            sublabel={
              url.trim() ? t('Fetching {host}...', { host: formatUrlHost(url.trim()) }) : ''
            }
            percent={null}
            onCancel={() => cancelActive({ showCanceled: true })}
            cancelLabel={t('Cancel')}
          />
        )}
        <div className='dialog-buttons'>
          <button type='button' onClick={handleClose}>
            {t('Close')}
          </button>
          <button className='primary' disabled={busy || !url.trim() || !quote.trim()} onClick={run}>
            {t(busy ? 'Fetching source...' : 'Fetch and compare')}
          </button>
        </div>
        {(error || scan.error) && (
          <p className='error-text' role='alert'>
            {error || scan.error}
          </p>
        )}
        {message && <p role='status'>{message}</p>}
        {result && (
          <section aria-live='polite'>
            <p>
              <strong>{t(labels[result.status])}</strong>
            </p>
            <p>
              {t('{matched} of {total} words matched.', {
                matched: result.matched,
                total: result.total,
              })}
            </p>
            {result.limited && <p>{t('Comparison stopped at the work limit.')}</p>}
            <p className='hint'>{t('Fetched source: {url}', { url: result.url })}</p>
            <div
              className='quote-source'
              tabIndex={0}
              aria-label={t('Fetched source with matching words highlighted')}
            >
              {highlighted}
            </div>
          </section>
        )}
      </div>
    </ModalBackdrop>
  );
}
