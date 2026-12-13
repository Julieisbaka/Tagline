const fs = require('node:fs/promises');
const path = require('node:path');
const IMPORT_FORMATS = ['docx', 'pdf'];
const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

async function readImportFile(file) {
  const format = path.extname(file).slice(1).toLowerCase();
  if (!IMPORT_FORMATS.includes(format)) {
    throw new Error('Unsupported import format. Choose a DOCX or PDF file.');
  }
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_IMPORT_BYTES) {
      throw new Error('Document imports require a regular file up to 20 MB.');
    }
    const bytes = Buffer.alloc(stat.size + 1);
    let bytesRead = 0;
    while (bytesRead < bytes.length) {
      const read = await handle.read(bytes, bytesRead, bytes.length - bytesRead, bytesRead);
      if (!read.bytesRead) {
        break;
      }
      bytesRead += read.bytesRead;
    }
    if (bytesRead !== stat.size) {
      throw new Error('The document changed while it was being read. Try again.');
    }
    return {
      name: path.basename(file, path.extname(file)),
      format,
      source: new Uint8Array(bytes.subarray(0, bytesRead)),
    };
  } finally {
    await handle.close();
  }
}

function registerDocuments({ ipcMain, dialog, getWindow }) {
  ipcMain.handle('documents:html', async (_e, { title, html }) => {
    if (typeof title !== 'string' || typeof html !== 'string') {
      throw new Error('Invalid HTML export.');
    }
    const result = await dialog.showSaveDialog(getWindow(), {
      title: 'Export HTML',
      defaultPath: title.replace(/[\\/:*?"<>|]/g, '-') + '.html',
      filters: [{ name: 'HTML', extensions: ['html'] }],
    });
    if (result.canceled) {
      return { canceled: true };
    }
    await fs.writeFile(result.filePath, html, 'utf8');
    return { canceled: false, path: result.filePath };
  });
  ipcMain.handle('themes:save', async (_e, theme) => {
    if (!theme || theme.version !== 1 || typeof theme.name !== 'string' || !theme.colors) {
      throw new Error('Invalid theme.');
    }
    const result = await dialog.showSaveDialog(getWindow(), {
      title: 'Export theme',
      defaultPath: 'tagline-theme.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled) {
      return { canceled: true };
    }
    await fs.writeFile(result.filePath, JSON.stringify(theme, null, 2) + '\n', 'utf8');
    return { canceled: false, path: result.filePath };
  });
  ipcMain.handle('documents:import', async () => {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: 'Import document',
      properties: ['openFile'],
      filters: [{ name: 'Documents', extensions: IMPORT_FORMATS }],
    });
    if (result.canceled) {
      return { canceled: true };
    }
    return { canceled: false, ...(await readImportFile(result.filePaths[0])) };
  });
  ipcMain.handle('documents:readingSamples', async () => {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: 'Import timed reading documents',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Documents', extensions: ['md', 'txt', 'tagdoc'] }],
    });
    if (result.canceled) {
      return { canceled: true };
    }
    if (result.filePaths.length > 100) {
      throw new Error('Use at most 100 timed reading samples.');
    }
    const documents = [];
    let total = 0;
    for (const file of result.filePaths) {
      const size = (await fs.stat(file)).size;
      total += size;
      if (size > 5 * 1024 * 1024 || total > 20 * 1024 * 1024) {
        throw new Error('Reading imports are limited to 5 MB per document and 20 MB per batch.');
      }
      const extension = path.extname(file).toLowerCase();
      if (!['.md', '.txt', '.tagdoc'].includes(extension)) {
        throw new Error('Import DOCX or PDF into the vault before recording a reading sample.');
      }
      documents.push({
        name: path.basename(file),
        text: await fs.readFile(file, 'utf8'),
        format: extension.slice(1),
        warnings: '',
      });
    }
    return { canceled: false, documents };
  });
}

module.exports = { IMPORT_FORMATS, readImportFile, registerDocuments };
