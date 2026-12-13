if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-imported-',
    rootEnv: 'TAGLINE_IMPORTED_ROOT',
  });
  return;
}

const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { docx, pdf } = require('./helpers/import-fixtures.cjs');
const { waitFor, rendererWait } = require('./helpers/wait.cjs');

(async () => {
  const root = process.env.TAGLINE_IMPORTED_ROOT;
  const vault = path.join(root, 'vault');
  const profile = path.join(root, 'profile');
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.mkdir(profile);
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.writeFile(path.join(profile, 'config.json'), JSON.stringify({ lastVault: vault }));
  const word = docx(
    '<w:p><w:r><w:rPr><w:b/><w:highlight w:val="yellow"/></w:rPr><w:t>DOCX evidence</w:t></w:r></w:p>'
  );
  const portable = pdf('PDF evidence');
  const files = [
    path.join(root, 'Word.docx'),
    path.join(root, 'Portable.pdf'),
    path.join(root, 'Broken.pdf'),
  ];
  await Promise.all(files.map((file, i) => fs.writeFile(file, [word, portable, 'not a PDF'][i])));
  let chosen = files[0];
  let cancel = false;
  dialog.showOpenDialog = async () => ({ canceled: cancel, filePaths: [chosen] });
  dialog.showSaveDialog = async () => ({
    canceled: false,
    filePath: path.join(root, 'export.html'),
  });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  app.getAppPath = () => path.resolve(__dirname, '..');
  app.on('browser-window-created', (_event, win) => {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (code) => win.webContents.executeJavaScript(code);
      const wait = rendererWait(js, { timeout: 10000 });
      const openImport = async () => {
        await js('document.querySelector(\'[data-ribbon-item="import"]\').click()');
        await wait("!!document.querySelector('.import-dialog')");
        await wait(
          "Array.from(document.querySelectorAll('.import-dialog button')).some(b => b.textContent === 'Choose document' && !b.disabled)"
        );
      };
      const choose = () =>
        js(
          "Array.from(document.querySelectorAll('.import-dialog button')).find(b => b.textContent === 'Choose document').click()"
        );
      try {
        await wait("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await wait('!!document.querySelector(\'iframe[data-extension="imported"]\')');
        await openImport();
        await choose();
        await wait("document.querySelector('.import-preview')?.value.includes('DOCX evidence')");
        await js("document.querySelector('.import-dialog button.primary').click()");
        await wait("!document.querySelector('.import-dialog')");
        await waitFor(async () => {
          const source = await fs.readFile(path.join(vault, 'Word.tagdoc'), 'utf8');
          const imported = JSON.parse(source);
          assert.equal(imported.type, 'tagline-document');
          assert.deepEqual(
            imported.content.content[0].content[0].marks.map((mark) => mark.type),
            ['bold', 'highlight']
          );
          return true;
        });
        assert.deepEqual(await fs.readFile(files[0]), Buffer.from(word));
        chosen = files[1];
        await openImport();
        await choose();
        await wait("document.querySelector('.import-preview')?.value.includes('PDF evidence')");
        await js("document.querySelector('.import-dialog button.primary').click()");
        await wait("!document.querySelector('.import-dialog')");
        await waitFor(async () =>
          (await fs.readFile(path.join(vault, 'Portable.tagdoc'), 'utf8')).includes('PDF evidence')
        );
        assert.deepEqual(await fs.readFile(files[1]), Buffer.from(portable));
        chosen = files[0];
        await openImport();
        await choose();
        await wait("document.querySelector('.import-preview')?.value.includes('DOCX evidence')");
        chosen = files[2];
        await choose();
        await wait('!!document.querySelector(\'.import-dialog [role="alert"]\')');
        assert.equal(
          await js("document.querySelector('.import-dialog button.primary').disabled"),
          true
        );
        assert.equal(await js("!!document.querySelector('.import-preview')"), false);
        cancel = true;
        await choose();
        await js(
          "Array.from(document.querySelectorAll('.import-dialog button')).find(b => b.textContent === 'Cancel').click()"
        );
        assert.deepEqual(
          (await fs.readdir(vault)).filter((file) => file.endsWith('.md')),
          []
        );
        await js(
          "Array.from(document.querySelectorAll('.note-actions button')).find(b => b.textContent === 'Export').click()"
        );
        await wait("!!document.querySelector('.export-dialog')");
        assert.deepEqual(
          await js(
            "Array.from(document.querySelectorAll('.export-dialog select option')).map(option => option.value)"
          ),
          ['google-docs', 'html']
        );
        await js("document.querySelector('.export-dialog button.primary').click()");
        await wait(
          "document.querySelector('.export-dialog [role=\"status\"]')?.textContent.includes('Exported')"
        );
        assert.match(await fs.readFile(path.join(root, 'export.html'), 'utf8'), /PDF evidence/);
        console.log(
          'PASS: sandboxed Imported DOCX/PDF imports, invalid input/cancel, original preservation, and HTML export.'
        );
      } catch (error) {
        console.error(error);
        console.error(await js('document.body.innerText.slice(-2000)'));
        process.exitCode = 1;
      } finally {
        app.exit(process.exitCode || 0);
      }
    });
  });
  require('../electron/main.cjs');
})().catch((error) => {
  console.error(error);
  app.exit(1);
});
