import { importDocx } from './docx.js';
import { exportHtml } from './html.js';
import { importPdf } from './pdf.js';
import { migrateMarkdown } from './documentMigration.js';
import { convertMarkdownVault, REPORT } from './vaultMigration.js';

const DIALOG = 'transfer-dialog';
let pendingImport = null;
let exportTitle = '';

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
    ? 'Select a DOCX, PDF or Markdown file, review the converted JSON and warnings, then add it to the open vault. The source file is not modified.'
    : 'Export the active JSON document, including the latest editor contents, to a standalone HTML file.'
}</p>
${
  mode === 'import'
    ? '<button id="choose">Choose DOCX, PDF or Markdown</button><label for="name">Note name</label><input id="name" disabled><label for="preview">Tagline document JSON preview</label><textarea id="preview" readonly disabled></textarea><div id="warnings" role="status"></div><button id="save" disabled>Add to vault</button>'
    : `<p id="title">${escapeHtml(exportTitle)}</p><button id="export">Save HTML file</button>`
}
<div id="status" role="alert"></div>
<script>
const post = (action, data = {}) => taglineWebview.postMessage({ action, ...data });
const status = document.getElementById('status');
taglineWebview.onMessage(message => {
  if (message.type === 'error') status.textContent = message.message;
  if (message.type === 'preview') {
    document.getElementById('name').value = message.name;
    document.getElementById('name').disabled = false;
    document.getElementById('preview').value = message.content;
    document.getElementById('preview').disabled = false;
    document.getElementById('warnings').textContent = message.warnings.join('\\n');
    document.getElementById('save').disabled = false;
    status.textContent = '';
  }
  if (message.type === 'saved') status.textContent = message.message;
});
${
  mode === 'import'
    ? "document.getElementById('choose').onclick = () => post('choose');\ndocument.getElementById('save').onclick = () => post('save', {name: document.getElementById('name').value, content: document.getElementById('preview').value});"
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
              ? migrateMarkdown(new TextDecoder('utf-8', { fatal: true }).decode(selected.bytes))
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
    } else if (message?.action === 'save') {
      if (!pendingImport || message.content !== pendingImport.content) {
        throw new Error('The preview is no longer current. Select the source file again.');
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
    });
  }
});

await tagline.commands.register('import-document', () => show('import'));
await tagline.commands.register('export-html', () => show('export'));
await tagline.commands.register('import-markdown-vault', async () => {
  const snapshot = await tagline.vault.stagedSnapshot();
  const result = await convertMarkdownVault(snapshot);
  const committed = await tagline.vault.applyStagedChanges({
    token: snapshot.token,
    title: 'Import Markdown vault documents',
    description: `${result.summary}\nReport: ${REPORT}`,
    changes: result.changes,
  });
  if (committed.canceled) {
    await tagline.notify('Import canceled. No documents were changed.');
  }
});
