import { importDocx } from './docx.js';
import { exportHtml } from './html.js';
import { importPdf } from './pdf.js';
import { importMarkdown } from './documentImport.js';
import { importMarkdownVault } from './vaultImport.js';

const DIALOG = 'transfer-dialog';
let pendingImport = null;
let exportTitle = '';
let vaultRevision = 0;

await tagline.events.on('vault.changed', () => {
  vaultRevision++;
});

const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character]
  );

const html = (mode) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
body{font:14px system-ui;margin:0;padding:16px}
h2{font-size:18px;margin:0 0 8px}
p{line-height:1.5}
button,input,textarea{font:inherit}
button{padding:7px 10px;margin:4px 6px 4px 0}
input,textarea{box-sizing:border-box;width:100%;padding:8px;margin:4px 0 10px}
textarea{min-height:180px;font:12px ui-monospace,monospace}
[role=alert],[role=status]{white-space:pre-wrap;margin:8px 0}
</style></head><body>
<h2>${mode === 'import' ? 'Import document' : 'Export HTML'}</h2>
<p>${
  mode === 'import'
    ? 'Select documents, review the preview and warnings, then add them to the open vault. Source files are not modified.'
    : 'Export the active JSON document, including the latest editor contents, to a standalone HTML file.'
}</p>
${
  mode === 'import'
    ? '<button id="choose">Choose DOCX, PDF or Markdown</button><button id="choose-vault">Choose Markdown from vault</button><label for="name">Note name</label><input id="name" disabled><label for="preview">Import preview</label><textarea id="preview" readonly disabled></textarea><div id="warnings" role="status"></div><button id="save" disabled>Add to vault</button>'
    : `<p id="title">${escapeHtml(exportTitle)}</p><button id="export">Save HTML file</button>`
}
<div id="status" role="alert"></div>
<script>
const post = (action, data = {}) => taglineWebview.postMessage({ action, ...data });
const status = document.getElementById('status');
taglineWebview.onMessage(message => {
  if (message.type === 'error') {
    status.textContent = message.message;
    const save = document.getElementById('save');
    if (save) save.disabled = !message.retryable;
  }
  if (message.type === 'preview') {
    document.getElementById('name').value = message.name;
    document.getElementById('name').disabled = !!message.multiple;
    document.getElementById('preview').value = message.content;
    document.getElementById('preview').disabled = false;
    document.getElementById('warnings').textContent = message.warnings.join('\\n');
    document.getElementById('save').disabled = !!message.empty;
    status.textContent = '';
  }
  if (message.type === 'saved') {
    status.textContent = message.message;
    const save = document.getElementById('save');
    if (save) save.disabled = true;
  }
});
${
  mode === 'import'
    ? "document.getElementById('choose').onclick = () => post('choose');\ndocument.getElementById('choose-vault').onclick = () => post('choose-vault');\ndocument.getElementById('save').onclick = () => { document.getElementById('save').disabled = true; post('save', {name: document.getElementById('name').value, content: document.getElementById('preview').value}); };"
    : "document.getElementById('export').onclick = () => post('export');"
}
</script></body></html>`;

async function show(mode) {
  if (mode === 'import') {
    pendingImport = null;
  } else {
    exportTitle = '';
    const note = await tagline.editor.getActiveNote();
    if (!note || note.kind !== 'tagdoc') {
      throw new Error('Open a JSON document to export HTML.');
    }
    exportTitle = note.path
      .split('/')
      .pop()
      .replace(/\.tagdoc$/i, '');
  }
  await tagline.dialogs.setHtml(DIALOG, html(mode));
  await tagline.dialogs.show(DIALOG);
}

await tagline.dialogs.onMessage(DIALOG, async (message) => {
  try {
    if (message?.action === 'choose') {
      const selected = await tagline.files.choose({
        title: 'Choose a DOCX, PDF or Markdown document',
        extensions: ['docx', 'pdf', 'md'],
      });
      if (selected.canceled) {
        return;
      }
      pendingImport = null;
      const extension = selected.name.split('.').pop().toLowerCase();
      const imported =
        extension === 'docx'
          ? importDocx(selected.bytes)
          : extension === 'pdf'
            ? await importPdf(selected.bytes)
            : extension === 'md'
              ? importMarkdown(new TextDecoder('utf-8', { fatal: true }).decode(selected.bytes))
              : null;
      if (!imported) {
        throw new Error('Choose a DOCX, PDF or Markdown document.');
      }
      pendingImport = {
        name: selected.name.replace(/\.[^.]+$/, ''),
        content: `${JSON.stringify(imported.document, null, 2)}\n`,
        warnings: imported.warnings,
      };
      await tagline.dialogs.postMessage(DIALOG, {
        type: 'preview',
        ...pendingImport,
      });
    } else if (message?.action === 'choose-vault') {
      pendingImport = null;
      const revision = vaultRevision;
      const { documents, warnings } = importMarkdownVault(await tagline.vault.stagedSnapshot());
      if (revision !== vaultRevision) {
        throw new Error('The active vault changed. Choose documents again.');
      }
      const summarize = (items) => {
        const shown = items.slice(0, 20).map((item) => item.slice(0, 200));
        if (items.length > shown.length) {
          shown.push(`...and ${items.length - shown.length} more.`);
        }
        return shown;
      };
      const content = summarize(documents.map(({ path }) => path)).join('\n');
      pendingImport = { documents, content, revision };
      await tagline.dialogs.postMessage(DIALOG, {
        type: 'preview',
        multiple: true,
        empty: !documents.length,
        name: `${documents.length} documents`,
        content,
        warnings:
          documents.length || warnings.length
            ? summarize(warnings)
            : ['No Markdown documents found.'],
      });
    } else if (message?.action === 'save') {
      if (!pendingImport || message.content !== pendingImport.content) {
        throw new Error('The preview is no longer current. Select the source file again.');
      }
      if (pendingImport.documents) {
        const { documents, revision } = pendingImport;
        pendingImport = null;
        const added = [];
        const failures = [];
        let interrupted = '';
        for (const [index, document] of documents.entries()) {
          if (revision !== vaultRevision) {
            interrupted = ` The active vault changed; ${documents.length - index} remaining document(s) were not imported.`;
            break;
          }
          try {
            added.push(await tagline.vault.create(document.path, document.content));
          } catch (error) {
            failures.push(`${document.path}: ${error.message}`);
          }
        }
        await tagline.dialogs.postMessage(DIALOG, {
          type: 'saved',
          message: `Added ${added.length} document(s).${interrupted}${
            failures.length
              ? ` Failed (${failures.length}):\n${failures
                  .slice(0, 20)
                  .map((failure) => failure.slice(0, 200))
                  .join('\n')}${failures.length > 20 ? '\nAdditional failures omitted.' : ''}`
              : ''
          }`,
        });
        return;
      }
      const filename = String(message.name || pendingImport.name)
        .trim()
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
        .replace(/\.tagdoc$/i, '')
        .slice(0, 100);
      if (!filename) {
        throw new Error('Enter a note name.');
      }
      await tagline.vault.create(`${filename}.tagdoc`, pendingImport.content);
      pendingImport = null;
      await tagline.dialogs.postMessage(DIALOG, {
        type: 'saved',
        message: `Added ${filename}.tagdoc to the vault.`,
      });
    } else if (message?.action === 'export') {
      await tagline.vault.flush();
      const note = await tagline.editor.getActiveNote();
      if (!note || note.kind !== 'tagdoc') {
        throw new Error('The active JSON document changed. Open it again and retry.');
      }
      const filename = note.path
        .split('/')
        .pop()
        .replace(/\.tagdoc$/i, '');
      const result = await tagline.files.save(
        { title: 'Export HTML', name: `${filename}.html`, extensions: ['html'] },
        exportHtml(filename, note.content)
      );
      if (!result.canceled) {
        await tagline.dialogs.postMessage(DIALOG, {
          type: 'saved',
          message: `Exported ${result.name}.`,
        });
      }
    }
  } catch (error) {
    await tagline.dialogs.postMessage(DIALOG, {
      type: 'error',
      message: String(error?.message || error).slice(0, 1000),
      retryable: !!pendingImport && (!pendingImport.documents || !!pendingImport.documents.length),
    });
  }
});

await tagline.commands.register('import-document', () => show('import'));
await tagline.commands.register('export-html', () => show('export'));
await tagline.commands.register('import-markdown-vault', () => show('import'));
