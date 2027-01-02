import { useEffect, useState } from 'react';
import { useI18n } from '../../lib/i18n/i18n.js';
import { useConfirm } from './ConfirmProvider.jsx';

import ModalBackdrop from './ModalBackdrop.jsx';

export default function VaultManagerDialog({ onOpen, onChoose, onSample, onClose, notify }) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const [vaults, setVaults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    try {
      setVaults(await window.api.listRecentVaults());
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    refresh();
  }, []);

  const run = async (action) => {
    setBusy(true);
    setError('');
    try {
      if (await action()) {
        onClose();
      } else {
        await refresh();
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const cleanupBackups = async (vault) => {
    const confirmed = await confirm({
      title: t('Clean up migration backups'),
      message: t(
        'Permanently delete old migration backup folders for “{name}”? This cannot be undone.',
        { name: vault.name }
      ),
      confirmLabel: t('Delete backups'),
      tone: 'danger',
    });
    if (!confirmed) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const removed = await window.api.cleanupVaultMigrationBackups(vault.root);
      const count = Array.isArray(removed) ? removed.length : 0;
      if (count > 0) {
        notify?.(
          count === 1
            ? t('Removed {count} migration backup item.', { count })
            : t('Removed {count} migration backup items.', { count })
        );
      } else {
        notify?.(t('No migration backups were found.'));
      }
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const removeFromList = async (vault) => {
    setBusy(true);
    setError('');
    try {
      await window.api.forgetRecentVault(vault.root);
      await refresh();
      notify?.(t('Removed “{name}” from saved vaults.', { name: vault.name }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalBackdrop onMouseDown={() => !busy && onClose()}>
      <div
        className='modal dialog vault-manager-dialog'
        role='dialog'
        aria-modal='true'
        aria-labelledby='vault-manager-title'
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h3 id='vault-manager-title'>{t('Manage vaults')}</h3>
        <p>
          {t(
            'Open a saved vault without browsing for its folder. Remove a vault from this list without deleting its files.'
          )}
        </p>
        {loading ? (
          <p role='status'>{t('Loading saved vaults…')}</p>
        ) : vaults.length ? (
          <ul className='vault-manager-list'>
            {vaults.map((vault) => (
              <li key={vault.root}>
                <div className='vault-manager-details'>
                  <strong>{vault.name}</strong>
                  <span>{vault.root}</span>
                  {!vault.exists && <span className='error-text'>{t('Folder not found')}</span>}
                </div>
                <div className='vault-manager-actions'>
                  <button
                    className='primary'
                    disabled={busy || !vault.exists}
                    onClick={() => run(() => onOpen(vault.root))}
                  >
                    {t('Open')}
                  </button>
                  <button
                    disabled={busy || !vault.exists}
                    onClick={() =>
                      window.api.revealRecentVault(vault.root).catch((e) => setError(e.message))
                    }
                  >
                    {t('Show in file explorer')}
                  </button>
                  <button disabled={busy} onClick={() => cleanupBackups(vault)}>
                    {t('Clean up migration backups')}
                  </button>
                  <button disabled={busy} onClick={() => removeFromList(vault)}>
                    {t('Remove from list')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t('No saved vaults yet.')}</p>
        )}
        {error && (
          <p className='error-text' role='alert'>
            {error}
          </p>
        )}
        <div className='dialog-buttons vault-manager-footer'>
          {onSample && (
            <button disabled={busy} onClick={() => run(onSample)}>
              {t('Create sample vault')}
            </button>
          )}
          <button
            className={!loading && !vaults.length ? 'primary' : undefined}
            disabled={busy}
            onClick={() => run(onChoose)}
          >
            {t('Add existing or create vault…')}
          </button>
          <button disabled={busy} onClick={onClose}>
            {t('Close')}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
