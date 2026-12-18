const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { registerSelectedFiles } = require('../electron/extensions/selectedFiles.cjs');

test('extension file dialogs only access selected files and recheck permission', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-selected-files-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source.txt');
  const destination = path.join(root, 'output.txt');
  await fs.writeFile(source, 'original');
  const handlers = {};
  let allowed = true;
  let revokeOnOpen = false;
  let open = { canceled: false, filePaths: [source] };
  let save = { canceled: false, filePath: destination };
  const titles = [];
  registerSelectedFiles({
    handleExtension: (name, handler) => (handlers[name] = handler),
    authorize: async () => {
      if (!allowed) {
        throw new Error('Permission revoked.');
      }
      return { name: 'Example' };
    },
    getWindow: () => null,
    dialog: {
      showOpenDialog: async (_window, options) => {
        titles.push(options.title);
        if (revokeOnOpen) {
          allowed = false;
        }
        return open;
      },
      showSaveDialog: async (_window, options) => {
        titles.push(options.title);
        return save;
      },
    },
  });
  const options = { title: 'Choose text', extensions: ['txt'] };
  const selected = await handlers['extensions:chooseFile']('example', options);
  assert.equal(selected.name, 'source.txt');
  assert.equal(Buffer.from(selected.bytes).toString(), 'original');
  assert.equal(titles[0], 'Example: Choose text');
  assert.deepEqual(
    await handlers['extensions:saveFile']('example', { ...options, name: 'output.txt' }, 'saved'),
    { canceled: false, name: 'output.txt' }
  );
  assert.equal(await fs.readFile(source, 'utf8'), 'original');
  assert.equal(await fs.readFile(destination, 'utf8'), 'saved');
  open = { canceled: true };
  assert.deepEqual(await handlers['extensions:chooseFile']('example', options), { canceled: true });
  save = { canceled: false, filePath: path.join(root, 'output.html') };
  await assert.rejects(
    handlers['extensions:saveFile']('example', { ...options, name: 'output.txt' }, 'bad'),
    /unsupported extension/
  );
  await assert.rejects(
    handlers['extensions:saveFile']('example', { ...options, name: '../output.txt' }, 'bad'),
    /filename/
  );
  open = { canceled: false, filePaths: [source] };
  revokeOnOpen = true;
  await assert.rejects(handlers['extensions:chooseFile']('example', options), /Permission revoked/);
});
