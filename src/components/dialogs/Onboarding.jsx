import { useEffect, useRef, useState } from 'react';
import logo from '../../../build/icon.svg';
import { useI18n } from '../../lib/i18n/i18n.js';
import Icon from '../Icon.jsx';
import ModalBackdrop from './ModalBackdrop.jsx';

const STEPS = [
  { title: 'Welcome to Tagline', label: 'Your vault' },
  { title: 'A place for your debate work', label: 'Your workspace' },
  { title: 'Start working', label: 'Get started' },
];

const DOCUMENTS = [
  { title: 'Notes', detail: 'Write evidence, citations, and speech documents.', icon: 'file' },
  { title: 'Flows', detail: 'Track arguments and responses across speeches.', icon: 'flow' },
  { title: 'Canvases', detail: 'Arrange and connect ideas visually.', icon: 'canvas' },
];

export default function Onboarding({
  onFinish,
  onOpenVault,
  onCreateSample,
  onCreateNote,
  onCreateFlow,
  onCreateCanvas,
  onSettings,
  hasVault,
  error,
  clearError,
}) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const titleRef = useRef(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, [step]);

  useEffect(() => {
    if (error) {
      setActionError(error);
    }
  }, [error]);

  const openVault = async (action) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setActionError('');
    clearError();
    try {
      if (await action()) {
        setStep(1);
      }
    } catch (error) {
      setActionError(String(error?.message || error));
    } finally {
      setBusy(false);
    }
  };

  const start = (action) => {
    onFinish();
    action();
  };

  return (
    <ModalBackdrop
      className='modal-backdrop onboarding-backdrop'
      onMouseDown={busy ? undefined : onFinish}
    >
      <div
        className='modal dialog onboarding-dialog'
        role='dialog'
        aria-modal='true'
        aria-labelledby='onboarding-title'
        aria-describedby='onboarding-description'
        onMouseDown={(event) => event.stopPropagation()}
      >
        <aside className='onboarding-rail'>
          <div className='onboarding-brand'>
            <img src={logo} alt='' width={36} height={36} />
            <span>Tagline</span>
          </div>
          <nav className='onboarding-step-list' aria-label={t('Onboarding steps')}>
            {STEPS.map((item, index) => (
              <button
                key={item.title}
                type='button'
                className={index === step ? 'active' : index < step ? 'complete' : ''}
                aria-label={t('Step {step}: {label}', { step: index + 1, label: t(item.label) })}
                aria-current={index === step ? 'step' : undefined}
                disabled={busy}
                onClick={() => setStep(index)}
              >
                <span className='onboarding-step-number'>{index + 1}</span>
                <span>{t(item.label)}</span>
              </button>
            ))}
          </nav>
          <p className='onboarding-progress' role='status'>
            {t('Step {step} of {count}', { step: step + 1, count: STEPS.length })}
          </p>
        </aside>

        <div className='onboarding-main'>
          <div className='onboarding-copy'>
            <p className='onboarding-eyebrow'>{t(STEPS[step].label)}</p>
            <h2 id='onboarding-title' ref={titleRef} tabIndex='-1'>
              {t(STEPS[step].title)}
            </h2>
            <p id='onboarding-description'>
              {step === 0 &&
                t(
                  'A vault is a folder on your computer. Your notes, flows, and canvases are stored there; no account is required.'
                )}
              {step === 1 &&
                t('Use these documents together to prepare evidence and follow the round.')}
              {step === 2 &&
                t(
                  hasVault
                    ? 'Choose a first task, or explore your vault at your own pace.'
                    : 'Open a folder or create a sample vault to start working.'
                )}
            </p>
          </div>

          {step === 0 && (
            <div className='onboarding-vault-options'>
              {hasVault ? (
                <div className='onboarding-vault-current'>
                  <Icon name='vault' size={24} />
                  <div>
                    <strong>{t('Vault open')}</strong>
                    <small>{t('Your files stay together in this folder.')}</small>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type='button'
                    className='onboarding-option onboarding-option-primary'
                    disabled={busy}
                    onClick={() => openVault(onOpenVault)}
                  >
                    <span className='onboarding-option-icon'>
                      <Icon name='folder-plus' size={22} />
                    </span>
                    <span>
                      <strong>{t('Open folder as vault')}</strong>
                      <small>{t('Choose an existing folder or create a new one.')}</small>
                    </span>
                    <Icon name='chevron-right' size={18} />
                  </button>
                  <button
                    type='button'
                    className='onboarding-option'
                    disabled={busy}
                    onClick={() => openVault(onCreateSample)}
                  >
                    <span className='onboarding-option-icon'>
                      <Icon name='file-plus' size={22} />
                    </span>
                    <span>
                      <strong>{t('Create sample vault')}</strong>
                      <small>{t('Explore an example before starting your own.')}</small>
                    </span>
                    <Icon name='chevron-right' size={18} />
                  </button>
                </>
              )}
            </div>
          )}

          {(actionError || error) && (
            <p className='error-text' role='alert'>
              {actionError || error}
            </p>
          )}

          {step === 1 && (
            <div className='onboarding-ready-grid'>
              {DOCUMENTS.map((item) => (
                <div key={item.title}>
                  <Icon name={item.icon} size={22} />
                  <strong>{t(item.title)}</strong>
                  <small>{t(item.detail)}</small>
                </div>
              ))}
            </div>
          )}

          {step === 2 && hasVault && (
            <div className='onboarding-ready-grid onboarding-actions'>
              {[
                { label: 'Create a note', icon: 'file-plus', action: onCreateNote },
                { label: 'Create a flow', icon: 'flow', action: onCreateFlow },
                { label: 'Create a canvas', icon: 'canvas', action: onCreateCanvas },
              ].map((item) => (
                <button key={item.label} type='button' onClick={() => start(item.action)}>
                  <Icon name={item.icon} size={22} />
                  <strong>{t(item.label)}</strong>
                </button>
              ))}
            </div>
          )}
          {step === 2 && !hasVault && (
            <button type='button' className='onboarding-return' onClick={() => setStep(0)}>
              {t('Choose a vault')}
            </button>
          )}

          <footer className='onboarding-footer'>
            <button className='onboarding-skip' disabled={busy} onClick={onFinish}>
              {t('Skip tour')}
            </button>
            <div className='dialog-buttons'>
              {!hasVault && (
                <button disabled={busy} onClick={onSettings}>
                  {t('Settings')}
                </button>
              )}
              {step > 0 && (
                <button disabled={busy} onClick={() => setStep(step - 1)}>
                  {t('Back')}
                </button>
              )}
              <button
                className='primary'
                disabled={busy}
                onClick={() => (step === STEPS.length - 1 ? onFinish() : setStep(step + 1))}
              >
                {t(step === STEPS.length - 1 ? 'Get started' : 'Next')}
              </button>
            </div>
          </footer>
        </div>
      </div>
    </ModalBackdrop>
  );
}
