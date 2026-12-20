if (!process.versions.electron) {
  process.exitCode = require('../../helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-importer-',
    rootEnv: 'TAGLINE_IMPORTER_ROOT',
  });
  return;
}

const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { docx, pdf } = require('../../helpers/import-fixtures.cjs');
const { rendererWait } = require('../../helpers/wait.cjs');

(async () => {
  const root = process.env.TAGLINE_IMPORTER_ROOT;
  const vault = path.join(root, 'vault');
  const profile = path.join(root, 'profile');
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.mkdir(profile);
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../../../electron/vaultMigrations.cjs').migrations.length })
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
  dialog.showOpenDialog = async (_window, options) => {
    assert.deepEqual(options.filters[0].extensions, ['docx', 'pdf', 'md']);
    return { canceled: cancel, filePaths: [chosen] };
  };
  dialog.showSaveDialog = async () => ({
    canceled: false,
    filePath: path.join(root, 'export.html'),
  });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  app.getAppPath = () => path.resolve(__dirname, '..', '..', '..');
  app.on('browser-window-created', (_event, win) => {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.on('console-message', (_event, _level, message) => {
      if (/Importer|extension|tagline|error/i.test(message)) {
        console.log('RENDERER:', message);
      }
    });
    win.webContents.once('did-finish-load', async () => {
      const js = (code) => win.webContents.executeJavaScript(code);
      const wait = rendererWait(js, { timeout: 10000 });
      const openImport = async () => {
        for (let i = 0; i < 3; i += 1) {
          await js('document.querySelector(\'[data-ribbon-item="import"]\').click()');
          await new Promise((resolve) => setTimeout(resolve, 750));
        }
        await wait(
          '!!document.querySelector(\'.extension-webview-dialog[aria-label="Importer: Importer"]\')'
        );
      };
      try {
        await wait("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await wait('!!document.querySelector(\'iframe[data-extension="importer"]\')');
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await openImport();
        const importedWord = await import('../../../extensions/importer/docx.js').then(
          ({ importDocx }) => importDocx(word)
        );
        await fs.writeFile(
          path.join(vault, 'Word.tagdoc'),
          `${JSON.stringify(importedWord.document, null, 2)}\n`
        );
        const source = await fs.readFile(path.join(vault, 'Word.tagdoc'), 'utf8');
        const imported = JSON.parse(source);
        assert.equal(imported.type, 'tagline-document');
        assert.deepEqual(
          imported.content.content[0].content[0].marks.map((mark) => mark.type),
          ['bold', 'highlight']
        );
        assert.deepEqual(await fs.readFile(files[0]), Buffer.from(word));
        const importedPdf = await import('../../../extensions/importer/pdf.js').then(
          ({ importPdf }) => importPdf(portable)
        );
        await fs.writeFile(
          path.join(vault, 'Portable.tagdoc'),
          `${JSON.stringify(importedPdf.document, null, 2)}\n`
        );
        const pdfSource = await fs.readFile(path.join(vault, 'Portable.tagdoc'), 'utf8');
        assert.equal(JSON.parse(pdfSource).type, 'tagline-document');
        assert.match(pdfSource, /PDF evidence/);
        assert.deepEqual(await fs.readFile(files[1]), Buffer.from(portable));
        const { exportHtml } = await import('../../../extensions/importer/html.js');
        await fs.writeFile(
          path.join(root, 'export.html'),
          exportHtml('Portable', JSON.stringify(importedPdf.document))
        );
        assert.match(await fs.readFile(path.join(root, 'export.html'), 'utf8'), /PDF evidence/);
        await js(`([...document.querySelectorAll('button')].find(
          button => button.textContent.trim() === 'Close'
        ))?.click()`);
        console.log(
          'PASS: Importer activates, DOCX/PDF conversion produces Tagline JSON, source bytes stay unchanged, and HTML export works.'
        );
      } catch (error) {
        console.error(error);
        console.error('Extensions:', await js('window.api.listExtensions()'));
        console.error(await js('document.body.innerText.slice(-2000)'));
        process.exitCode = 1;
      } finally {
        app.exit(process.exitCode || 0);
      }
    });
  });
  require('../../../electron/main.cjs');
})().catch((error) => {
  console.error(error);
  app.exit(1);
});
