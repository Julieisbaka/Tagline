import { useCallback, useEffect, useRef, useState } from 'react';
import { ExtensionHost, extensionCommandId, usableDefaultKey } from './extensionHost.js';
import {
  clearExtensionData,
  getExtensionSetting,
  resetExtensionSettings,
  setExtensionSettings,
} from './extensionSettings.js';
import { registerExtensionThemes, validateTheme } from '../ui/themes.js';
import { registerExtensionFonts } from './extensionFonts.js';
import {
  registerExtensionLanguages,
  registerExtensionTranslations,
  translateExtension,
  useI18n,
} from '../i18n/i18n.js';
import { useConfirm } from '../../components/dialogs/confirmContext.js';
import { createExtensionQuickFixRegistry } from './extensionQuickFixes.js';
import { extensionTimerPresets } from '../speech/timerPresets.js';

const readSurfaceVisibility = (key) => {
  try {
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
};
const writeSurfaceVisibility = (key, visible) => {
  try {
    localStorage.setItem(key, String(visible));
  } catch {
    // Surface state remains usable for this session when storage is unavailable.
  }
};

/**
 * Manage extension hosts, contributions, and their application bridge lifecycle.
 * @param {object} options - The options object containing bridgeRef and notify callback.
 * @returns {object} - An object containing the current extensions, commands, and surfaces.
 */
export function useExtensions({ bridgeRef, notify }) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const [extensions, setExtensions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [commands, setCommands] = useState([]);
  const [surfaces, setSurfaces] = useState([]);
  const surfaceActivation = useRef(0);
  const [statusBarItems, setStatusBarItems] = useState([]);
  const [templates, setTemplates] = useState([]);
  const hosts = useRef(new Map());
  const stagedCommit = useRef(false);
  const quickFixes = useRef(null);
  if (!quickFixes.current) {
    quickFixes.current = createExtensionQuickFixRegistry();
  }
  const generation = useRef(0);
  const [settingsRevision, settingsChanged] = useState(0);
  useEffect(() => {
    /**
     * Trigger a render when extension settings are edited.
     * @returns {void}
     */
    const changed = () => settingsChanged((value) => value + 1);
    window.addEventListener('extension-settings-changed', changed);
    return () => window.removeEventListener('extension-settings-changed', changed);
  }, []);
  useEffect(() => {
    const activateQuickFix = (event) => {
      const target = event.target.closest?.('[data-extension-command][data-extension-id]');
      if (!target) {
        return;
      }
      const extensionId = target.dataset.extensionId;
      const command = target.dataset.extensionCommand;
      if (
        !quickFixes.current.matches(target.dataset.extensionQuickFixToken, extensionId, command)
      ) {
        return;
      }
      const host = hosts.current.get(extensionId);
      if (!host) {
        return;
      }
      event.preventDefault();
      try {
        host.require('editor');
        const note = bridgeRef.current.getActiveNote();
        host.run(command, {
          path: note?.path || null,
          selection: {
            from: Number(target.dataset.diagnosticFrom) || 0,
            to: Number(target.dataset.diagnosticTo) || 0,
          },
          uri: null,
        });
      } catch (error) {
        notify(error.message);
      }
    };
    document.addEventListener('click', activateQuickFix);
    return () => document.removeEventListener('click', activateQuickFix);
  }, [bridgeRef, notify]);

  const reload = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    try {
      const previousKeys = ['tagline-extension:imported', 'tagline-extension-settings:imported'];
      for (const key of previousKeys) {
        const value = localStorage.getItem(key);
        const nextKey = key.replace(':imported', ':importer');
        if (value !== null && localStorage.getItem(nextKey) === null) {
          localStorage.setItem(nextKey, value);
        }
      }
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (!key?.startsWith('tagline-extension-surface:imported:')) {
          continue;
        }
        const nextKey = key.replace(
          'tagline-extension-surface:imported:',
          'tagline-extension-surface:importer:'
        );
        if (localStorage.getItem(nextKey) === null) {
          localStorage.setItem(nextKey, localStorage.getItem(key));
        }
      }
    } catch (error) {
      notify(`Importer: Could not preserve previous extension settings: ${error.message}`);
    }
    quickFixes.current.clear();
    hosts.current.forEach((host) => host.dispose());
    hosts.current = new Map();
    setTemplates([]);
    registerExtensionTranslations([]);
    void registerExtensionFonts([]);
    setStatusBarItems([]);
    setSurfaces([]);
    const mutate = (operation) => {
      if (stagedCommit.current) {
        throw new Error('Vault changes are paused while staged changes are being applied.');
      }
      return operation();
    };
    const bridge = {
      notify: (message) => notify(message),
      getActiveNote: () => bridgeRef.current.getActiveNote(),
      setEditorDiagnostics: (extensionId, diagnostics) => {
        const trustedDiagnostics = quickFixes.current.update(extensionId, diagnostics);
        window.dispatchEvent(
          new CustomEvent('tagline-extension-diagnostics', {
            detail: { extensionId, diagnostics: trustedDiagnostics },
          })
        );
        return true;
      },
      insertText: (text) => mutate(() => bridgeRef.current.insertText(text)),
      setSelection: (selection) => bridgeRef.current.setSelection(selection),
      getTiptapSnapshot: () => bridgeRef.current.getTiptapSnapshot(),
      runTiptapCommand: (command, options) =>
        mutate(() => bridgeRef.current.runTiptapCommand(command, options)),
      updateSurface: (host, kind, id, html, show) => {
        const declaration = host.manifest.contributes[kind].find((item) => item.id === id);
        const storageKey = `tagline-extension-surface:${host.manifest.id}:${kind}:${id}`;
        const key = `${kind}:${id}`;
        const visible =
          show ||
          host.visibleSurfaces.has(key) ||
          (declaration.persistVisibility && readSurfaceVisibility(storageKey));
        if (visible) {
          host.visibleSurfaces.add(key);
        }
        const activation = show ? ++surfaceActivation.current : null;
        if (declaration.persistVisibility && show) {
          writeSurfaceVisibility(storageKey, true);
        }
        setSurfaces((previous) => {
          const existing = previous.find(
            (item) => item.host === host && item.kind === kind && item.id === id
          );
          const next = {
            host,
            kind,
            id,
            html,
            title: `${host.manifest.name}: ${declaration.title}`,
            placement: declaration.placement || 'right-panel',
            when: declaration.when,
            icon: declaration.icon || 'file',
            size: declaration.size || 'medium',
            dismissOnBackdrop: declaration.dismissOnBackdrop !== false,
            activation: activation ?? existing?.activation ?? 0,
            visible: !!visible,
          };
          return existing
            ? previous.map((item) => (item === existing ? next : item))
            : [...previous, next];
        });
      },
      closeSurface: (host, kind, id, reason = 'closed') => {
        const declaration = host.manifest.contributes[kind].find((item) => item.id === id);
        if (declaration?.persistVisibility) {
          writeSurfaceVisibility(
            `tagline-extension-surface:${host.manifest.id}:${kind}:${id}`,
            false
          );
        }
        setSurfaces((previous) =>
          previous.map((item) =>
            item.host === host && item.kind === kind && item.id === id
              ? { ...item, visible: false }
              : item
          )
        );
        if (host.visibleSurfaces.delete(`${kind}:${id}`)) {
          host.sendEvent('surface-closed', `${kind}:${id}`, { reason });
        }
      },
      updateStatusBar: (host, items) =>
        setStatusBarItems((previous) => [
          ...previous.filter((item) => item.host !== host),
          ...items.map((item) => ({ ...item, host })),
        ]),
      removeSurfaces: (host) => {
        setSurfaces((previous) => previous.filter((item) => item.host !== host));
        setStatusBarItems((previous) => previous.filter((item) => item.host !== host));
        setExtensions((previous) =>
          previous.map((item) =>
            item.id === host.manifest.id
              ? { ...item, error: 'Extension stopped. Reload to restore its contributions.' }
              : item
          )
        );
      },
      postSurfaceMessage: (host, kind, id, payload) => {
        const send = host.surfaceTransports.get(`${kind}:${id}`);
        if (!send) {
          throw new Error(
            'Contribution is not mounted. Wait for its ready message before sending.'
          );
        }
        send(payload);
      },
      list: () => bridgeRef.current.list(),
      read: (path) => bridgeRef.current.read(path),
      chooseVaultPath: (id, kind) => window.api.extensionChooseVaultPath(id, kind),
      write: (path, content) => mutate(() => bridgeRef.current.write(path, content)),
      create: (path, content) => mutate(() => bridgeRef.current.create(path, content)),
      openNote: (id, path) => {
        bridgeRef.current.openNote(path);
        window.dispatchEvent(new CustomEvent('tagline-extension-note-opened', { detail: { id } }));
        return true;
      },
      openExternal: async (name, url) => {
        const allowed = await confirm({
          title: t('Open external link'),
          message: t('{name} wants to open this link in your browser:\n{url}', { name, url }),
          confirmLabel: t('Open link'),
        });
        if (!allowed) {
          return false;
        }
        return window.api.websiteAction('external', url);
      },
      networkFetch: (id, url, options) => window.api.extensionNetworkFetch(id, url, options),
      networkAuthorize: (id, url, options) => window.api.extensionOAuthAuthorize(id, url, options),
      cancelAuthorization: (id) => window.api.extensionOAuthCancel(id),
      readExtensionFile: (id, path, encoding) => window.api.extensionReadFile(id, path, encoding),
      chooseFile: (id, options) => window.api.extensionChooseFile(id, options),
      saveFile: (id, options, content) => window.api.extensionSaveFile(id, options, content),
      networkFetchToFile: async (id, url, destination, options) => {
        mutate(() => {});
        const root = bridgeRef.current.root;
        const result = await window.api.extensionNetworkFetchToFile(id, url, destination, options);
        if (bridgeRef.current.root === root) {
          await bridgeRef.current.reloadVault();
        }
        return result;
      },
      getExtensionApi: (requester, id, version) => {
        const provider = hosts.current.get(id);
        if (!provider) {
          throw new Error(`Extension "${id}" is not running.`);
        }
        requester.require('api');
        return provider.getApiDescriptor(version);
      },
      callExtensionApi: (requester, id, version, method, payload) => {
        const provider = hosts.current.get(id);
        if (!provider) {
          throw new Error(`Extension "${id}" is not running.`);
        }
        return provider.invokeApi(requester, version, method, payload);
      },
      secret: (id, action, key, value) => window.api.extensionSecret(id, action, key, value),
      extensionStorage: (id, action, key, value) =>
        window.api.extensionStorage(id, action, key, value),
      append: (path, content) => mutate(() => bridgeRef.current.append(path, content)),
      delete: (path) => mutate(() => bridgeRef.current.delete(path)),
      rename: (from, to) => mutate(() => bridgeRef.current.rename(from, to)),
      flush: () => bridgeRef.current.flush(),
      stagedSnapshot: async (id) => {
        await bridgeRef.current.flush();
        return window.api.extensionStagedSnapshot(id);
      },
      applyStagedChanges: async (id, request) => {
        if (stagedCommit.current) {
          throw new Error('Another staged vault operation is already in progress.');
        }
        stagedCommit.current = true;
        const wasInert = document.body.inert;
        document.body.inert = true;
        try {
          await bridgeRef.current.flush();
          return await window.api.extensionApplyStagedChanges(id, request);
        } finally {
          document.body.inert = wasInert;
          stagedCommit.current = false;
        }
      },
      compareAndSwap: (path, expected, content) =>
        mutate(() => bridgeRef.current.compareAndSwap(path, expected, content)),
      watch: (listener) => bridgeRef.current.watch(listener),
      watchActiveNote: (listener) => bridgeRef.current.watchActiveNote(listener),
      translate: (extensionId, key, values) => translateExtension(extensionId, key, values),
    };
    let list;
    try {
      list = await window.api.listExtensions();
    } catch (error) {
      notify(error.message);
      if (current === generation.current) {
        setLoading(false);
      }
      return;
    }
    const themes = [];
    const extensionTranslations = [];
    const extensionLanguages = [];
    const extensionLocaleCatalogs = {};
    const extensionFonts = [];
    const extensionTemplates = [];
    const nextCommands = [];
    const loaded = await Promise.all(
      list.map(async (item) => {
        if (item.error || !item.enabled) {
          return item;
        }
        let extensionHost = null;
        let firstInstall = false;
        try {
          const {
            source,
            themes: files,
            themeGroups = [],
            translations = {},
            fonts = [],
            templates: contributedTemplates = [],
            limits,
            firstInstall: isFirstInstall,
            installToken,
          } = await window.api.loadExtension(item.id);
          firstInstall = isFirstInstall;
          if (current !== generation.current) {
            return item;
          }
          files.forEach((theme, index) =>
            themes.push({
              ...validateTheme(theme, limits),
              id: `ext:${item.id}:${index}`,
              extension: item.core ? '' : item.name,
            })
          );
          themeGroups.forEach((group) =>
            ['light', 'dark'].forEach((mode) =>
              themes.push({
                ...validateTheme(group[mode], limits),
                mode,
                id: `ext:${item.id}:${group.id}:${mode}`,
                name: group[mode]?.name || `${group.title} (${mode})`,
                extension: item.name,
                group: { id: `ext:${item.id}:${group.id}`, title: group.title },
              })
            )
          );
          // Register themes before starting extension hosts. Host startup can be
          // slower than the theme load (and may wait on an install handler), but
          // core themes must remain available independently of host readiness.
          registerExtensionThemes(themes);
          if (source) {
            const host = new ExtensionHost(
              item,
              source,
              bridge,
              limits,
              firstInstall,
              item.allowedPermissions
            );
            host.catalogs = translations;
            extensionHost = host;
            hosts.current.set(item.id, host);
            // A first install also runs the extension's install handler in the sandbox,
            // so give it more time than an ordinary start on slower machines.
            await host.start(firstInstall ? 30000 : undefined);
            // Record a successful first install even if a reload has since superseded this
            // host; otherwise the next load would run the install handler a second time.
            if (installToken) {
              try {
                await window.api.completeExtensionInstall(item.id, installToken);
              } catch (error) {
                host.dispose();
                throw error;
              }
            }
            if (current !== generation.current) {
              host.dispose();
              if (hosts.current.get(item.id) === host) {
                hosts.current.delete(item.id);
              }
              return item;
            }
            for (const command of item.contributes.commands) {
              nextCommands.push({
                id: extensionCommandId(item.id, command.id),
                label: `${item.name}: ${command.title}`,
                action: null,
                scope: 'app',
                key: usableDefaultKey(command.key, nextCommands),
                extensionId: item.id,
                command: command.id,
              });
            }
            if (
              host.manifest.permissions.includes('ui') &&
              (host.allowedPermissions || host.manifest.permissions).includes('ui')
            ) {
              setStatusBarItems((previous) => [
                ...previous.filter((status) => status.host !== host),
                ...[...host.statusBar].map(([id, status]) => ({ ...status, id, host })),
              ]);
            }
          }
          extensionTranslations.push({ id: item.id, translations });
          for (const language of item.contributes.languages || []) {
            extensionLanguages.push({
              id: language.id,
              name: language.name,
            });
            if (translations[language.id]) {
              extensionLocaleCatalogs[language.id] = {
                ...(extensionLocaleCatalogs[language.id] || {}),
                ...translations[language.id],
              };
            }
          }
          extensionFonts.push(...fonts.map((font) => ({ ...font, extensionId: item.id })));
          extensionTemplates.push(
            ...contributedTemplates.map((template) => ({
              id: `ext:${item.id}:${template.id}`,
              extensionId: item.id,
              extensionName: item.name,
              title: template.title,
              file: template.file,
              content: template.content,
            }))
          );
          return item;
        } catch (error) {
          extensionHost?.dispose();
          if (hosts.current.get(item.id) === extensionHost) {
            hosts.current.delete(item.id);
          }
          return { ...item, error: error.message, installFailed: firstInstall };
        }
      })
    );
    if (current !== generation.current) {
      return;
    }
    const broken = loaded.filter(
      (item) =>
        item?.id && item.enabled && item.error && !item.reviewRequired && !item.installFailed
    );
    let finalLoaded = loaded;
    if (broken.length) {
      await Promise.all(
        broken.map((item) =>
          window.api.setExtensionEnabled(item.id, false, item.reviewToken).catch(() => {})
        )
      );
      if (current !== generation.current) {
        return;
      }
      try {
        const refreshed = await window.api.listExtensions();
        const byId = new Map(refreshed.map((item) => [item.id || item.folder, item]));
        finalLoaded = loaded.map((item) => byId.get(item.id || item.folder) || item);
      } catch {
        finalLoaded = loaded.map((item) =>
          broken.some((brokenItem) => brokenItem.id === item.id)
            ? { ...item, enabled: false }
            : item
        );
      }
    }
    registerExtensionTranslations(extensionTranslations);
    registerExtensionLanguages(extensionLanguages, extensionLocaleCatalogs);
    await registerExtensionFonts(extensionFonts);
    if (current !== generation.current) {
      return;
    }
    registerExtensionThemes(themes);
    setTemplates(extensionTemplates);
    setExtensions(finalLoaded);
    setCommands(nextCommands);
    setLoading(false);
  }, [bridgeRef, confirm, notify, t]);

  useEffect(() => {
    reload();
    const active = hosts;
    const gen = generation;
    return () => {
      gen.current += 1;
      active.current.forEach((host) => host.dispose());
    };
  }, [reload]);
  useEffect(() => {
    window.addEventListener('customizationlimits', reload);
    return () => window.removeEventListener('customizationlimits', reload);
  }, [reload]);

  const run = useCallback(
    (item) => {
      try {
        const host = hosts.current.get(item.extensionId);
        if (!host) {
          throw new Error('Extension is not running. Reload it in Settings > Extensions.');
        }
        host.run(item.command);
      } catch (error) {
        notify(error.message);
      }
    },
    [notify]
  );

  const setEnabled = useCallback(
    async (id, enabled, options) => {
      const item = extensions.find((extension) => extension.id === id);
      await window.api.setExtensionEnabled(id, enabled, item?.reviewToken, options);
      await reload();
    },
    [reload, extensions]
  );
  const stop = useCallback((id) => {
    const host = hosts.current.get(id);
    if (!host) {
      return;
    }
    quickFixes.current.clear();
    host.dispose();
    hosts.current.delete(id);
    setCommands((previous) => previous.filter((item) => item.extensionId !== id));
  }, []);
  const setPermission = useCallback(
    async (id, permission, allowed) => {
      const item = extensions.find((extension) => extension.id === id);
      if (!item) {
        throw new Error('Extension not found.');
      }
      const permissions = new Set(item.allowedPermissions);
      if (allowed) {
        permissions.add(permission);
      } else {
        permissions.delete(permission);
      }
      hosts.current.get(id)?.dispose();
      hosts.current.delete(id);
      try {
        await window.api.setExtensionPermissions(id, [...permissions], item.reviewToken);
      } catch (error) {
        await reload();
        throw error;
      }
      await reload();
    },
    [reload, extensions]
  );
  const uninstall = useCallback(
    async (folder) => {
      const item = extensions.find((extension) => extension.folder === folder);
      if (!item) {
        throw new Error('Extension not found.');
      }
      hosts.current.get(item.id)?.dispose();
      hosts.current.delete(item.id);
      try {
        await window.api.uninstallExtension(folder);
      } catch (error) {
        await reload();
        throw error;
      }
      if (item.id) {
        clearExtensionData(item);
      }
      await reload();
    },
    [reload, extensions]
  );

  /**
   * Close one extension-contributed panel or webview.
   * @param {object} surface - The surface object representing the panel or webview to close.
   * @returns {*} - The result of the close operation.
   */
  const closeSurface = (surface) =>
    surface.host.bridge.closeSurface(surface.host, surface.kind, surface.id, 'dismissed');
  const ribbonItems = extensions
    .filter((item) => item.enabled && !item.error && item.allowedPermissions.includes('ui'))
    .flatMap((item) =>
      (item.contributes.ribbonItems || []).map((declaration) => ({
        id: extensionCommandId(item.id, declaration.id),
        title: `${item.name}: ${declaration.title}`,
        icon: declaration.icon,
        run: () => run({ extensionId: item.id, command: declaration.command }),
      }))
    );
  const contextMenuItems = (context, payload) => {
    const items = [];
    const handlers = [];
    for (const host of hosts.current.values()) {
      if (
        !host.manifest.permissions.includes('ui') ||
        !(host.allowedPermissions || host.manifest.permissions).includes('ui')
      ) {
        continue;
      }
      for (const declaration of host.manifest.contributes.contextMenus || []) {
        if (declaration.context === context && host.registered.has(declaration.command)) {
          items.push({
            label: `${host.manifest.name}: ${declaration.title}`,
            extensionId: host.manifest.id,
            command: declaration.command,
            priority: 0,
            run: () => {
              try {
                host.run(declaration.command, payload);
              } catch (error) {
                notify(error.message);
              }
            },
          });
        }
      }
      if (context === 'file-explorer' || context === 'tab') {
        const extension = payload?.path?.match(/\.[^.\/]+$/)?.[0]?.toLowerCase();
        for (const declaration of host.manifest.contributes.fileHandlers || []) {
          if (
            extension &&
            declaration.extensions.includes(extension) &&
            host.registered.has(declaration.command)
          ) {
            handlers.push({
              label: `Open with ${host.manifest.name}: ${declaration.title}`,
              extensionId: host.manifest.id,
              command: declaration.command,
              priority: declaration.priority,
              run: () => {
                try {
                  host.run(declaration.command, payload);
                } catch (error) {
                  notify(error.message);
                }
              },
            });
          }
        }
      }
    }
    return [
      ...items.sort((a, b) => a.label.localeCompare(b.label)),
      ...handlers.sort((a, b) => b.priority - a.priority || a.label.localeCompare(b.label)),
    ];
  };
  return {
    loading,
    extensions,
    timerPresets: extensionTimerPresets(extensions),
    commands,
    ribbonItems,
    statusBarItems: statusBarItems.filter(
      (item) => hosts.current.get(item.host.manifest.id) === item.host
    ),
    contextMenuItems,
    surfaces,
    closeSurface,
    run,
    reload,
    stop,
    setEnabled,
    setPermission,
    uninstall,
    settingsRevision,
    templates,
    getSetting: getExtensionSetting,
    setSettings: setExtensionSettings,
    resetSettings: resetExtensionSettings,
  };
}
