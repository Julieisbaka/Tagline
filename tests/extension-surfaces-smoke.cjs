if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-surfaces-',
    rootEnv: 'TAGLINE_SURFACES_ROOT',
  });
  return;
}

const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { rendererWait, waitFor } = require('./helpers/wait.cjs');

const panelHtml = `<label>Panel draft<input id="draft"></label><script>
  window.mountId = Math.random();
  taglineWebview.onMessage(message => {
    if (message.inspect) taglineWebview.postMessage({ mountId, draft: document.querySelector('input').value });
  });
</script>`;
const dialogHtml = `<script>
  document.body.append(taglineUI.form({
    children: [
      taglineUI.field({label: 'Title', name: 'title', required: true}),
      taglineUI.select({label: 'Side', name: 'side', value: 'neg', options: [{label: 'Negative', value: 'neg'}]}),
      taglineUI.toggle({label: 'Enabled', name: 'enabled', checked: true}),
      taglineUI.group({label: 'Import progress', children: [
        taglineUI.progress({label: 'Importing', value: 30})
      ]}),
      taglineUI.actions({children: [
        taglineUI.button({label: 'Save', type: 'submit', variant: 'primary'}),
        taglineUI.button({label: 'Cancel', onClick: () => taglineWebview.close()})
      ]})
    ],
    onSubmit: data => taglineWebview.postMessage(Object.fromEntries(data))
  }));
</script>`;

(async () => {
  const root = process.env.TAGLINE_SURFACES_ROOT;
  const vault = path.join(root, 'vault');
  const profile = path.join(root, 'profile');
  const extension = path.join(profile, 'extensions', 'surface-test');
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.mkdir(extension, { recursive: true });
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.mkdir(path.join(vault, 'Templates'));
  await fs.writeFile(
    path.join(vault, 'Templates', 'Cursor.tagdoc'),
    JSON.stringify({
      type: 'tagline-document',
      version: 1,
      metadata: { topic: 'Template' },
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Before {{cursor}}caret' }] },
        ],
      },
    })
  );
  await fs.writeFile(
    path.join(vault, 'Card.tagdoc'),
    JSON.stringify({
      type: 'tagline-document',
      version: 1,
      metadata: {},
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Evidence' }] }],
      },
    })
  );
  const manifest = {
    manifestVersion: 1,
    id: 'surface-test',
    name: 'Surface test',
    version: '1',
    main: 'main.js',
    permissions: ['ui'],
    contributes: {
      commands: [
        { id: 'panel', title: 'Open panel' },
        { id: 'second', title: 'Open second panel' },
        { id: 'refresh', title: 'Refresh background panel' },
        { id: 'dialog', title: 'Open dialog' },
        { id: 'close', title: 'Close dialog twice' },
      ],
      ribbonItems: ['panel', 'second', 'refresh', 'dialog', 'close'].map((id) => ({
        id,
        title: id,
        icon: 'file',
        command: id,
      })),
      panels: [
        { id: 'draft', title: 'Draft', icon: 'edit' },
        { id: 'second', title: 'Second', when: { mode: 'visual' } },
      ],
      dialogs: [{ id: 'form', title: 'Form', size: 'small', dismissOnBackdrop: false }],
    },
  };
  await fs.writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
  await fs.writeFile(
    path.join(extension, 'main.js'),
    `
    const panel = ${JSON.stringify(panelHtml)};
    await tagline.panels.setHtml('draft', panel);
    await tagline.panels.setHtml('second', '<p>Second panel</p>');
    await tagline.dialogs.setHtml('form', ${JSON.stringify(dialogHtml)});
    tagline.dialogs.onMessage('form', payload => tagline.storage.set('submitted', payload));
    let closed = 0;
    tagline.dialogs.onClose('form', event => tagline.storage.set('closed', { count: ++closed, ...event }));
    await tagline.commands.register('panel', () => tagline.panels.show('draft'));
    await tagline.commands.register('second', () => tagline.panels.show('second'));
    await tagline.commands.register('refresh', () => tagline.panels.setHtml('second', '<p>Updated panel</p>'));
    await tagline.commands.register('dialog', () => tagline.dialogs.show('form'));
    await tagline.commands.register('close', async () => {
      await tagline.dialogs.close('form');
      await tagline.dialogs.close('form');
    });
  `
  );
  const communityMigrator = path.join(profile, 'extensions', 'community-migrator');
  await fs.mkdir(communityMigrator);
  const migratorManifest = JSON.parse(
    await fs.readFile(path.join(__dirname, '..', 'extensions', 'migrator', 'manifest.json'), 'utf8')
  );
  migratorManifest.id = 'community-migrator';
  migratorManifest.name = 'Community migrator';
  await fs.writeFile(
    path.join(communityMigrator, 'manifest.json'),
    JSON.stringify(migratorManifest)
  );
  await fs.copyFile(
    path.join(__dirname, '..', 'extensions', 'migrator', 'bundle.js'),
    path.join(communityMigrator, 'bundle.js')
  );
  const { validateManifest, reviewSignature } = require('../electron/extensions/manifest.cjs');
  await fs.writeFile(
    path.join(profile, 'config.json'),
    JSON.stringify({
      lastVault: vault,
      modelAutoload: false,
      internalFlags: { hasSeenOnboarding: true },
      enabledExtensions: ['surface-test', 'community-migrator'],
      extensionReviews: {
        'surface-test': reviewSignature(validateManifest(manifest, extension)),
        'community-migrator': reviewSignature(
          validateManifest(migratorManifest, communityMigrator)
        ),
      },
    })
  );
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  app.getAppPath = () => path.resolve(__dirname, '..');
  app.on('browser-window-created', (_event, win) => {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (code) => win.webContents.executeJavaScript(code);
      win.webContents.on('console-message', (event) => {
        if (event.level === 'error') {
          console.error('Renderer:', event.message);
        }
      });
      const storage = () => js('window.api.extensionStorage("surface-test", "get")');
      const wait = rendererWait(js, { timeout: 10000 });
      const frame = (label) =>
        waitFor(
          async () => {
            const frames = win.webContents.mainFrame.framesInSubtree;
            for (const candidate of frames) {
              if (!candidate.url.endsWith('extension-webview.html')) {
                continue;
              }
              if (
                await candidate
                  .executeJavaScript('document.body.textContent')
                  .then((text) => text.includes(label))
              ) {
                return candidate;
              }
            }
            return false;
          },
          { message: `Missing surface frame: ${label}` }
        );
      try {
        await wait('!!document.querySelector(".onboarding-skip")');
        await js('document.querySelector(".onboarding-skip").click()');
        await js(`(() => {
          const saved = JSON.parse(localStorage.getItem('tagline-settings'));
          Object.assign(saved, {
            markdownCacheEntries: 100, sourceSpellcheck: true, showMarkdownExtension: true,
            disposeCodeMirrorViews: true, undoHistoryLimit: 500,
          });
          localStorage.setItem('tagline-settings', JSON.stringify(saved));
        })()`);
        await new Promise((resolve) => {
          win.webContents.once('did-finish-load', resolve);
          win.webContents.reload();
        });
        await wait('!!document.querySelector(".ribbon button:last-child")');
        await js('document.querySelector(".ribbon button:last-child").click()');
        await wait('!!document.querySelector(".settings")');
        await js('document.querySelector(\'[data-section="advanced"]\').click()');
        assert.equal(
          await js(`[
          'markdownCacheEntries', 'sourceSpellcheck', 'showMarkdownExtension',
          'disposeCodeMirrorViews', 'undoHistoryLimit'
        ].some(key => document.querySelector('[data-setting="' + key + '"]'))`),
          false
        );
        await js('document.querySelector(\'[data-section="editors"]\').click()');
        await js(
          'document.querySelector(\'[data-settings-panel="editors"] [data-setting="sourceLineNumbers"]\').click()'
        );
        await js(
          'document.querySelector(\'[data-settings-panel="editors"] [data-setting="sourceLineWrapping"]\').click()'
        );
        await js(
          '[...document.querySelectorAll(".settings button")].find(button => button.textContent === "Done").click()'
        );
        await wait('!!document.querySelector(\'[data-ribbon-item="ext:surface-test.panel"]\')');
        await js(
          '[...document.querySelectorAll(".tree-item")].find(el => el.textContent.trim() === "Card").click()'
        );
        await wait('!!document.querySelector(".tiptap")');
        await js('document.querySelector(\'[data-ribbon-item="ext:surface-test.panel"]\').click()');
        await wait(
          'document.querySelector(\'.panel-tabs [aria-label="Surface test: Draft"]\')?.getAttribute("aria-pressed") === "true"'
        );
        await wait("!!document.querySelector('.right-panel .extension-panel iframe')");
        const draft = await frame('Panel draft');
        await draft.executeJavaScript('document.querySelector("#draft").value = "Keep this draft"');
        const mountId = await draft.executeJavaScript('mountId');
        await js('document.querySelector(\'.panel-tabs [aria-label="Outline"]\').click()');
        assert.equal(
          await js("document.querySelector('.extension-panel').parentElement.hidden"),
          true
        );
        await js('document.querySelector(\'[data-ribbon-item="ext:surface-test.panel"]\').click()');
        await wait(
          'document.querySelector(\'.panel-tabs [aria-label="Surface test: Draft"]\')?.getAttribute("aria-pressed") === "true"'
        );
        assert.equal(await draft.executeJavaScript('mountId'), mountId);
        assert.equal(
          await draft.executeJavaScript('document.querySelector("#draft").value'),
          'Keep this draft'
        );
        await js(
          'document.querySelector(\'[data-ribbon-item="ext:surface-test.second"]\').click()'
        );
        await wait(
          'document.querySelector(\'.panel-tabs [aria-label="Surface test: Second"]\')?.getAttribute("aria-pressed") === "true"'
        );
        await js(
          '(() => { const mode = document.querySelector(".note-actions select"); mode.value = "edit"; mode.dispatchEvent(new Event("change", { bubbles: true })); })()'
        );
        await wait('!document.querySelector(\'.panel-tabs [aria-label="Surface test: Second"]\')');
        assert.equal(
          await js(
            'document.querySelector(\'.panel-tabs [aria-label="Backlinks"]\').getAttribute("aria-pressed")'
          ),
          'true'
        );
        await js(
          '(() => { const mode = document.querySelector(".note-actions select"); mode.value = "visual"; mode.dispatchEvent(new Event("change", { bubbles: true })); })()'
        );
        await wait('!!document.querySelector(\'.panel-tabs [aria-label="Surface test: Second"]\')');
        await js('document.querySelector(\'.panel-tabs [aria-label="Tags"]\').click()');
        await js(
          'document.querySelector(\'[data-ribbon-item="ext:surface-test.refresh"]\').click()'
        );
        await frame('Updated panel');
        assert.equal(
          await js(
            'document.querySelector(\'.panel-tabs [aria-label="Tags"]\').getAttribute("aria-pressed")'
          ),
          'true'
        );
        await js(
          'document.querySelector(\'.panel-tabs [aria-label="Surface test: Draft"]\').click()'
        );
        await js("document.querySelector('.extension-panel header button').click()");
        await wait('!document.querySelector(\'.panel-tabs [aria-label="Surface test: Draft"]\')');
        assert.equal(
          await js(
            'document.querySelector(\'.panel-tabs [aria-label="Backlinks"]\').getAttribute("aria-pressed")'
          ),
          'true'
        );
        await js(
          '(() => { const button = document.querySelector(\'[data-ribbon-item="ext:surface-test.dialog"]\'); button.focus(); button.click(); })()'
        );
        await wait('!!document.querySelector(\'.extension-webview-dialog[data-size="small"]\')');
        const form = await frame('Title');
        assert.equal(
          await form.executeJavaScript('document.querySelector("fieldset legend").textContent'),
          'Import progress'
        );
        assert.equal(await form.executeJavaScript('document.querySelector("progress").value'), 30);
        await form.executeJavaScript('document.querySelector("form").requestSubmit()');
        assert.equal((await storage())?.submitted, undefined);
        await form.executeJavaScript(
          'document.querySelector("input").value = "Evidence"; document.querySelector("form").requestSubmit()'
        );
        await wait(
          '(async () => (await window.api.extensionStorage("surface-test", "get")).submitted?.title === "Evidence")()'
        );
        assert.deepEqual((await storage()).submitted, {
          title: 'Evidence',
          side: 'neg',
          enabled: 'on',
        });
        await js(
          'document.querySelector(".modal-backdrop").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))'
        );
        assert.equal(await js("!!document.querySelector('.extension-webview-dialog')"), true);
        await form.executeJavaScript('document.querySelectorAll("button")[1].click()');
        await wait("!document.querySelector('.extension-webview-dialog')");
        await wait(
          '(async () => (await window.api.extensionStorage("surface-test", "get")).closed?.count === 1)()'
        );
        assert.equal((await storage()).closed.reason, 'dismissed');
        assert.equal(
          await js('document.activeElement.dataset.ribbonItem'),
          'ext:surface-test.dialog'
        );
        await js(
          'document.querySelector(\'[data-ribbon-item="ext:surface-test.dialog"]\').click()'
        );
        await wait("!!document.querySelector('.extension-webview-dialog')");
        await js('document.querySelector(\'[data-ribbon-item="ext:surface-test.close"]\').click()');
        await wait(
          '(async () => (await window.api.extensionStorage("surface-test", "get")).closed?.count === 2)()'
        );
        assert.equal((await storage()).closed.reason, 'closed');
        await js(
          'document.querySelector(\'[data-ribbon-item="ext:surface-test.dialog"]\').click()'
        );
        await wait("!!document.querySelector('.extension-webview-dialog')");
        await (
          await frame('Title')
        ).executeJavaScript(
          'document.querySelector("input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))'
        );
        await wait("!document.querySelector('.extension-webview-dialog')");
        await js(
          'document.querySelector(\'[data-ribbon-item="ext:migrator.migrator-ribbon"]\').click()'
        );
        await wait(
          '!!document.querySelector(\'.extension-webview-dialog[aria-label="Migrator: Migrator"]\')'
        );
        assert.equal(
          await js('!!document.querySelector(\'.panel-tabs [aria-label="Migrator: Migrator"]\')'),
          false
        );
        const migrator = await frame('Upgrade flows to version 2');
        await migrator.executeJavaScript('document.querySelector("#migrate").click()');
        await waitFor(
          async () =>
            (await migrator.executeJavaScript('document.querySelector("#status").textContent')) ===
            'No version 1 flows found.',
          { message: 'Migrator did not report that there are no version 1 flows' }
        );
        await js('document.querySelector(".extension-webview-dialog header button").click()');
        await wait("!document.querySelector('.extension-webview-dialog')");
        await js(
          'document.querySelector(\'[data-ribbon-item="ext:community-migrator.migrator-ribbon"]\').click()'
        );
        await wait(
          '!!document.querySelector(\'.extension-webview-dialog[aria-label="Community migrator: Migrator"]\')'
        );
        const community = await frame('Upgrade flows to version 2');
        await community.executeJavaScript('document.querySelector("#migrate").click()');
        await waitFor(
          async () =>
            (await community.executeJavaScript('document.querySelector("#status").textContent')) ===
            'No version 1 flows found.',
          { message: 'Community Migrator could not use the staged vault API' }
        );
        const oldFlow =
          '{"version":1,"sheets":[{"name":"Case","columns":["1AC"],"rows":[["Claim"]]}]}';
        await fs.writeFile(path.join(vault, 'Old.flow'), oldFlow);
        const originalMessageBox = dialog.showMessageBox;
        let confirmations = 0;
        dialog.showMessageBox = async (...args) => {
          if (args.at(-1).title === 'Staged vault changes') {
            confirmations++;
            return { response: 1 };
          }
          return originalMessageBox(...args);
        };
        try {
          await community.executeJavaScript('document.querySelector("#migrate").click()');
          await waitFor(
            async () =>
              (await community.executeJavaScript(
                'document.querySelector("#status").textContent'
              )) === 'Migration canceled. No files were changed.',
            { message: 'Community Migrator could not request staged changes' }
          );
          assert.equal(confirmations, 1);
          assert.equal(await fs.readFile(path.join(vault, 'Old.flow'), 'utf8'), oldFlow);
        } finally {
          dialog.showMessageBox = originalMessageBox;
        }
        await js('document.querySelector(".extension-webview-dialog header button").click()');
        const choose = async (label) => {
          const expression = `[...document.querySelectorAll('.palette-item')].find(el => el.textContent.includes(${JSON.stringify(label)}))`;
          await wait(`!!(${expression})`);
          await js(`(${expression}).click()`);
        };
        const command = async (label) => {
          await js(`window.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'p', ctrlKey: ${process.platform !== 'darwin'}, metaKey: ${process.platform === 'darwin'}, bubbles: true
          }))`);
          await wait('!!document.querySelector(".palette-input")');
          await choose(label);
        };
        await command('Apply template to current note');
        await choose('Cursor');
        await choose('Merge properties and replace');
        await wait('!!document.querySelector(".cm-content")');
        assert.equal(await js('!!document.querySelector(".cm-lineNumbers")'), true);
        assert.equal(
          await js('document.querySelector(".cm-content").classList.contains("cm-lineWrapping")'),
          false
        );
        await wait('document.querySelector(".cm-content").textContent.includes("Before caret")');
        assert.equal(await js('document.querySelector(".note-actions select").value'), 'edit');
        assert.equal(
          await js('document.querySelector(".cm-content").textContent.includes("{{cursor}}")'),
          false
        );
        await js('document.execCommand("insertText", false, "PLACED ")');
        await wait(
          'document.querySelector(".cm-content").textContent.includes("Before PLACED caret")'
        );
        await command('Insert template at cursor');
        await choose('Cursor');
        await wait(
          '(document.querySelector(".cm-content").textContent.match(/Before /g) || []).length === 2'
        );
        await js('document.execCommand("insertText", false, "INSERTED ")');
        await wait(
          'document.querySelector(".cm-content").textContent.includes("Before INSERTED caret")'
        );
        await js(
          '(() => { const mode = document.querySelector(".note-actions select"); mode.value = "visual"; mode.dispatchEvent(new Event("change", { bubbles: true })); })()'
        );
        await wait('!!document.querySelector(".visual-document")');
        await command('Insert template at cursor');
        await choose('Cursor');
        await wait(
          '(document.querySelector(".visual-document").textContent.match(/Before /g) || []).length === 3'
        );
        await js(
          `document.querySelector('.visual-document').editor.commands.insertContent('VISUAL ')`
        );
        await wait(
          'document.querySelector(".visual-document").textContent.includes("Before VISUAL caret")'
        );
        await waitFor(async () => {
          const saved = await fs.readFile(path.join(vault, 'Card.tagdoc'), 'utf8');
          assert.equal(saved.includes('{{cursor}}'), false);
          return saved.includes('Before VISUAL caret');
        });
        await command('Create new note from template');
        await choose('Cursor');
        await wait('!!document.querySelector(".dialog input")');
        await js(`(() => {
          const input = document.querySelector('.dialog input');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Cursor Result');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('.dialog button.primary').click();
        })()`);
        await choose('Vault root');
        await wait(
          'document.querySelector(".tab.active")?.getAttribute("title") === "Cursor Result.tagdoc"'
        );
        await wait('!!document.querySelector(".cm-content")');
        await js('document.execCommand("insertText", false, "CREATED ")');
        await wait(
          'document.querySelector(".cm-content").textContent.includes("Before CREATED caret")'
        );
        console.log(
          'PASS: isolated panels/dialogs, shared UI kit forms, Migrator dialog, and JSON-source template cursor placement/insertion.'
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
