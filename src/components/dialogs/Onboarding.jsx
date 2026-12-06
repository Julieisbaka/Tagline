import { useEffect, useRef, useState } from 'react';
import logo from '../../../build/icon.svg';
import { useI18n } from '../../lib/i18n/i18n.js';
import Icon from '../Icon.jsx';
import ModalBackdrop from './ModalBackdrop.jsx';

const STEPS = [
  {
    title: 'Welcome to Tagline',
    eyebrow: 'Your local-first debate workspace',
    description:
      'Bring notes, evidence, speeches, flows, and canvases together in one private workspace.',
    icon: 'vault',
  },
  {
    title: 'Build around the round',
    eyebrow: 'Everything has a place',
    description:
      'Keep sources in notes, map arguments in flows, and connect ideas visually on canvases.',
    icon: 'flow',
  },
  {
    title: 'Make it work your way',
    eyebrow: 'Fast to search, easy to shape',
    description:
      'Use the command palette, customize sidebars and status items, and tune shortcuts and themes.',
    icon: 'settings',
  },
];

export default function Onboarding({ onFinish, onOpenVault, onCreateSample, showStartActions }) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);
  const titleRef = useRef(null);
  const current = STEPS[step];

  useEffect(() => {
    titleRef.current?.focus();
  }, [step]);

  const start = (action) => {
    onFinish();
    action();
  };

  return (
    <ModalBackdrop onMouseDown={onFinish}>
      <div
        className='modal dialog onboarding-dialog'
        role='dialog'
        aria-modal='true'
        aria-labelledby='onboarding-title'
        aria-describedby='onboarding-description'
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className='onboarding-header'>
          <div className='onboarding-brand'>
            <img src={logo} alt='' width={40} height={40} />
            <span>Tagline</span>
          </div>
          <p className='onboarding-progress' role='status' aria-live='polite'>
            {t('Step {step} of {count}', { step: step + 1, count: STEPS.length })}
          </p>
        </header>

        <div className='onboarding-layout'>
          <section className='onboarding-copy'>
            <p className='onboarding-eyebrow'>{t(current.eyebrow)}</p>
            <h2 id='onboarding-title' ref={titleRef} tabIndex='-1'>
              {t(current.title)}
            </h2>
            <p id='onboarding-description'>{t(current.description)}</p>

            {step === 0 && (
              <div className='onboarding-vault-note'>
                <Icon name='folder' size={18} />
                <span>
                  {t('A vault is a folder on your device. No account or cloud upload is required.')}
                </span>
              </div>
            )}

            {step === 1 && (
              <div className='onboarding-feature-grid' aria-label={t('Tagline document types')}>
                <div>
                  <Icon name='file' size={18} />
                  <span>{t('Notes')}</span>
                </div>
                <div>
                  <Icon name='flow' size={18} />
                  <span>{t('Flows')}</span>
                </div>
                <div>
                  <Icon name='canvas' size={18} />
                  <span>{t('Canvases')}</span>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className='onboarding-feature-list'>
                <div>
                  <Icon name='command' size={18} />
                  <span>{t('Find actions with the command palette')}</span>
                </div>
                <div>
                  <Icon name='sidebar' size={18} />
                  <span>{t('Right-click to customize toolbars and sidebars')}</span>
                </div>
              </div>
            )}
          </section>

          <aside className='onboarding-preview' aria-hidden='true'>
            <div className='onboarding-preview-top'>
              <span />
              <span />
              <span />
            </div>
            <div className='onboarding-preview-body'>
              <Icon name={current.icon} size={34} />
              <div className='onboarding-preview-lines'>
                <span />
                <span />
                <span />
              </div>
            </div>
          </aside>
        </div>

        {step === STEPS.length - 1 && showStartActions && (
          <div className='onboarding-start-actions'>
            <button onClick={() => start(onOpenVault)}>
              <Icon name='folder-plus' size={18} />
              {t('Open folder as vault')}
            </button>
            <button onClick={() => start(onCreateSample)}>
              <Icon name='file-plus' size={18} />
              {t('Create sample vault')}
            </button>
          </div>
        )}

        <footer className='onboarding-footer'>
          <div className='onboarding-dots' aria-label={t('Onboarding steps')}>
            {STEPS.map((item, index) => (
              <button
                key={item.title}
                type='button'
                className={index === step ? 'active' : ''}
                aria-label={t('Go to step {step}', { step: index + 1 })}
                aria-current={index === step ? 'step' : undefined}
                onClick={() => setStep(index)}
              />
            ))}
          </div>
          <div className='dialog-buttons'>
            <button className='onboarding-skip' onClick={onFinish}>
              {t('Skip tour')}
            </button>
            {step > 0 && <button onClick={() => setStep(step - 1)}>{t('Back')}</button>}
            <button
              className='primary'
              onClick={() => (step === STEPS.length - 1 ? onFinish() : setStep(step + 1))}
            >
              {t(step === STEPS.length - 1 ? 'Get started' : 'Next')}
            </button>
          </div>
        </footer>
      </div>
    </ModalBackdrop>
  );
}
