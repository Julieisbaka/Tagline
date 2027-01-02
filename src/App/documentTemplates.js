import {
  fillDocumentTemplate,
  applyDocumentTemplate,
  templateFolderName,
  templatePaths,
} from '../lib/editor/documentTemplate.js';
import { parseTagDocument } from '../lib/editor/tagDocument.js';
import { folderPaths } from '../lib/vault/folderPaths.js';
import { baseName, isTagDocument, joinPath } from '../lib/vault/vault.js';
import { flushPendingEdits } from '../lib/vault/pendingEdits.js';

const loadTemplateCursor = () => import('../lib/editor/documentTemplateCursor.js');

export function documentTemplateCommands({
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
}) {
  const root = v.vault?.root;
  const placeCursor = (path, result) => {
    if (result.cursor !== null) {
      setJump({ path, sourcePosition: result.cursor, n: Date.now() });
    }
  };
  const requireVault = () => {
    if (!root || templateContext.current.root !== root) {
      throw new Error(t('The active vault changed. Retry the template operation.'));
    }
  };
  const folder = templateFolderName(settings);
  const templates = [
    ...templatePaths(paths, folder).map((path) => ({
      id: path,
      file: path,
      title: baseName(path),
      label: baseName(path),
      content: v.contents[path],
    })),
    ...ext.templates
      .filter((template) => isTagDocument(template.file))
      .map((template) => ({
        ...template,
        label: `${template.extensionName}: ${template.title}`,
      })),
  ];
  const pick = (callback) => {
    if (!templates.length) {
      notify(t('Add document templates to the “{folder}” folder to use templates.', { folder }));
      return;
    }
    setModal({
      type: 'palette',
      placeholder: t('Choose a template…'),
      items: templates,
      onSelect: callback,
    });
  };
  const load = async (template) => template.content;
  const report = (operation) => {
    Promise.resolve()
      .then(operation)
      .catch((error) => notify(t('Could not use template: {error}', { error: error.message })));
  };
  const requireDocument = () => {
    requireVault();
    if (
      templateContext.current.activePath !== activePath ||
      templateContext.current.mode !== mode
    ) {
      throw new Error(t('The active editor changed. Retry the template operation.'));
    }
    if (!activePath || !isTagDocument(activePath) || mode === 'read') {
      throw new Error(t('Open a JSON document in an editing mode to use a template.'));
    }
    if (!flushPendingEdits()) {
      throw new Error(t('Save or correct pending edits before using a template.'));
    }
    const content = v.getContent(activePath);
    if (content === undefined) {
      throw new Error(t('The document is no longer available.'));
    }
    return content;
  };
  return {
    newFromTemplate: () =>
      pick((template) =>
        setModal({
          type: 'prompt',
          title: t('Name for the new note'),
          initial: template.title,
          onSubmit: (name) => {
            const create = (directory) =>
              report(async () => {
                const [source, { resolveDocumentTemplateCursor }] = await Promise.all([
                  load(template),
                  loadTemplateCursor(),
                ]);
                requireVault();
                const file = `${name.replace(/[\\/:*?"<>|]/g, '-').replace(/\.tagdoc$/i, '')}.tagdoc`;
                const target = joinPath(directory, file);
                const make = (path) =>
                  resolveDocumentTemplateCursor(
                    fillDocumentTemplate(source, baseName(path), { path, cursor: true })
                  );
                let result = make(target);
                const created = await createAndOpen(target, result.source);
                if (created && created !== target) {
                  requireVault();
                  result = make(created);
                  v.updateContent(created, result.source);
                }
                if (created) {
                  requireVault();
                  placeCursor(created, result);
                }
              });
            const folders = folderPaths(v.tree || []);
            if (!folders.length) {
              create('');
              return;
            }
            setModal({
              type: 'palette',
              placeholder: t('Choose a folder…'),
              items: [
                { id: '', label: t('Vault root'), path: '' },
                ...folders.map((path) => ({ id: path, label: path, path })),
              ],
              onSelect: (item) => create(item.path),
            });
          },
        })
      ),
    insertTemplate: () =>
      report(() => {
        const initialSource = requireDocument();
        if (mode === 'visual' && (!visualRef.current || visualRef.current.isDestroyed)) {
          throw new Error(t('The visual editor is not ready.'));
        }
        const sourceEditor = mode === 'edit' ? editorRef?.current : null;
        const sourcePosition = sourceEditor?.state.selection.main.from;
        if (mode === 'edit' && !sourceEditor) {
          throw new Error(t('The JSON source editor is not ready.'));
        }
        pick((template) =>
          report(async () => {
            const [source, { insertDocumentTemplateSource, insertDocumentTemplateVisual }] =
              await Promise.all([load(template), loadTemplateCursor()]);
            const current = requireDocument();
            const document = fillDocumentTemplate(source, baseName(activePath), {
              path: activePath,
              content: current,
              cursor: true,
            });
            if (mode === 'edit') {
              if (
                sourceEditor !== editorRef.current ||
                current !== initialSource ||
                sourceEditor.state.doc.toString() !== current
              ) {
                throw new Error(t('The active editor changed. Retry the template operation.'));
              }
              const result = insertDocumentTemplateSource(current, document, sourcePosition);
              sourceEditor.dispatch({
                changes: { from: 0, to: sourceEditor.state.doc.length, insert: result.source },
                ...(result.cursor !== null
                  ? { selection: { anchor: result.cursor }, scrollIntoView: true }
                  : {}),
              });
              sourceEditor.focus();
            } else if (!insertDocumentTemplateVisual(visualRef.current, document)) {
              throw new Error(t('Could not insert content at the current position.'));
            }
            if (Object.keys(document.metadata).length) {
              notify(t('Template properties were not inserted. Apply the template to merge them.'));
            }
          })
        );
      }),
    applyTemplate: () =>
      report(() => {
        requireDocument();
        pick((template) =>
          setModal({
            type: 'palette',
            placeholder: t('How should the template body be applied?'),
            items: [
              { id: 'keep', label: t('Merge properties only, keep note body') },
              { id: 'append', label: t('Merge properties and append template body') },
              { id: 'replace', label: t('Merge properties and replace note body') },
            ],
            onSelect: (choice) =>
              report(async () => {
                const [source, { resolveDocumentTemplateCursor }] = await Promise.all([
                  load(template),
                  loadTemplateCursor(),
                ]);
                const current = requireDocument();
                const document = fillDocumentTemplate(source, baseName(activePath), {
                  path: activePath,
                  content: current,
                  cursor: choice.id !== 'keep',
                });
                const original = parseTagDocument(current);
                const result = resolveDocumentTemplateCursor(
                  JSON.parse(applyDocumentTemplate(current, document, choice.id)),
                  (path) =>
                    path[0] === 'metadata'
                      ? !Object.hasOwn(original.metadata, path[1])
                      : path[0] === 'content' &&
                        path[1] === 'content' &&
                        (choice.id === 'replace' ||
                          (choice.id === 'append' &&
                            path[2] >= (original.content.content?.length || 0)))
                );
                v.updateContent(activePath, result.source);
                placeCursor(activePath, result);
              }),
          })
        );
      }),
  };
}
