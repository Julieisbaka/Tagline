if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-tagdoc-',
    rootEnv: 'TAGLINE_TAGDOC_ROOT',
  });
  return;
}

const { app, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const root = process.env.TAGLINE_TAGDOC_ROOT;
  const vault = path.join(root, 'vault');
  const profile = path.join(root, 'profile');
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.mkdir(profile);
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  const original = {
    type: 'tagline-document',
    version: 1,
    metadata: { tags: ['policy'] },
    content: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Original evidence' }] }],
    },
  };
  await fs.writeFile(path.join(vault, 'Evidence.tagdoc'), JSON.stringify(original));
  await fs.writeFile(path.join(vault, 'Other.md'), '# Other\n');
  await fs.writeFile(path.join(profile, 'config.json'), JSON.stringify({ lastVault: vault }));
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  app.getAppPath = () => path.resolve(__dirname, '..');
  app.on('browser-window-created', (_event, win) => {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const wc = win.webContents;
      const js = (code) => wc.executeJavaScript(code);
      const wait = require('./helpers/wait.cjs').rendererWait(js, { timeout: 10000 });
      try {
        await wait("!!document.querySelector('.onboarding-skip')");
        await js(`(async () => {
          const vault = await window.api.getLastVault();
          localStorage.setItem('tabs:' + vault.root, JSON.stringify({
            tabs: [{ id: 'migrated', kind: 'file', path: 'Evidence.md' }],
            activeId: 'migrated'
          }));
        })()`);
        await new Promise((resolve) => {
          wc.once('did-finish-load', resolve);
          wc.reload();
        });
        await wait("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await wait("!!document.querySelector('.visual-document p')");
        await wait('!!document.querySelector(\'.tree-item[title="Evidence.tagdoc"]\')');
        await js('document.querySelector(\'.tree-item[title="Evidence.tagdoc"]\').click()');
        await wait("!!document.querySelector('.visual-document p')");
        await wait('!!document.querySelector(\'[data-editor-action="cite"]\')');
        await js(`(() => {
          document.querySelector('.visual-document').focus();
          const text = document.querySelector('.visual-document p').firstChild;
          const range = document.createRange();
          range.selectNodeContents(text);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        })()`);
        await delay(150);
        await js('document.querySelector(\'[data-editor-action="cite"]\').click()');
        await wait("!!document.querySelector('.visual-document strong')");
        await delay(800);
        const bold = JSON.parse(await fs.readFile(path.join(vault, 'Evidence.tagdoc'), 'utf8'));
        assert.deepEqual(bold.metadata, original.metadata);
        assert.equal(bold.content.content[0].content[0].marks[0].type, 'bold');

        await js(`(() => {
          const text = document.querySelector('.visual-document strong').firstChild;
          const range = document.createRange();
          range.setStartAfter(text);
          range.collapse(true);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        })()`);
        await delay(150);
        await js('document.querySelector(\'[data-editor-action="link"]\').click()');
        await wait('!!document.querySelector(\'input[aria-label="Wiki link target"]\')');
        await wc.insertText('Other|Source');
        await js('document.querySelector(\'.visual-link-form button[type="submit"]\').click()');
        await wait(
          "document.querySelector('.visual-document [data-wiki-link]')?.textContent === 'Source'"
        );
        await js('document.querySelector(\'[data-editor-action="find"]\').click()');
        await wait("!!document.querySelector('.visual-find')");
        await js(`(() => {
          const close = [...document.querySelectorAll('.visual-find button')].find(
            (button) => button.textContent.trim() === 'Close find'
          );
          close.click();
        })()`);
        await delay(800);
        const linked = JSON.parse(await fs.readFile(path.join(vault, 'Evidence.tagdoc'), 'utf8'));
        const nodes = [];
        const collect = (node) => {
          nodes.push(node);
          node.content?.forEach(collect);
        };
        collect(linked.content);
        const link = nodes.find((node) => node.type === 'wikiLink');
        assert.ok(
          link,
          `${JSON.stringify(linked)} ${await js("[...document.querySelectorAll('[role=alert]')].map(el => el.textContent).join('; ')")}`
        );
        assert.equal(link.attrs.target, 'Other');
        assert.equal(link.attrs.alias, 'Source');

        wc.sendInputEvent({ type: 'keyDown', keyCode: 'F7' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'F7' });
        await wait('!!document.querySelector(".visual-document h4")');
        await js(`([...document.querySelectorAll('.note-actions button')].find(
          (button) => button.textContent.trim() === 'Insert card'
        )).click()`);
        await wait('!!document.querySelector(".visual-document [data-tagline-card]")');
        await js(`([...document.querySelectorAll('.note-actions button')].find(
          (button) => button.textContent.trim() === 'Insert citation'
        )).click()`);
        await wait('!!document.querySelector(".visual-document [data-tagline-citation]")');
        await delay(800);
        const structured = JSON.parse(
          await fs.readFile(path.join(vault, 'Evidence.tagdoc'), 'utf8')
        );
        const types = [];
        const visit = (node) => {
          types.push(node.type);
          node.content?.forEach(visit);
        };
        visit(structured.content);
        assert.ok(types.includes('card'));
        assert.ok(types.includes('citation'));

        await js("document.querySelector('.note-properties').open = true");
        await js('document.querySelector(\'[aria-label="Add a tag"]\').focus()');
        await wc.insertText('climate');
        await js("document.querySelector('.note-tag-add button').click()");
        await delay(800);
        const tagged = JSON.parse(await fs.readFile(path.join(vault, 'Evidence.tagdoc'), 'utf8'));
        assert.deepEqual(tagged.metadata.tags, ['policy', 'climate']);
        assert.deepEqual(tagged.content, structured.content);

        let exportRequest;
        ipcMain.removeHandler('pandoc:status');
        ipcMain.handle('pandoc:status', () => ({ available: true, version: 'Test Pandoc' }));
        ipcMain.removeHandler('pandoc:export');
        ipcMain.handle('pandoc:export', (_event, request) => {
          exportRequest = request;
          return { path: 'test.docx' };
        });
        const primary = process.platform === 'darwin' ? 'meta' : 'control';
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'P', modifiers: [primary] });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'P', modifiers: [primary] });
        await wait(
          "[...document.querySelectorAll('.palette-item span')].some(el => el.textContent.trim() === 'Export note')"
        );
        await js(`([...document.querySelectorAll('.palette-item span')].find(
          el => el.textContent.trim() === 'Export note'
        )).click()`);
        await wait("!!document.querySelector('.export-dialog')");
        await wait("document.querySelector('.export-dialog button.primary')?.disabled === false");
        await js("document.querySelector('.export-dialog button.primary').click()");
        await wait(
          "document.querySelector('.export-dialog [role=status]')?.textContent.includes('test.docx')"
        );
        assert.equal(exportRequest.format, 'docx');
        assert.match(exportRequest.html, /<strong>Original evidence<\/strong>/);
        assert.match(exportRequest.html, /Source/);
        const { convert, detectPandoc } = require('../electron/pandoc.cjs');
        const pandoc = await detectPandoc();
        if (pandoc.available) {
          const outputPath = path.join(root, 'export.docx');
          await convert({ ...exportRequest, executable: pandoc.executable, outputPath });
          const plain = require('node:child_process').execFileSync(
            pandoc.executable,
            [outputPath, '--to=plain'],
            { encoding: 'utf8' }
          );
          assert.match(plain, /Original evidence/);
          assert.match(plain, /Source/);
        }
        await js(`([...document.querySelectorAll('.export-dialog button')].find(
          el => el.textContent.trim() === 'Close'
        )).click()`);

        await js(`(() => {
          const select = document.querySelector('[aria-label="Editor mode"]');
          select.value = 'read';
          select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await wait("document.querySelector('.visual-document')?.isContentEditable === false");
        assert.equal(
          await js("document.querySelector('.visual-document strong').textContent"),
          'Original evidence'
        );

        await js(`(() => {
          const select = document.querySelector('[aria-label="Editor mode"]');
          select.value = 'edit';
          select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await wait('!!document.querySelector(\'.cm-content[contenteditable="true"]\')');
        await js('document.querySelector(\'.cm-content[contenteditable="true"]\').focus()');
        const modifiers = [process.platform === 'darwin' ? 'meta' : 'control'];
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers });
        await wc.insertText('{');
        await wait("document.querySelector('[role=\"alert\"]')?.textContent.includes('invalid')");
        await delay(800);
        const invalid = await fs.readFile(path.join(vault, 'Evidence.tagdoc'), 'utf8');
        assert.throws(() => JSON.parse(invalid));
        await js(`(() => {
          const select = document.querySelector('[aria-label="Editor mode"]');
          select.value = 'visual';
          select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await wait(
          "!![...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Open JSON source')"
        );
        assert.equal(await fs.readFile(path.join(vault, 'Evidence.tagdoc'), 'utf8'), invalid);
        await js('document.querySelector(\'.tree-item[title="Other.md"]\').click()');
        await wait("!!document.querySelector('.preview h1')");
        assert.equal(await js("document.querySelector('.preview h1').textContent"), 'Other');
        assert.equal(
          await js(
            '!!document.querySelector(\'.note-view [contenteditable=true], .note-view textarea, .note-view [aria-label="Editor mode"]\')'
          ),
          false
        );
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'N', modifiers });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'N', modifiers });
        await wait('!!document.querySelector(\'.tree-item[title="Untitled.tagdoc"]\')');
        await wait("document.querySelector('.visual-document')?.isContentEditable === true");
        await js("document.querySelector('.visual-document').focus()");
        await wc.insertText('New JSON evidence');
        await delay(800);
        const newNote = JSON.parse(await fs.readFile(path.join(vault, 'Untitled.tagdoc'), 'utf8'));
        assert.equal(newNote.type, 'tagline-document');
        assert.match(JSON.stringify(newNote.content), /New JSON evidence/);
        await assert.rejects(fs.stat(path.join(vault, 'Untitled.md')), { code: 'ENOENT' });
        await js('document.querySelector(\'[aria-label="Note title"]\').focus()');
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers });
        await wc.insertText('Renamed JSON');
        await js('document.querySelector(\'[aria-label="Note title"]\').blur()');
        await wait('!!document.querySelector(\'.tree-item[title="Renamed JSON.tagdoc"]\')');
        assert.deepEqual(
          JSON.parse(await fs.readFile(path.join(vault, 'Renamed JSON.tagdoc'), 'utf8')),
          newNote
        );
        assert.equal(await fs.readFile(path.join(vault, 'Other.md'), 'utf8'), '# Other\n');
        console.log(
          'PASS: JSON editing and creation, invalid source preservation, and read-only legacy Markdown.'
        );
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../electron/main.cjs');
})().catch((error) => {
  console.error(error);
  app.exit(1);
});
