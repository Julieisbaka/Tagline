import { useEffect, useRef, useState } from 'react';
import {
  applyLinkedGoogleDocument,
  createLinkedGoogleDocument,
  prepareLinkedGoogleDocument,
} from '../../lib/editor/googleDocsLinked.js';
import { useI18n } from '../../lib/i18n/i18n.js';
import ModalBackdrop from './ModalBackdrop.jsx';

function documentName(title) {
  const clean = (typeof title === 'string' ? title : '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .trim()
    .slice(0, 100)
    .replace(/[. ]+$/g, '');
  return `${!clean || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean) ? 'Google Doc' : clean}.tagdoc`;
}

export default function GoogleDocsLinkDialog({
  path,
  root,
  isCurrentVault,
  vault,
  onOpen,
  onSettings,
  onClose,
  notify,
}) {
  const { t } = useI18n();
  const [accounts, setAccounts] = useState([]);
  const [connectionId, setConnectionId] = useState('');
  const [selection, setSelection] = useState(null);
  const [result, setResult] = useState(null);
  const [choices, setChoices] = useState([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const picking = useRef(false);
  const active = useRef(true);

  const assertVault = () => {
    if (!isCurrentVault(root)) {
      throw new Error('The active vault changed. Start again in the intended vault.');
    }
  };
  const readLocal = async () => {
    assertVault();
    if (!(await vault.flush())) {
      throw new Error('Could not save local edits before refreshing the Google document.');
    }
    assertVault();
    const source = vault.getContent(path);
    if (typeof source !== 'string') {
      throw new Error('The local document is no longer available.');
    }
    return source;
  };
  const readRemote = (link) =>
    window.api.googleDocs.readDocument(link.connectionId, link.documentId);
  const run = async (action) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      if (active.current) {
        setError(failure.message);
      }
    } finally {
      if (active.current) {
        setBusy(false);
      }
    }
  };

  useEffect(() => {
    active.current = true;
    run(async () => {
      assertVault();
      if (path) {
        const prepared = await prepareLinkedGoogleDocument({ readLocal, readRemote });
        if (active.current) {
          setResult(prepared);
          setChoices(Array(prepared.prepared.merge.conflicts.length).fill(''));
        }
      } else {
        const status = await window.api.googleDocs.status();
        const direct = status.connections.filter((connection) => connection.type === 'oauth');
        if (active.current) {
          setAccounts(direct);
          if (direct.length === 1) {
            setConnectionId(direct[0].id);
          }
        }
      }
    });
    return () => {
      active.current = false;
      if (picking.current) {
        window.api.googleDocs.cancelConnect().catch((failure) => {
          console.warn('[google-docs] could not cancel Picker', failure.message);
        });
      }
    };
    // The dialog is remounted for each document and vault.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choose = () =>
    run(async () => {
      assertVault();
      picking.current = true;
      let picked;
      try {
        picked = await window.api.googleDocs.pickDocument(connectionId);
      } finally {
        picking.current = false;
      }
      assertVault();
      const converted = createLinkedGoogleDocument({
        remote: picked.document,
        connectionId: picked.connectionId,
        account: picked.account,
      });
      if (active.current) {
        setSelection({ ...converted, title: picked.document.title, account: picked.account });
      }
    });
  const create = () =>
    run(async () => {
      assertVault();
      const created = await vault.createFile(documentName(selection.title), selection.source, root);
      if (!created) {
        throw new Error('Could not create the linked document. Check the vault error and retry.');
      }
      assertVault();
      onOpen(created);
      notify(t('Linked Google Doc created. Local edits are not sent to Google.'));
      onClose();
    });
  const apply = () =>
    run(async () => {
      const applied = await applyLinkedGoogleDocument({
        result,
        choices,
        readLocal,
        readRemote,
        save: (source, expected) => {
          assertVault();
          return vault.replaceGuarded(path, expected, source, root);
        },
      });
      assertVault();
      notify(
        t(
          applied.localOnly
            ? 'Google changes applied. Local-only edits have not been sent to Google.'
            : 'Google changes applied to the local document.'
        )
      );
      onClose();
    });
  const warnings = selection?.warnings || result?.prepared.warnings || [];

  return (
    <ModalBackdrop onMouseDown={() => !busy && onClose()}>
      <div
        className='modal dialog google-docs-link-dialog'
        role='dialog'
        aria-modal='true'
        aria-label={t(path ? 'Refresh linked Google Doc' : 'Link a Google Doc')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h3>{t(path ? 'Refresh linked Google Doc' : 'Link a Google Doc')}</h3>
        <p>
          {t(
            'Edit the Google Doc in your browser, then refresh here. Local changes are not uploaded to Google.'
          )}
        </p>
        {!path && !selection && (
          <>
            <label className='setting-row'>
              <span>{t('Direct Google account')}</span>
              <select
                value={connectionId}
                onChange={(event) => setConnectionId(event.target.value)}
              >
                <option value=''>{t('Choose an account')}</option>
                {accounts.map((account) => (
                  <option value={account.id} key={account.id}>
                    {account.account.email}
                  </option>
                ))}
              </select>
            </label>
            {!busy && !accounts.length && (
              <p>
                {t(
                  'Connect a Google account in Settings first. Apps Script connections cannot select files.'
                )}{' '}
                <button type='button' onClick={onSettings}>
                  {t('Open settings')}
                </button>
              </p>
            )}
          </>
        )}
        {selection && (
          <p>
            {t('Create a local linked copy of “{title}” from {email}?', {
              title: selection.title || t('Untitled document'),
              email: selection.account.email,
            })}
          </p>
        )}
        {warnings.length > 0 && (
          <div role='status'>
            <p>{t('Some Google content or formatting will be changed or omitted:')}</p>
            <ul>
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </div>
        )}
        {result && (
          <>
            {!result.prepared.merge.conflicts.length && (
              <p>{t('No conflicting edits were found.')}</p>
            )}
            {result.prepared.merge.conflicts.map((conflict, index) => (
              <fieldset key={JSON.stringify(conflict.path)}>
                <legend>
                  {t('Conflict {number}: {path}', {
                    number: index + 1,
                    path: conflict.path.join('.'),
                  })}
                </legend>
                {['remote', 'local'].map((side) => (
                  <label key={side} className='google-docs-conflict-choice'>
                    <span>
                      <input
                        type='radio'
                        name={`google-docs-conflict-${index}`}
                        checked={choices[index] === side}
                        onChange={() =>
                          setChoices((current) =>
                            current.map((choice, i) => (i === index ? side : choice))
                          )
                        }
                      />
                      {t(side === 'remote' ? 'Use Google version' : 'Keep local version')}
                    </span>
                    <pre>
                      {conflict[side].exists
                        ? JSON.stringify(conflict[side].value, null, 2)
                        : t('(Removed)')}
                    </pre>
                  </label>
                ))}
              </fieldset>
            ))}
          </>
        )}
        {busy && <p role='status'>{t('Working…')}</p>}
        {error && (
          <p className='error-text' role='alert'>
            {error}
          </p>
        )}
        <div className='dialog-buttons'>
          {picking.current && busy && (
            <button
              type='button'
              onClick={() =>
                window.api.googleDocs.cancelConnect().catch((failure) => setError(failure.message))
              }
            >
              {t('Cancel Google selection')}
            </button>
          )}
          <button type='button' disabled={busy} onClick={onClose}>
            {t('Close')}
          </button>
          {!path && !selection && (
            <button
              type='button'
              className='primary'
              disabled={busy || !connectionId}
              onClick={choose}
            >
              {t('Choose Google Doc')}
            </button>
          )}
          {selection && (
            <button type='button' className='primary' disabled={busy} onClick={create}>
              {t('Create linked copy')}
            </button>
          )}
          {result && (
            <button
              type='button'
              className='primary'
              disabled={busy || choices.some((choice) => !choice)}
              onClick={apply}
            >
              {t('Apply Google changes')}
            </button>
          )}
        </div>
      </div>
    </ModalBackdrop>
  );
}
