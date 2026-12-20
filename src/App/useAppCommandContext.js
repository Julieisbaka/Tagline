import { useEffect, useMemo, useRef } from 'react';
import { buildCommands, commandScore } from '../lib/commands/commands.js';
import { defaultEditorMode } from '../lib/editor/editorModes.js';
import { tagDocumentNodeText, tagDocumentText } from '../lib/editor/tagDocument.js';
import { selectedCard } from '../lib/editor/debateNodes.js';
import {
  binding,
  displayBinding,
  KEYBINDINGS,
  matchesBinding,
} from '../lib/commands/keybindings.js';
import { slugify } from '../lib/markdown/markdown.js';
import appUris from '../lib/shared/appUris.json';
import { baseName, isCanvas, isFlow, isTagDocument, outline } from '../lib/vault/vault.js';
import { documentTemplateCommands } from './documentTemplates.js';

export function useAppCommandContext({
  t,
  settings,
  ext,
  activePath,
  activeContent,
  mode,
  setModal,
  setWebsite,
  setMode,
  v,
  tabs,
  actions,
  createAndOpen,
  favorites,
  paths,
  visualRef,
  editorRef,
  notify,
  open,
  setJump,
  setShowLeft,
  setShowRight,
  modal,
  setHighlightOnly,
}) {
  const templateContext = useRef(null);
  templateContext.current = { root: v.vault?.root, activePath, mode };
  const templates = documentTemplateCommands({
    settings,
    ext,
    paths,
    v,
    activePath,
    mode,
    visualRef,
    editorRef,
    setJump,
    createAndOpen,
    setModal,
    notify,
    t,
    templateContext,
  });
  const ctx = {
    createCitation: () => setModal({ type: 'citation' }),
    evidenceCheckup: () => setModal({ type: 'evidence' }),
    quoteVerification: () => setModal({ type: 'quote-verification' }),
    hasNote: !!activePath && activeContent !== undefined,
    isTagDocument: !!activePath && isTagDocument(activePath),
    canExport: !!activePath && isTagDocument(activePath) && activeContent !== undefined,
    canCanvas: !!activePath && isCanvas(activePath) && mode !== 'edit',
    canFlow: !!activePath && isFlow(activePath) && mode !== 'edit',
    workspaceAction: (action) =>
      window.dispatchEvent(new CustomEvent('workspace-action', { detail: action })),
    readMode: () => setMode('read'),
    openHistory: async () => {
      try {
        if (activePath && (await v.flush())) {
          setModal({ type: 'history', path: activePath });
        }
      } catch (error) {
        notify(error.message);
      }
    },
    summarizeCurrent: () => ctx.summarize(activePath, activeContent),
    previousTab: () => {
      const i = tabs.tabs.findIndex((tab) => tab.id === tabs.activeId);
      const previous = tabs.tabs[(i - 1 + tabs.tabs.length) % tabs.tabs.length];
      if (previous) {
        tabs.setActiveId(previous.id);
      }
    },
    nextTab: () => {
      const i = tabs.tabs.findIndex((tab) => tab.id === tabs.activeId);
      const next = tabs.tabs[(i + 1) % tabs.tabs.length];
      if (next) {
        tabs.setActiveId(next.id);
      }
    },
    openSwitcher: () => setModal({ type: 'switcher' }),
    openSearch: () => setModal({ type: 'search' }),
    newNote: () => actions.newNote(),
    newFlow: () => actions.newFlow(),
    newCanvas: () => actions.newCanvas(),
    newFolder: () => actions.newFolder(),
    ...templates,
    openGraph: tabs.openGraph,
    openSettings: actions.settings,
    openBrowser: () => {
      if (settings.embedWebsites) {
        setWebsite('https://www.google.com/');
      } else {
        window.api.websiteAction('external', 'https://www.google.com/').catch((error) => {
          notify(error.message);
        });
      }
    },
    openWorkspaceSettings: () => setModal({ type: 'settings', section: 'workspace' }),
    openExtensionsSettings: () => setModal({ type: 'settings', section: 'extensions' }),
    toggleLeft: () => setShowLeft((s) => !s),
    toggleRight: () => setShowRight((s) => !s),
    switchVault: v.chooseVault,
    createSample: v.createSample,
    reload: v.reload,
    toggleMode: () =>
      setMode(
        activePath && (isCanvas(activePath) || isFlow(activePath))
          ? mode === 'edit'
            ? 'visual'
            : 'edit'
          : mode !== 'read'
            ? 'read'
            : defaultEditorMode(settings, activePath)
      ),
    sourceMode: () => setMode('edit'),
    visualMode: () => setMode('visual'),
    exportNote: () =>
      activePath && isTagDocument(activePath)
        ? ext.run({ extensionId: 'importer', command: 'export-html' })
        : notify(t('Open a JSON document to export it.')),
    testHypothesis: () => {
      if (!activePath || !isTagDocument(activePath)) {
        return notify(t('Open a JSON document to test a hypothesis.'));
      }
      const editor = mode === 'visual' ? visualRef.current : null;
      const selection = editor && !editor.isDestroyed ? editor.state.selection : null;
      const card = selection && selectedCard(selection);
      const selectedText =
        selection && selection.from !== selection.to
          ? tagDocumentNodeText(editor.state.doc, selection.from, selection.to)
          : '';
      const text = tagDocumentText(activeContent || '');
      const sources = {
        selection: selectedText,
        card: card ? tagDocumentNodeText(card) : '',
        note: text,
      };
      return setModal({ type: 'hypothesis', sources });
    },
    summarize: (path, content) => {
      if (!path || !isTagDocument(path)) {
        return notify(t('Open a JSON document to summarize it.'));
      }
      return setModal({
        type: 'summary',
        title: baseName(path),
        content: tagDocumentText(content || ''),
      });
    },
    importDocument: () => ext.run({ extensionId: 'importer', command: 'import-document' }),
    openCaselist: () => setModal({ type: 'opencaselist' }),
    openTabroom: () => setModal({ type: 'tabroom' }),
    toggleHighlightOnly: () => {
      setMode('read');
      setHighlightOnly((h) => !h);
    },
    renameCurrent: () =>
      activePath &&
      actions.rename({ type: 'file', path: activePath, name: activePath.split('/').pop() }),
    deleteCurrent: () =>
      activePath &&
      actions.remove({ type: 'file', path: activePath, name: activePath.split('/').pop() }),
    revealCurrent: () => activePath && v.reveal(activePath),
    closeTab: () => tabs.activeId && tabs.close(tabs.activeId),
    pinnedTab: !!activePath && favorites.pinnedTabs.includes(activePath),
    togglePinTab: () => {
      if (!activePath) {
        return;
      }
      if (!favorites.pinsAvailable) {
        return notify(t('Pinned items are unavailable, so pin changes will not be saved'));
      }
      const name = baseName(activePath);
      const wasPinned = favorites.pinnedTabs.includes(activePath);
      favorites.toggleTabPin(activePath);
      notify(
        t(wasPinned ? 'Unpinned {name}' : 'Pinned {name}', {
          name,
        })
      );
    },
    closeUnpinnedTabs: () => {
      if (!favorites.pinsAvailable) {
        return notify(t('Pinned items are unavailable, so unpinned tabs cannot be identified'));
      }
      const pinned = new Set(favorites.pinnedTabs);
      const closable = tabs.tabs
        .filter((tab) => tab.kind === 'file' && !pinned.has(tab.path))
        .map((tab) => tab.id);
      if (!closable.length) {
        return notify(t('No unpinned tabs to close'));
      }
      tabs.closeMany(closable);
      return undefined;
    },
  };
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const vaultRef = useRef(v.vault);
  vaultRef.current = v.vault;
  const extRef = useRef(ext);
  extRef.current = ext;
  useEffect(
    () =>
      window.api.onMenuCommand((command) => {
        const vaultless = [
          'switchVault',
          'openSettings',
          'createCitation',
          'openExtensionsSettings',
        ];
        if (vaultRef.current || vaultless.includes(command)) {
          ctxRef.current[command]?.();
        }
      }),
    []
  );
  useEffect(() => {
    window.api.setKeybindings(settings.keybindings).catch((error) => notify(error.message));
  }, [settings.keybindings, notify]);
  const uriRef = useRef({});
  uriRef.current = { paths, contents: v.contents, open, notify };
  useEffect(() => {
    if (!v.initialized) {
      return;
    }
    let draining = false;
    let disposed = false;
    const drain = async () => {
      if (draining || disposed) {
        return;
      }
      draining = true;
      try {
        let link;
        while (!disposed && (link = await window.api.nextUri())) {
          const { paths: known, contents, open: openNote, notify: say } = uriRef.current;
          if (link.action === 'settings') {
            ctxRef.current.openSettings(link.section);
            continue;
          }
          if (link.action === 'ui') {
            const command = appUris.uiPages[link.page];
            if (!command) {
              say(t('Unknown Tagline page: {page}', { page: link.page }));
              continue;
            }
            if (!vaultRef.current && !appUris.vaultlessPages.includes(link.page)) {
              say(t('Open a vault to use this page.'));
              continue;
            }
            ctxRef.current[command]?.();
            continue;
          }
          if (!known.includes(link.path) && /\.md$/i.test(link.path)) {
            const converted = link.path.replace(/\.md$/i, '.tagdoc');
            if (known.includes(converted)) {
              link = { ...link, path: converted };
            }
          }
          if (!known.includes(link.path)) {
            say(t('Link target not found in this vault: {path}', { path: link.path }));
            continue;
          }
          openNote(link.path);
          if (link.heading) {
            const h = outline(contents[link.path] || '', { includeNested: true }).find(
              (x) =>
                slugify(x.text, contents[link.path]) === slugify(link.heading, contents[link.path])
            );
            setJump({
              path: link.path,
              heading: link.heading,
              line: h?.line ?? null,
              n: Date.now(),
            });
          }
        }
      } catch (error) {
        notify(error.message);
      } finally {
        draining = false;
      }
    };
    const unsubscribe = window.api.onUriAvailable(drain);
    drain();
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [v.initialized, notify, t, setJump]);
  const mcpRef = useRef({});
  mcpRef.current = { reload: v.reload, open };
  useEffect(() => {
    const offChanged = window.api.onVaultChanged(() => mcpRef.current.reload());
    const offOpen = window.api.onMcpOpen(async (path) => {
      await mcpRef.current.reload();
      mcpRef.current.open(path);
    });
    return () => {
      offChanged();
      offOpen();
    };
  }, []);
  const keybindingContext = useMemo(
    () => ({ overrides: settings.keybindings, extra: ext.commands }),
    [settings.keybindings, ext.commands]
  );

  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.isComposing || modal) {
        return;
      }
      const c = ctxRef.current;
      const command = KEYBINDINGS.find(
        (item) => item.scope === 'app' && matchesBinding(e, binding(item.id, settings.keybindings))
      );
      if (
        command &&
        (!command.note || c.hasNote) &&
        (!command.tagDocument || c.isTagDocument) &&
        (command.id !== 'export-note' || c.canExport) &&
        (v.vault || ['settings', 'citation', 'vault-open'].includes(command.id))
      ) {
        e.preventDefault();
        c[command.action]?.();
        return;
      }
      if (command) {
        return;
      }
      // Built-in shortcuts win over extension defaults that happen to collide.
      const contributed =
        v.vault &&
        extRef.current.commands.find((item) =>
          matchesBinding(e, binding(item.id, settings.keybindings, extRef.current.commands))
        );
      if (contributed) {
        e.preventDefault();
        extRef.current.run(contributed);
      }
    };
    // App navigation takes precedence over editor-specific shortcuts (e.g. Tiptap's Ctrl+E).
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [v.vault, settings.keybindings, modal]);

  const commands = [
    ...buildCommands(ctx, settings.keybindings),
    ...ext.commands.map((item) => ({
      id: item.id,
      label: item.label,
      run: () => ext.run(item),
      hotkey: displayBinding(binding(item.id, settings.keybindings, ext.commands)),
    })),
  ];
  ctx.openCommands = () =>
    setModal({
      type: 'palette',
      placeholder: t('Type a command…'),
      items: commands,
      scorer: commandScore,
      onSelect: (cmd) => cmd.run(),
    });
  return { ctx, keybindingContext };
}
