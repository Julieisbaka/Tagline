const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_FILE_BYTES = 20 * 1024 * 1024;

function fileOptions(value, saving = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('File dialog options must be an object.');
  }
  const { title, extensions, name } = value;
  if (typeof title !== 'string' || !title.trim() || title.length > 100) {
    throw new Error('File dialog title must be between 1 and 100 characters.');
  }
  if (
    !Array.isArray(extensions) ||
    !extensions.length ||
    extensions.length > 10 ||
    extensions.some(
      (extension) => typeof extension !== 'string' || !/^[a-z0-9]{1,16}$/i.test(extension)
    )
  ) {
    throw new Error('File dialog requires 1–10 filename extensions.');
  }
  if (
    saving &&
    (typeof name !== 'string' || !name || name.length > 200 || /[\\/:*?"<>|\x00-\x1f]/.test(name))
  ) {
    throw new Error('Save filename must be a short filename without path separators.');
  }
  return { title, extensions: extensions.map((extension) => extension.toLowerCase()), name };
}

async function readSelectedFile(file) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
      throw new Error('Selected files must be regular files up to 20 MB.');
    }
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) {
        break;
      }
      offset += bytesRead;
    }
    if (offset !== stat.size) {
      throw new Error('The selected file changed while it was being read.');
    }
    return new Uint8Array(bytes.subarray(0, offset));
  } finally {
    await handle.close();
  }
}

function registerSelectedFiles({ handleExtension, authorize, dialog, getWindow }) {
  const pending = new Set();
  const withDialog = async (id, operation) => {
    const extension = await authorize(id);
    if (pending.has(id)) {
      throw new Error('An extension file dialog is already open.');
    }
    pending.add(id);
    try {
      return await operation(extension);
    } finally {
      pending.delete(id);
    }
  };
  handleExtension('extensions:chooseFile', (id, input) =>
    withDialog(id, async (extension) => {
      const options = fileOptions(input);
      const result = await dialog.showOpenDialog(getWindow(), {
        title: `${extension.name}: ${options.title}`,
        properties: ['openFile'],
        filters: [{ name: options.title, extensions: options.extensions }],
      });
      if (result.canceled) {
        return { canceled: true };
      }
      await authorize(id);
      const file = result.filePaths[0];
      if (!file || !options.extensions.includes(path.extname(file).slice(1).toLowerCase())) {
        throw new Error('The selected file has an unsupported extension.');
      }
      return { canceled: false, name: path.basename(file), bytes: await readSelectedFile(file) };
    })
  );
  handleExtension('extensions:saveFile', (id, input, content) =>
    withDialog(id, async (extension) => {
      const options = fileOptions(input, true);
      if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
        throw new Error('File contents must be text up to 20 MB.');
      }
      const result = await dialog.showSaveDialog(getWindow(), {
        title: `${extension.name}: ${options.title}`,
        defaultPath: options.name,
        filters: [{ name: options.title, extensions: options.extensions }],
      });
      if (result.canceled) {
        return { canceled: true };
      }
      await authorize(id);
      if (
        !result.filePath ||
        !options.extensions.includes(path.extname(result.filePath).slice(1).toLowerCase())
      ) {
        throw new Error('The selected destination has an unsupported extension.');
      }
      await fs.writeFile(result.filePath, content, 'utf8');
      return { canceled: false, name: path.basename(result.filePath) };
    })
  );
}

module.exports = { registerSelectedFiles };
