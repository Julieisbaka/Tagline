import { useEffect, useRef } from 'react';
import { applicationEvents, requireSelection } from './extensionCapabilities.js';
import { useExtensions } from './extensions.js';
import { parseTagDocument, serializeTagDocument } from '../editor/tagDocument.js';
import { isCanvas, isFlow, isMarkdown, isTagDocument } from '../vault/vault.js';

/**
 * React hook that starts extension hosts and exposes their app contributions.
 * @param {object} options - The options object containing various parameters for the hook.
 * @returns {object} - An object exposing the app contributions and utility functions for extensions.
 */
export function useAppExtensions({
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
}) {
  const operations = useRef(Promise.resolve());
  const bridgeRef = useRef(null);
  const activeNoteListeners = useRef(new Set());
  const activeNotePath = activeContent === undefined ? null : activePath;
  const watchVault = v.watch;

  useEffect(() => {
    activeNoteListeners.current.forEach((listener) => listener({ path: activeNotePath }));
    applicationEvents.emit('note.changed', { path: activeNotePath });
  }, [activeNotePath, v.vault?.root]);
  useEffect(() => {
    applicationEvents.emit('vault.changed', { open: !!v.vault });
  }, [v.vault]);
  useEffect(
    () => watchVault((event) => applicationEvents.emit('vault.fileChanged', event)),
    [watchVault]
  );
  useEffect(() => {
    applicationEvents.emit('editor.updated', { path: activeNotePath, mode });
  }, [activeNotePath, activeContent, mode]);
  useEffect(() => {
    if (!visualEditor || visualEditor.isDestroyed || mode !== 'visual' || sourceFallback) {
      return;
    }
    /** Publish the visual editor's current selection as a path-only app event. @returns {void} */
    const selection = () =>
      applicationEvents.emit('editor.selectionChanged', {
        path: activeNotePath,
        mode: 'visual',
        selection: { from: visualEditor.state.selection.from, to: visualEditor.state.selection.to },
      });
    visualEditor.on('selectionUpdate', selection);
    applicationEvents.emit('editor.ready', { path: activeNotePath, mode: 'visual' });
    return () => visualEditor.off('selectionUpdate', selection);
  }, [visualEditor, mode, sourceFallback, activeNotePath]);

  /** Require the active visual JSON editor and return its instance. @returns {object} */
  const requireVisualEditor = () => {
    if (
      !activePath ||
      !isTagDocument(activePath) ||
      mode !== 'visual' ||
      sourceFallback ||
      !visualRef.current ||
      visualRef.current.isDestroyed
    ) {
      throw new Error('Open a JSON document in the visual editor first.');
    }
    return visualRef.current;
  };

  /** Serialize vault mutations and reject queued work if the active vault changes. @param {function} operation @returns {Promise<*>} */
  const enqueueVault = (operation) => {
    const root = v.vault?.root;
    const task = operations.current.then(() => {
      if (!root || bridgeRef.current.root !== root) {
        throw new Error('The active vault changed. Retry the operation.');
      }
      return operation();
    });
    operations.current = task.catch(() => {});
    return task;
  };
  /**
   * Require an existing supported document and return its loaded content.
   * @param {string} path - The path to the document to require.
   * @returns {string} - The content of the required document.
   */
  const requireNote = (path) => {
    if (!/\.(md|tagdoc|flow|canvas)$/i.test(path)) {
      throw new Error('Extensions can only access supported note documents.');
    }
    const content = v.getContent(path);
    if (content === undefined) {
      throw new Error(`Note not found: ${path}`);
    }
    return content;
  };

  bridgeRef.current = {
    root: v.vault?.root,
    reloadVault: v.reload,
    getActiveNote: () => {
      if (!activePath || activeContent === undefined) {
        return null;
      }
      let selection = '';
      let selectionRange = null;
      let editorKind = null;
      if (isTagDocument(activePath) && mode === 'visual' && !sourceFallback && visualRef.current) {
        const { from, to } = visualRef.current.state.selection;
        selection = visualRef.current.state.doc.textBetween(from, to, '\n');
        selectionRange = { from, to };
        editorKind = 'tiptap';
      } else if (isMarkdown(activePath) && mode !== 'read' && editorRef.current) {
        const { from, to } = editorRef.current.state.selection.main;
        selection = editorRef.current.state.sliceDoc(from, to);
        selectionRange = { from, to };
        editorKind = 'source';
      }
      return {
        path: activePath,
        content: activeContent ?? '',
        selection,
        selectionRange,
        editorKind,
        mode,
        kind: isTagDocument(activePath)
          ? 'tagdoc'
          : isCanvas(activePath)
            ? 'canvas'
            : isFlow(activePath)
              ? 'flow'
              : 'markdown',
      };
    },
    insertText: (text) => insertAtCursor(text),
    setSelection: (value) => {
      const { from, to } = requireSelection(value);
      if (!activePath || !isTagDocument(activePath) || mode !== 'visual') {
        throw new Error('Open a JSON document in visual mode first.');
      }
      const editor = requireVisualEditor();
      if (from < 1 || to > editor.state.doc.content.size) {
        throw new Error('Selection is outside the Tiptap document.');
      }
      if (!editor.chain().setTextSelection({ from, to }).focus().run()) {
        throw new Error('Could not set the editor selection.');
      }
      return true;
    },
    getTiptapSnapshot: () => {
      const editor = requireVisualEditor();
      const { from, to } = editor.state.selection;
      return {
        path: activePath,
        doc: editor.getJSON(),
        text: editor.getText(),
        selection: { from, to },
        size: editor.state.doc.content.size,
      };
    },
    runTiptapCommand: (command, options) => {
      const editor = requireVisualEditor();
      const chain = editor.chain().focus();
      const success =
        options === undefined ? chain[command]().run() : chain[command](options).run();
      if (!success) {
        throw new Error(`Tiptap command could not run: ${command}`);
      }
      return true;
    },
    list: () => paths,
    read: (path) => {
      const content = v.getContent(path);
      if (content === undefined) {
        throw new Error(`Note not found: ${path}`);
      }
      return content;
    },
    openNote: (path) => {
      requireNote(path);
      tabs.openPath(path, false);
    },
    create: (path, content) =>
      enqueueVault(async () => {
        if (!/\.(tagdoc|flow|canvas)$/i.test(path)) {
          throw new Error('Extensions can only create .tagdoc, .flow and .canvas files.');
        }
        if (isTagDocument(path)) {
          parseTagDocument(content);
        }
        const created = await v.createFile(path, content);
        if (!created) {
          throw new Error(`Could not create ${path}.`);
        }
        return created;
      }),
    write: (path, content) =>
      enqueueVault(async () => {
        if (!/\.(tagdoc|flow|canvas)$/i.test(path)) {
          throw new Error('Extensions can only write .tagdoc, .flow and .canvas files.');
        }
        if (isTagDocument(path)) {
          parseTagDocument(content);
        }
        if (v.getContent(path) !== undefined) {
          v.updateContent(path, content);
          if (!(await v.flush())) {
            throw new Error(`Could not save ${path}.`);
          }
          return path;
        }
        const created = await v.createFile(path, content);
        if (!created) {
          throw new Error(`Could not create ${path}.`);
        }
        return created;
      }),
    append: (path, text) =>
      enqueueVault(async () => {
        if (!isTagDocument(path)) {
          throw new Error('Append is supported only for .tagdoc files.');
        }
        if (text.length > 5_000_000) {
          throw new Error('Content must be text up to 5000000 characters.');
        }
        const document = parseTagDocument(requireNote(path));
        if (text) {
          document.content.content ||= [];
          document.content.content.push({
            type: 'paragraph',
            content: [{ type: 'text', text }],
          });
        }
        const content = serializeTagDocument(document);
        v.updateContent(path, content);
        if (!(await v.flush())) {
          throw new Error(`Could not save ${path}.`);
        }
        return path;
      }),
    compareAndSwap: (path, expected, content) =>
      enqueueVault(async () => {
        if (!/\.(tagdoc|flow|canvas)$/i.test(path)) {
          throw new Error('Extensions can only write .tagdoc, .flow and .canvas files.');
        }
        if (isTagDocument(path)) {
          parseTagDocument(content);
        }
        if (requireNote(path) !== expected) {
          return false;
        }
        v.updateContent(path, content);
        if (!(await v.flush())) {
          throw new Error(`Could not save ${path}.`);
        }
        return true;
      }),
    delete: (path) =>
      enqueueVault(async () => {
        requireNote(path);
        if (!(await v.remove(path))) {
          throw new Error(`Could not delete ${path}.`);
        }
        tabs.removePath(path);
        return true;
      }),
    rename: (from, to) =>
      enqueueVault(async () => {
        requireNote(from);
        if (!/\.(tagdoc|flow|canvas)$/i.test(to)) {
          throw new Error('Extensions can only rename to .tagdoc, .flow and .canvas paths.');
        }
        if (isTagDocument(to)) {
          parseTagDocument(requireNote(from));
        }
        const result = await doRename(from, to);
        if (!result) {
          throw new Error(`Could not rename ${from}.`);
        }
        return result;
      }),
    flush: () =>
      enqueueVault(async () => {
        if (!(await v.flush())) {
          throw new Error('Could not save pending vault edits.');
        }
        return true;
      }),
    watch: v.watch,
    watchActiveNote: (listener) => {
      activeNoteListeners.current.add(listener);
      return () => activeNoteListeners.current.delete(listener);
    },
  };
  return useExtensions({ bridgeRef, notify });
}
