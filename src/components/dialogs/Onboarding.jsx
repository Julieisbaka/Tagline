import { useEffect, useRef, useState } from 'react';
import logo from '../../../build/icon.svg';
import { useI18n } from '../../lib/i18n/i18n.js';
import Icon from '../Icon.jsx';
import ModalBackdrop from './ModalBackdrop.jsx';

const STEPS = [
  {
    title: 'Choose where your work lives',
    eyebrow: 'Set up your vault',
    description:
      'A vault is a normal folder on your computer. Tagline keeps your notes and debate documents there, with no account required.',
    icon: 'vault',
    type: 'vault',
  },
  {
    title: 'Pick the tools you want to see',
    eyebrow: 'Choose a starting point',
    description:
      'Start with the workflows you use most. You can add or remove every tool later.',
    icon: 'checklist',
    type: 'workspace',
  },
  {
    title: 'You are ready to research',
    eyebrow: 'Your first workspace',
    description:
      'Create a note, collect evidence, build a flow, or open the command palette to find anything.',
    icon: 'command',
    type: 'ready',
  },
];

const WORKSPACES = [
  {
    id: 'evidence',
    title: 'Evidence first',
    detail: 'Notes, cards, citations, and search',
    icon: 'file',
  },
  {
    id: 'round',
    title: 'Prepare a round',
    detail: 'Speech docs and reusable flows',
    icon: 'flow',
  },
  {
    id: 'strategy',
    title: 'Map the debate',
    detail: 'Canvases, links, and argument structure',
    icon: 'canvas',
  },
];

export default function Onboarding({ onFinish, onOpenVault, onCreateSample, showStartActions }) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);
  const [workspace, setWorkspace] = useState('evidence');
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
        <aside className='onboarding-rail'>
          <div className='onboarding-brand'>
            <img src={logo} alt='' width={36} height={36} />
            <span>Tagline</span>
          </div>
          <div className='onboarding-step-list' aria-label={t('Setup progress')}>
            {STEPS.map((item, index) => (
              <button
                key={item.title}
                type='button'
                className={
                  index === step ? 'active' : index < step ? 'complete' : ''
                }
                onClick={() => setStep(index)}
                aria-current={index === step ? 'step' : undefined}
              >
                <span className='onboarding-step-number'>
                  {index < step ? <Icon name='checklist' size={14} /> : index + 1}
                </span>
                <span>{t(item.eyebrow)}</span>
              </button>
            ))}
          </div>
          <p className='onboarding-progress' role='status' aria-live='polite'>
            {t('Step {step} of {count}', { step: step + 1, count: STEPS.length })}
          </p>
        </aside>

        <main className='onboarding-main'>
          <div className='onboarding-copy'>
            <p className='onboarding-eyebrow'>{t(current.eyebrow)}</p>
            <h2 id='onboarding-title' ref={titleRef} tabIndex='-1'>
              {t(current.title)}
            </h2>
            <p id='onboarding-description'>{t(current.description)}</p>
          </div>

          {current.type === 'vault' && (
            <div className='onboarding-vault-options'>
              {showStartActions ? (
                <>
                  <button
                    className='onboarding-option onboarding-option-primary'
                    onClick={() => start(onOpenVault)}
                  >
                    <span className='onboarding-option-icon'>
                      <Icon name='folder-plus' size={22} />
                    </span>
                    <span>
                      <strong>{t('Open an existing folder')}</strong>
                      <small>{t('Use a folder you already organize with')}</small>
                    </span>
                    <Icon name='chevron-right' size={18} />
                  </button>
                  <button
                    className='onboarding-option'
                    onClick={() => start(onCreateSample)}
                  >
                    <span className='onboarding-option-icon'>
                      <Icon name='file-plus' size={22} />
                    </span>
                    <span>
                      <strong>{t('Explore with a sample vault')}</strong>
                      <small>{t('Create a ready-made example to try')}</small>
                    </span>
                    <Icon name='chevron-right' size={18} />
                  </button>
                </>
              ) : (
                <div className='onboarding-vault-current'>
                  <Icon name='vault' size={24} />
                  <div>
                    <strong>{t('Vault connected')}</strong>
                    <small>{t('Your files stay together in this folder.')}</small>
                  </div>
                </div>
              )}
            </div>
          )}

          {current.type === 'workspace' && (
            <div className='onboarding-workspace-grid' aria-label={t('Starting workspaces')}>
              {WORKSPACES.map((item) => (
                <button
                  key={item.id}
                  type='button'
                  className={`onboarding-workspace${workspace === item.id ? ' active' : ''}`}
                  aria-pressed={workspace === item.id}
                  onClick={() => setWorkspace(item.id)}
                >
                  <span className='onboarding-option-icon'>
                    <Icon name={item.icon} size={22} />
                  </span>
                  <strong>{t(item.title)}</strong>
                  <small>{t(item.detail)}</small>
                  <span className='onboarding-workspace-check' aria-hidden='true'>
                    {workspace === item.id && <Icon name='checklist' size={14} />}
                  </span>
                </button>
              ))}
            </div>
          )}

          {current.type === 'ready' && (
            <div className='onboarding-ready-grid'>
              <div>
                <Icon name='file-plus' size={22} />
                <strong>{t('Create a note')}</strong>
                <small>{t('Write evidence or a speech')}</small>
              </div>
              <div>
                <Icon name='flow' size={22} />
                <strong>{t('Build a flow')}</strong>
                <small>{t('Track each speech and response')}</small>
              </div>
              <div>
                <Icon name='command' size={22} />
                <strong>{t('Open command palette')}</strong>
                <small>{t('Find and run any action')}</small>
              </div>
            </div>
          )}

          <footer className='onboarding-footer'>
            <button className='onboarding-skip' onClick={onFinish}>
              {t('Skip tour')}
            </button>
            <div className='dialog-buttons'>
              {step > 0 && <button onClick={() => setStep(step - 1)}>{t('Back')}</button>}
              <button
                className='primary'
                onClick={() => (step === STEPS.length - 1 ? onFinish() : setStep(step + 1))}
              >
                {t(step === STEPS.length - 1 ? 'Get started' : 'Next')}
              </button>
            </div>
          </footer>
        </main>
      </div>
    </ModalBackdrop>
  );
}
