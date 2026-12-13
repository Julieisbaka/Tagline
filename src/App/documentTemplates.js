import { fillDocumentTemplate, applyDocumentTemplate } from '../lib/editor/documentTemplate.js';
import { serializeTagDocument } from '../lib/editor/tagDocument.js';
import { templateFolderName, templatePaths } from '../lib/markdown/template.js';
import { folderPaths } from '../lib/vault/folderPaths.js';
import { baseName, isMarkdown, isTagDocument, joinPath } from '../lib/vault/vault.js';
import { flushPendingEdits } from '../lib/vault/pendingEdits.js';

export function documentTemplateCommands({
  settings,
  ext,
  paths,
  v,
  activePath,
  mode,
  visualRef,
  createAndOpen,
  setModal,
  notify,
  t,
  templateContext,
}) {
  const root = v.vault?.root;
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
    ...ext.templates.map((template) => ({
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
  const load = async (template) => {
    if (!isMarkdown(template.file)) {
      return template.content;
    }
    const result = await ext.importDocument('markdown', template.content);
    if (result.warnings?.length) {
      notify(result.warnings.join('\n'));
    }
    return serializeTagDocument(result.document);
  };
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
                const source = await load(template);
                requireVault();
                const file = `${name.replace(/[\\/:*?"<>|]/g, '-').replace(/\.tagdoc$/i, '')}.tagdoc`;
                const target = joinPath(directory, file);
                const make = (path) =>
                  serializeTagDocument(fillDocumentTemplate(source, baseName(path), { path }));
                const created = await createAndOpen(target, make(target));
                if (created && created !== target) {
                  requireVault();
                  v.updateContent(created, make(created));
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
        requireDocument();
        if (mode !== 'visual' || !visualRef.current || visualRef.current.isDestroyed) {
          throw new Error(t('Switch to the visual editor to insert a template.'));
        }
        pick((template) =>
          report(async () => {
            const source = await load(template);
            const current = requireDocument();
            const document = fillDocumentTemplate(source, baseName(activePath), {
              path: activePath,
              content: current,
            });
            if (
              !visualRef.current
                ?.chain()
                .focus()
                .insertContent(document.content.content || [])
                .run()
            ) {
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
                const source = await load(template);
                const current = requireDocument();
                const document = fillDocumentTemplate(source, baseName(activePath), {
                  path: activePath,
                  content: current,
                });
                v.updateContent(activePath, applyDocumentTemplate(current, document, choice.id));
              }),
          })
        );
      }),
  };
}
