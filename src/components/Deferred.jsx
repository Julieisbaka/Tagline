import { useEffect, useState } from 'react';
import { useI18n } from '../lib/i18n/i18n.js';
import ErrorBoundary, { formatErrorSummary } from './ErrorBoundary.jsx';
import ModalBackdrop from './dialogs/ModalBackdrop.jsx';

export function deferred(load, modal = false) {
  let cached;
  let pending;
  function Content({ viewProps, status, attempt }) {
    const [View, setView] = useState(() => cached);
    const [error, setError] = useState(null);
    useEffect(() => {
      if (cached) {
        setView(() => cached);
        return;
      }
      let active = true;
      pending ||= load()
        .then((module) => {
          cached = module.default;
          return cached;
        })
        .catch((err) => {
          pending = null;
          throw err;
        });
      pending.then(
        (view) => {
          if (active) {
            setView(() => view);
          }
        },
        (err) => {
          if (active) {
            setError(err);
          }
        }
      );
      return () => {
        active = false;
      };
    }, [attempt]);
    if (error) {
      throw error;
    }
    return View ? <View {...viewProps} /> : status(null);
  }
  return function Deferred(props) {
    const { t } = useI18n();
    const [attempt, setAttempt] = useState(0);
    const retry = (reset) => {
      pending = null;
      setAttempt((count) => count + 1);
      reset();
    };
    const status = (error, reset) => {
      const detail = formatErrorSummary(error);
      const content = (
        <div
          className={modal ? 'modal dialog deferred-fallback' : 'empty-workspace deferred-fallback'}
          role={modal ? 'dialog' : undefined}
          aria-modal={modal || undefined}
          aria-label={modal ? (error ? t('Could not load this view') : t('Loading…')) : undefined}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <p role={error ? 'alert' : 'status'}>
            {error
              ? detail
                ? t('Could not load this view: {error}', { error: detail })
                : t('Could not load this view')
              : t('Loading…')}
          </p>
          {(error || modal) && (
            <div className={modal ? 'dialog-buttons' : 'error-boundary-actions'}>
              {error && (
                <button type='button' className='error-boundary-retry' onClick={() => retry(reset)}>
                  {t('Retry')}
                </button>
              )}
              {(modal || (error && props.onClose)) && (
                <button type='button' onClick={props.onClose}>
                  {t('Close')}
                </button>
              )}
            </div>
          )}
        </div>
      );
      return modal ? <div className='modal-backdrop'>{content}</div> : content;
    };
    const content = (
      <ErrorBoundary region='deferred' fallback={({ error, reset }) => status(error, reset)}>
        <Content viewProps={props} status={status} attempt={attempt} />
      </ErrorBoundary>
    );
    // Preserve the invoking control across loading and loaded dialog focus scopes.
    return modal ? (
      <ModalBackdrop className='deferred-dialog' onMouseDown={props.onClose}>
        {content}
      </ModalBackdrop>
    ) : (
      content
    );
  };
}
