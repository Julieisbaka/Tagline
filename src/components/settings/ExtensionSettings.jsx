import { useEffect, useState } from 'react';
import { getRuntimeLimits } from '../../../electron/customization.mjs';
import { clearExtensionData } from '../../lib/extensions/extensionSettings.js';
import { useConfirm } from '../dialogs/ConfirmProvider.jsx';
import { useI18n } from '../../lib/i18n/i18n.js';
import ExtensionBrowser from './ExtensionBrowser.jsx';
import SettingControl from './SettingControl.jsx';
import SettingsGroup from './SettingsGroup.jsx';

const PERMISSION_LABELS = {
  editor: 'Read and edit the active JSON document and visual editor',
  'vault:read': 'Read notes in the open vault',
  'vault:write': 'Create and change notes in the open vault',
  settings: "Read and change only this extension's declared settings",
  'editor:active-note': 'Watch active-note paths without reading note content',
  events: 'Subscribe to application events and exchange custom extension events',
  ui: 'Display panels, status items and shortcuts; add context menus and file actions; open notes and request external links',
  network: 'Make host-mediated HTTPS requests to reviewed hosts',
  secrets: 'Store and read OS-encrypted secrets such as API keys',
  api: 'Share versioned JSON APIs with other approved extensions',
  files: 'Read or save files selected in a system dialog',
};

function ExtensionSettingsForm({ item, extensions }) {
  const { t } = useI18n();
  const { settingsRevision, getSetting } = extensions;
  const [values, setValues] = useState({});
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const importSettings = async (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    try {
      if (file.size > getRuntimeLimits().extensionStorageCharacters + 1000) {
        throw new Error(t('Extension settings file is too large.'));
      }
      const data = JSON.parse(await file.text());
      if (
        !data ||
        data.version !== 1 ||
        data.extensionId !== item.id ||
        !data.values ||
        typeof data.values !== 'object' ||
        Array.isArray(data.values)
      ) {
        throw new Error(t('Invalid extension settings file.'));
      }
      extensions.setSettings(item, data.values);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };
  const exportSettings = async () => {
    try {
      await window.api.exportExtensionSettings(
        item.id,
        Object.fromEntries(
          item.contributes.settings.map((setting) => [
            setting.id,
            extensions.getSetting(item, setting.id),
          ])
        )
      );
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };
  useEffect(() => {
    try {
      setValues(
        Object.fromEntries(
          item.contributes.settings.map((setting) => [setting.id, getSetting(item, setting.id)])
        )
      );
      setLoaded(true);
      setError('');
    } catch (err) {
      setError(err.message);
      setLoaded(false);
    }
  }, [item, settingsRevision, getSetting]);
  const apply = async (reset = false) => {
    try {
      if (reset) {
        for (const setting of item.contributes.settings.filter(({ type }) => type === 'secret')) {
          await window.api.extensionSecret(item.id, 'set', setting.id, null);
        }
        extensions.resetSettings(item);
      } else {
        const next = Object.fromEntries(
          item.contributes.settings
            .filter(({ type }) => type !== 'secret')
            .map((setting) => {
              const value = values[setting.id];
              if (setting.type === 'number' && String(value).trim() === '') {
                throw new Error(t('Number settings cannot be empty.'));
              }
              return [setting.id, setting.type === 'number' ? Number(value) : value];
            })
        );
        extensions.setSettings(item, next);
        for (const setting of item.contributes.settings.filter(({ type }) => type === 'secret')) {
          if (values[setting.id]) {
            await window.api.extensionSecret(item.id, 'set', setting.id, values[setting.id]);
          }
        }
      }
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <fieldset className='extension-settings-form'>
      <legend>{t('Extension settings')}</legend>
      {loaded &&
        item.contributes.settings.map((setting) => (
          <SettingControl
            key={setting.id}
            setting={setting}
            data-extension-setting={setting.id}
            extensionId={item.id}
            value={values[setting.id]}
            onChange={(value) => setValues({ ...values, [setting.id]: value })}
          />
        ))}
      {item.contributes.settings.some(({ type }) => type === 'secret') && (
        <small>
          {t('Secret values are encrypted separately and never included in settings export.')}
        </small>
      )}
      {error && (
        <p role='alert' className='error-text'>
          {error}
        </p>
      )}
      <div className='settings-actions'>
        <button disabled={!loaded} onClick={() => apply()}>
          {t('Save extension settings')}
        </button>
        <button onClick={() => apply(true)}>{t('Reset extension settings')}</button>
        <button disabled={!loaded} onClick={exportSettings}>
          {t('Export extension settings')}
        </button>
      </div>
      <label>
        {t('Import extension settings')}
        <input
          className='theme-file-input'
          type='file'
          accept='.json,application/json'
          aria-label={t('Import extension settings')}
          onChange={importSettings}
        />
      </label>
    </fieldset>
  );
}

export default function ExtensionSettings({ extensions, core = false }) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dragging, setDragging] = useState(false);
  const items = extensions.extensions.filter((item) => !!item.core === core);
  const authors = (item) => (item.authors?.length ? item.authors.join(', ') : item.author);
  const act = async (task) => {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const install = (task) =>
    act(async () => {
      setNotice('');
      const results = [];
      const failures = [];
      const sources = await task();
      extensions.extensions.forEach((item) => item.id && extensions.stop(item.id));
      try {
        for (const source of sources) {
          try {
            const result = await window.api.installExtensionFolder(source);
            if (result) {
              if (result.replaced) {
                clearExtensionData({ id: result.id });
              }
              results.push(result);
            }
          } catch (err) {
            failures.push(err.message);
          }
        }
      } finally {
        await extensions.reload();
      }
      setNotice(
        results
          .map((item) =>
            item.reviewRequired
              ? t('Installed {name}. Review its permissions below, then enable it.', {
                  name: item.name,
                })
              : t('Installed and enabled {name} v{version}.', {
                  name: item.name,
                  version: item.version,
                })
          )
          .join(' ')
      );
      if (failures.length) {
        throw new Error(failures.join(' '));
      }
    });
  const hasFiles = (event) => [...(event.dataTransfer?.types || [])].includes('Files');
  return (
    <div
      className={`extension-dropzone${dragging ? ' dragging' : ''}`}
      data-extension-dropzone
      onDragEnter={(event) => {
        if (!core && hasFiles(event)) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragOver={(event) => {
        if (!core && hasFiles(event)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setDragging(false);
        }
      }}
      onDrop={(event) => {
        if (core || !hasFiles(event)) {
          return;
        }
        event.preventDefault();
        setDragging(false);
        const files = [...event.dataTransfer.files];
        install(async () => files.map((file) => window.api.pathForFile(file)).filter(Boolean));
      }}
    >
      <SettingsGroup title={t(core ? 'Core Plugins' : 'Installed extensions')} collapsible={false}>
        <p>
          {t(
            'Extensions run in a sandbox without direct network, Node.js, or page access. The network permission can contact only the HTTPS hosts listed on the extension card. Enable only extensions you trust.'
          )}
        </p>
        {!core && (
          <p className='extension-drop-hint'>
            {t(
              'Drag an extension folder here to install it. The folder must contain manifest.json.'
            )}
          </p>
        )}
        {!core && (
          <div className='settings-actions'>
            <button
              disabled={busy}
              onClick={() =>
                install(async () => {
                  const result = await window.api.chooseExtensionFolder();
                  return result ? [result] : [];
                })
              }
            >
              {t('Install from folder…')}
            </button>
            <button onClick={() => act(() => window.api.openExtensionsFolder())}>
              {t('Open extensions folder')}
            </button>
            <button disabled={busy} onClick={() => act(extensions.reload)}>
              {t('Reload extensions')}
            </button>
          </div>
        )}
        {notice && <p role='status'>{notice}</p>}
        {error && (
          <p role='alert' className='error-text'>
            {error}
          </p>
        )}
        {!items.length && (
          <p className='settings-empty'>
            {t(
              core
                ? 'No core plugins available.'
                : 'No extensions installed. Drag a folder containing manifest.json onto this page.'
            )}
          </p>
        )}
        <ul className='extension-list'>
          {items.map((item) => (
            <li key={item.folder || item.id} className='extension-card' data-extension={item.id}>
              <div className='extension-head'>
                <div>
                  <strong>{item.name || item.folder}</strong>
                  {item.version && <span className='extension-version'>v{item.version}</span>}
                  {authors(item) && (
                    <span className='extension-author'>
                      {t('by {author}', { author: authors(item) })}
                    </span>
                  )}
                </div>
                {item.id && (
                  <label className='extension-toggle'>
                    <span>{t('Enabled')}</span>
                    <input
                      type='checkbox'
                      checked={!!item.enabled}
                      disabled={busy}
                      onChange={(e) =>
                        act(async () => {
                          if (e.target.checked && item.incompatible && !item.forceEnabled) {
                            const ok = await confirm(
                              t(
                                'This extension requires a different Tagline version ({required}, current {current}). It may not work correctly or could cause problems. Enable it anyway?',
                                {
                                  required:
                                    item.engineIncompatible?.required ||
                                    item.engines?.tagline ||
                                    '',
                                  current: item.engineIncompatible?.appVersion || '',
                                }
                              )
                            );
                            if (!ok) {
                              return;
                            }
                            await extensions.setEnabled(item.id, true, { forceIncompatible: true });
                            return;
                          }
                          await extensions.setEnabled(item.id, e.target.checked);
                        })
                      }
                    />
                  </label>
                )}
              </div>
              {item.description && <p>{item.description}</p>}
              {item.sourceUrl && (
                <div className='settings-actions'>
                  <button
                    disabled={busy}
                    onClick={() => act(() => window.api.websiteAction('external', item.sourceUrl))}
                  >
                    {t('View source')}
                  </button>
                </div>
              )}
              {item.reviewRequired && (
                <p role='alert'>
                  {t(
                    'Review changed permissions, network hosts, and settings before enabling this extension.'
                  )}
                </p>
              )}
              {item.permissions?.length > 0 && (
                <fieldset className='extension-permissions'>
                  <legend>{t('Permissions')}</legend>
                  {item.permissions.map((permission) => (
                    <label className='extension-permission' key={permission}>
                      <span>{t(PERMISSION_LABELS[permission] || permission)}</span>
                      <span className='extension-permission-control'>
                        {t('Allow')}
                        <input
                          type='checkbox'
                          aria-label={t('Allow {permission}', {
                            permission: t(PERMISSION_LABELS[permission] || permission),
                          })}
                          checked={item.allowedPermissions.includes(permission)}
                          disabled={busy || item.error}
                          onChange={(event) =>
                            act(() =>
                              extensions.setPermission(item.id, permission, event.target.checked)
                            )
                          }
                        />
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
              {item.networkHosts?.length > 0 && (
                <p>
                  {t('Requested HTTPS hosts: {hosts}', { hosts: item.networkHosts.join(', ') })}
                </p>
              )}
              {item.permissions?.includes('secrets') && (
                <div className='settings-actions'>
                  <button
                    disabled={busy}
                    onClick={() => act(() => window.api.clearExtensionSecrets(item.id))}
                  >
                    {t('Clear stored secrets')}
                  </button>
                </div>
              )}
              {item.contributes?.settings?.length > 0 && (
                <ExtensionSettingsForm item={item} extensions={extensions} />
              )}
              {item.incompatible && (
                <p role='alert' className='error-text'>
                  {item.incompatibleMessage ||
                    t('This extension is incompatible with this version of Tagline.')}
                  {!item.forceEnabled && (
                    <> {t('You can enable it anyway, but it may not work correctly.')}</>
                  )}
                </p>
              )}
              {item.error && !item.incompatible && (
                <p role='alert' className='error-text'>
                  {item.error}
                </p>
              )}
              {item.folder && !item.core && (
                <div className='settings-actions'>
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        if (
                          await confirm(
                            t('Uninstall "{name}" and delete its saved settings?', {
                              name: item.name || item.folder,
                            })
                          )
                        ) {
                          await extensions.uninstall(item.folder);
                        }
                      })
                    }
                  >
                    {t('Uninstall extension')}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </SettingsGroup>
      {!core && <ExtensionBrowser extensions={extensions} permissionLabels={PERMISSION_LABELS} />}
    </div>
  );
}
