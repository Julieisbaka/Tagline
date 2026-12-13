import { useCallback } from 'react';
import { createFlow } from '../../electron/flow.mjs';
import { renameTarget, sanitizeName } from '../components/layout/Sidebar.jsx';
import { EMPTY_CANVAS } from '../lib/canvas/canvas.js';
import { defaultEditorMode } from '../lib/editor/editorModes.js';
import { citationLabel } from '../lib/editor/debateNodes.js';
import { createTagDocument, serializeTagDocument } from '../lib/editor/tagDocument.js';
import { makeJump } from '../lib/search/jump.js';
import { slugify } from '../lib/markdown/markdown.js';
import { useAppExtensions } from '../lib/extensions/useAppExtensions.js';
import { flushPendingEdits } from '../lib/vault/pendingEdits.js';
import {
  baseName,
  dirName,
  isFlow,
  isMarkdown,
  isTagDocument,
  joinPath,
  outline,
  resolveLink,
} from '../lib/vault/vault.js';

export function useAppOperations({
  settings,
  v,
  tabs,
  favorites,
  activePath,
  activeContent,
  mode,
  sourceFallback,
  editorRef,
  visualRef,
  visualEditor,
  paths,
  setModes,
  setModal,
  setWebsite,
  setJump,
  notify,
  confirm,
  t,
}) {
  const setMode = (m) => {
    if (activePath && isMarkdown(activePath) && m !== 'read') {
      notify(t('Legacy Markdown is read-only. Use a JSON document for editing.'));
      return;
    }
    if (activePath && (m === mode || flushPendingEdits())) {
      setModes((s) => ({ ...s, [activePath]: m }));
    }
  };

  const open = useCallback(
    (path, newTab = false, line = null) => {
      if (line != null && path === activePath && !flushPendingEdits()) {
        return;
      }
      setWebsite(null);
      tabs.openPath(path, newTab);
      if (line != null) {
        // Flow cells are focused in the visual grid; legacy Markdown is
        // read-only plain text, so its heading jumps land in read mode where
        // the preview can scroll to the target line.
        setModes((s) => ({
          ...s,
          [path]: isMarkdown(path)
            ? 'read'
            : isFlow(path) || isTagDocument(path)
              ? 'visual'
              : 'edit',
        }));
        setJump(makeJump(path, line));
      }
    },
    [tabs, setWebsite, setModes, setJump, activePath]
  );

  const openLink = useCallback(
    async (target, heading, newTab) => {
      let path = resolveLink(target, paths);
      if (!path) {
        path = await v.createFile(
          `${target.replace(/\.(md|tagdoc)$/i, '')}.tagdoc`,
          serializeTagDocument(createTagDocument())
        );
        if (!path) {
          return;
        }
        notify(t('Created “{name}”', { name: baseName(path) }));
      }
      tabs.openPath(path, newTab);
      if (heading) {
        const h = isTagDocument(path)
          ? null
          : outline(v.contents[path] || '', { includeNested: true }).find(
              (x) => slugify(x.text, v.contents[path]) === slugify(heading, v.contents[path])
            );
        setJump({ path, heading, line: h?.line ?? null, n: Date.now() });
      }
    },
    [paths, v, tabs, notify, t, setJump]
  );

  const prompt = (title, initial, onSubmit) =>
    setModal({ type: 'prompt', title, initial, onSubmit });

  const doRename = async (from, to, onError) => {
    // Prevent duplicate submissions while a rename is in flight
    // Caller is responsible for checking/submitting state
    const result = await v.rename(from, to);
    if (!result) {
      onError?.('Rename failed — no target path returned');
      return;
    }
    tabs.renamePath(from, result);
    favorites.rename(from, result);
    if (onError) {
      onError(null, result);
    }
    return result;
  };

  const insertAtCursor = async (
    text,
    message = 'Open a note in an editing mode to insert text.'
  ) => {
    if (!activePath || mode === 'read') {
      throw new Error(t(message));
    }
    if (isTagDocument(activePath) && mode === 'visual') {
      const editor = visualRef.current;
      if (!editor || editor.isDestroyed || sourceFallback) {
        throw new Error(t('The editor is not ready.'));
      }
      if (!editor.chain().focus().insertContent(text).run()) {
        throw new Error(t('Could not insert text at the current position.'));
      }
      return;
    }
    if (!isMarkdown(activePath)) {
      throw new Error(t(message));
    }
    if (mode === 'visual' && !sourceFallback && visualRef.current) {
      visualRef.current.chain().focus().insertContent(text, { contentType: 'markdown' }).run();
    } else if (editorRef.current) {
      const view = editorRef.current;
      view.dispatch(view.state.replaceSelection(text));
      view.focus();
    } else {
      throw new Error(t('The editor is not ready.'));
    }
  };
  const insertCitation = (text, values) => {
    if (activePath && isTagDocument(activePath) && mode === 'visual') {
      const editor = visualRef.current;
      if (!editor || editor.isDestroyed) {
        throw new Error(t('The editor is not ready.'));
      }
      const inserted = editor
        .chain()
        .focus()
        .insertContent({
          type: 'citation',
          attrs: values,
          content: [{ type: 'text', text: citationLabel(values) }],
        })
        .run();
      if (!inserted) {
        throw new Error(t('Could not insert content at the current position.'));
      }
      return;
    }
    throw new Error(t('Open a JSON document in visual mode to insert a citation.'));
  };

  const ext = useAppExtensions({
    v,
    paths,
    activePath,
    activeContent,
    mode,
    sourceFallback,
    editorRef,
    visualRef,
    insertAtCursor,
    doRename,
    tabs,
    notify,
    visualEditor,
  });

  const createAndOpen = async (path, content) => {
    if (isMarkdown(path)) {
      try {
        const { document, warnings = [] } = await ext.importDocument('markdown', content);
        path = path.replace(/\.md$/i, '.tagdoc');
        content = serializeTagDocument(document);
        if (warnings.length) {
          notify(warnings.join('\n'));
        }
      } catch (error) {
        notify(t('Could not create JSON document: {error}', { error: error.message }));
        return null;
      }
    }
    const p = await v.createFile(path, content);
    if (p) {
      tabs.openPath(p, false);
      setModes((s) => ({ ...s, [p]: defaultEditorMode(settings, p) }));
    }
    return p;
  };

  const actions = {
    open,
    reload: v.reload,
    reveal: v.reveal,
    copyNotePath: async (path) => {
      try {
        await navigator.clipboard.writeText(path);
        notify(t('Copied note path'));
      } catch (error) {
        notify(t('Could not copy note path: {error}', { error: error.message }));
      }
    },
    copyNoteLink: async (path) => {
      const encoded = path.split('/').map(encodeURIComponent).join('/');
      try {
        await navigator.clipboard.writeText(`tagline://note/${encoded}`);
        notify(t('Copied Tagline link'));
      } catch (error) {
        notify(t('Could not copy Tagline link: {error}', { error: error.message }));
      }
    },
    switchVault: () => setModal({ type: 'vaults' }),
    settings: () => setModal({ type: 'settings' }),
    newNote: (dir = activePath ? dirName(activePath) : '') =>
      createAndOpen(joinPath(dir, 'Untitled.tagdoc'), serializeTagDocument(createTagDocument())),
    newFlow: (dir = activePath ? dirName(activePath) : '') =>
      createAndOpen(
        joinPath(dir, 'Untitled Flow.flow'),
        createFlow(settings.separateNegativeBlock)
      ),
    newFolder: (dir = activePath ? dirName(activePath) : '') =>
      prompt(t('New folder name'), t('New folder'), (name) =>
        v.createFolder(joinPath(dir, sanitizeName(name)))
      ),
    newCanvas: (dir = activePath ? dirName(activePath) : '') =>
      createAndOpen(joinPath(dir, 'Untitled.canvas'), EMPTY_CANVAS).then(
        (path) => path && setModes((current) => ({ ...current, [path]: 'visual' }))
      ),
    rename: (node) =>
      prompt(
        t('Rename “{name}”', { name: node.name }),
        node.name.replace(/\.(md|tagdoc|flow|canvas)$/i, ''),
        (name) => doRename(node.path, renameTarget(node, name))
      ),
    move: doRename,
    remove: async (node) => {
      if (!(await confirm(t('Move “{name}” to the trash?', { name: node.name })))) {
        return;
      }
      if (await v.remove(node.path)) {
        tabs.removePath(node.path);
        favorites.remove(node.path);
        notify(t('Moved “{name}” to trash', { name: node.name }));
      }
    },
  };

  return {
    setMode,
    open,
    openLink,
    prompt,
    doRename,
    insertCitation,
    ext,
    createAndOpen,
    actions,
  };
}
