const fs = require('node:fs/promises');
const path = require('node:path');
const { createMainFrameIpc } = require('./main/ipcGuard.cjs');

function registerDocuments({ ipcMain, dialog, getWindow, assertMainFrameSender }) {
  const ipc = createMainFrameIpc(ipcMain, assertMainFrameSender, 'Document access');
  ipc.handle('themes:save', async (_e, theme) => {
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
  ipc.handle('documents:readingSamples', async () => {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: 'Import timed reading documents',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Documents', extensions: ['txt', 'tagdoc'] }],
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
      let handle;
      try {
        handle = await fs.open(file, 'r');
        const size = (await handle.stat()).size;
        total += size;
        if (size > 5 * 1024 * 1024 || total > 20 * 1024 * 1024) {
          throw new Error('Reading imports are limited to 5 MB per document and 20 MB per batch.');
        }
        const extension = path.extname(file).toLowerCase();
        if (!['.txt', '.tagdoc'].includes(extension)) {
          throw new Error('Import DOCX or PDF into the vault before recording a reading sample.');
        }
        documents.push({
          name: path.basename(file),
          text: await fs.readFile(handle, 'utf8'),
          format: extension.slice(1),
          warnings: '',
        });
      } finally {
        await handle?.close();
      }
    }
    return { canceled: false, documents };
  });
}

module.exports = { registerDocuments };
