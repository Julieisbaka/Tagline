if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-settings-',
    rootEnv: 'TAGLINE_SETTINGS_ROOT',
  });
  return;
}

const { app, shell, dialog } = require('electron');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { tagdoc, heading, paragraph, text, wikiLink } = require('./helpers/tagdoc.cjs');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const wikiLinks = (source) => {
  const links = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    if (node.type === 'wikiLink') {
      links.push(node.attrs);
    }
    node.content?.forEach(visit);
  };
  visit(JSON.parse(source).content);
  return links;
};

app.getAppPath = () => path.resolve(__dirname, '..');

(async () => {
  const root = process.env.TAGLINE_SETTINGS_ROOT;
  if (!root) {
    throw new Error('Run through npm run test:smoke -- settings.');
  }
  const profile = path.join(root, 'profile');
  const vault = path.join(root, 'vault');
  const otherVault = path.join(root, 'other-vault');
  await fs.mkdir(profile, { recursive: true });
  await fs.mkdir(path.join(profile, 'summarization', 'models', 'fixture'), { recursive: true });
  await fs.writeFile(
    path.join(profile, 'summarization', 'models', 'fixture', 'model'),
    Buffer.alloc(100000)
  );
  await fs.writeFile(path.join(profile, 'summarization', 'keep'), 'safe');
  await fs.mkdir(vault);
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.mkdir(otherVault);
  await fs.mkdir(path.join(otherVault, '.tagline'), { recursive: true });
  await fs.writeFile(
    path.join(otherVault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.writeFile(
    path.join(otherVault, 'Other.tagdoc'),
    tagdoc([heading('Other')], { title: 'Other' })
  );
  const alphaDocument = tagdoc([heading('Alpha'), paragraph([wikiLink('Beta')])], {
    title: 'Alpha',
  });
  const betaDocument = tagdoc(
    [heading('Beta'), paragraph([text('Evidence', [{ type: 'highlight' }])])],
    { title: 'Beta' }
  );
  const linksDocument = tagdoc([
    paragraph([wikiLink('Beta', { heading: 'Beta', alias: 'alias' })]),
  ]);
  await fs.writeFile(path.join(vault, 'Alpha.tagdoc'), alphaDocument);
  await fs.writeFile(path.join(vault, 'Beta.tagdoc'), betaDocument);
  await fs.writeFile(path.join(vault, 'Links.tagdoc'), linksDocument);
  await fs.writeFile(
    path.join(profile, 'config.json'),
    JSON.stringify({ lastVault: vault, modelAutoload: false })
  );
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  // Keep deletion local to this temporary test vault rather than using the OS trash.
  shell.trashItem = async (file) => fs.rm(file);
  const externalUrls = [];
  shell.openExternal = async (url) => {
    externalUrls.push(url);
  };
  const server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end(`<h1>${request.url}</h1><a id="next" href="/two">Next</a>
      <script>document.body.dataset.rendered = 'yes';</script>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const website = `http://127.0.0.1:${server.address().port}/one`;
  app.on('browser-window-created', (_event, win) => {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const wc = win.webContents;
      const js = (code) =>
        wc.executeJavaScript(code).catch((error) => {
          throw new Error(`${error.message}\nScript: ${code}`);
        });
      const wait = require('./helpers/wait.cjs').rendererWait(
        (code) => wc.executeJavaScript(code),
        {
          timeout: 20000,
          details: async () =>
            '\nCSS: ' +
            JSON.stringify(
              await js(`({
          saved: JSON.parse(localStorage.getItem('tagline-settings')),
          style: document.querySelector('#tagline-custom-css')?.textContent,
          outline: getComputedStyle(document.querySelector('.sidebar')).outline,
          draft: document.querySelector('.custom-css-editor .cm-content')?.textContent,
          cssApplyDisabled: [...document.querySelectorAll('.custom-css-settings button')].find(el => el.textContent.trim() === 'Apply CSS')?.disabled,
          website: document.querySelector('.website-status')?.textContent,
          browserUpdates: window.browserUpdates,
          browserButtons: [...document.querySelectorAll('.website-toolbar button')].map(el => [el.textContent, el.disabled])
        })`)
            ),
        }
      );
      const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
      const button = (selector, text) =>
        js(`(() => {
        const item = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.trim() === ${JSON.stringify(text)});
        if (!item) throw new Error('Missing button: ' + ${JSON.stringify(text)});
        item.click();
      })()`);
      const input = (selector, value, type = 'HTMLInputElement') =>
        js(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(${type}.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      const cssText = "document.querySelector('.custom-css-editor .cm-content').textContent";
      const setCss = async (value) => {
        await js(`document.querySelector('[aria-label="CSS source"]').focus()`);
        const modifiers = [process.platform === 'darwin' ? 'meta' : 'control'];
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers });
        await delay(100);
        await wc.insertText(value);
        await wait(`[...document.querySelectorAll('.custom-css-settings button')]
          .some(el => el.textContent.trim() === 'Apply CSS' && !el.disabled)`);
      };
      const open = async (file) => {
        const selector = `.tree-item[title=${JSON.stringify(file)}]`;
        // The file tree is populated asynchronously via a vault snapshot IPC
        // round-trip after a reload. Wait for the node before dispatching the
        // click, otherwise the querySelector below is still null.
        await wait(`!!document.querySelector(${JSON.stringify(selector)})`);
        await js(
          `document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`
        );
        await wait(
          `document.querySelector('.tab.active')?.getAttribute('title') === ${JSON.stringify(file)}`
        );
      };
      const settings = async (section = 'files') => {
        await click('.ribbon button:last-child');
        await wait("!!document.querySelector('.settings')");
        await click(`[data-section="${section}"]`);
      };
      const done = () => button('.settings button', 'Done');
      const toggle = async (key, value) => {
        const checked = await js(`document.querySelector('[data-setting="${key}"]').checked`);
        if (checked !== value) {
          await click(`[data-setting="${key}"]`);
        }
        await wait(`JSON.parse(localStorage.getItem('tagline-settings')).${key} === ${value}`);
      };
      const reload = async () => {
        await new Promise((resolve) => {
          wc.once('did-finish-load', resolve);
          wc.reload();
        });
        await wait("!!document.querySelector('.file-tree')");
      };
      const rename = async (from, to) => {
        await js(
          `document.querySelector('.tree-item[title=${JSON.stringify(from)}]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))`
        );
        await button('.context-menu button', 'Rename…');
        await wait("!!document.querySelector('.dialog input')");
        await input('.dialog input', to);
        await wait(
          `document.querySelector('.dialog input')?.getAttribute('value') === ${JSON.stringify(to)}`
        );
        await button('.dialog button', 'OK');
        await wait(
          `!!document.querySelector('.tree-item[title=${JSON.stringify(to + '.tagdoc')}]')`
        );
      };
      const renameToExisting = async (from, name) => {
        await js(
          `document.querySelector('.tree-item[title=${JSON.stringify(from)}]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))`
        );
        await button('.context-menu button', 'Rename…');
        await wait("!!document.querySelector('.dialog input')");
        await input('.dialog input', name);
        await button('.dialog button', 'OK');
        await wait("document.querySelector('.toast')?.textContent.includes('already exists')");
        await wait(`!!document.querySelector('.tree-item[title=${JSON.stringify(from)}]')`);
      };
      try {
        await wait("!!document.querySelector('.onboarding-skip')");
        await click('.onboarding-skip');
        await wait("document.querySelectorAll('.tree-item').length === 3");
        await click('.ribbon button:last-child');
        await wait("!!document.querySelector('.settings')");
        assert.equal(
          await js(
            "document.querySelector('[data-section=workspace]').getAttribute('aria-current')"
          ),
          'page'
        );
        wc.enableDeviceEmulation({
          screenPosition: 'desktop',
          viewSize: { width: 640, height: 760 },
          deviceScaleFactor: 1,
        });
        await wait('window.innerWidth === 640');
        await wait(`(() => {
            const dialog = document.querySelector('.dialog.settings').getBoundingClientRect();
            const sidebar = document.querySelector('.settings-sidebar').getBoundingClientRect();
            const main = document.querySelector('.settings-main').getBoundingClientRect();
            return dialog.left >= 0 && dialog.right <= innerWidth && sidebar.right <= main.left && main.width > 0;
          })()`);
        wc.disableDeviceEmulation();
        await click('[data-section="general"]');
        assert.deepEqual(
          await js(
            "[...document.querySelectorAll('.settings-sidebar [data-section]')].map(el => el.dataset.section)"
          ),
          [
            'workspace',
            'appearance',
            'editors',
            'general',
            'files',
            'history',
            'shortcuts',
            'accessibility',
            'performance',
            'integrations',
            'extensions',
            'core-plugins',
            'advanced',
            'installation',
          ]
        );
        const platformCopy = require(`../src/platform/${process.platform}.json`);
        assert.equal(
          await js(
            "document.querySelector('[data-settings-panel=files] > p.settings-help').textContent"
          ),
          platformCopy.en.flowAssociation
        );
        const timerSoundFile = path.join(root, 'timer.wav');
        const wav = Buffer.alloc(46);
        wav.write('RIFF', 0);
        wav.writeUInt32LE(wav.length - 8, 4);
        wav.write('WAVE', 8);
        wav.write('fmt ', 12);
        wav.writeUInt32LE(16, 16);
        wav.writeUInt16LE(1, 20);
        wav.writeUInt16LE(1, 22);
        wav.writeUInt32LE(8000, 24);
        wav.writeUInt32LE(16000, 28);
        wav.writeUInt16LE(2, 32);
        wav.writeUInt16LE(16, 34);
        wav.write('data', 36);
        wav.writeUInt32LE(2, 40);
        wav.writeInt16LE(1200, 44);
        await fs.writeFile(timerSoundFile, wav);
        const showOpenDialog = dialog.showOpenDialog;
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [timerSoundFile] });
        await button('.timer-sound-settings button', 'Choose timer sound file');
        await wait(
          "JSON.parse(localStorage.getItem('tagline-settings')).timerSoundName === 'timer.wav'"
        );
        assert.equal(
          await js(
            "window.api.readTimerSound().then(sound => sound.data.startsWith('data:audio/wav;base64,'))"
          ),
          true
        );
        await button('.timer-sound-settings button', 'Use built-in beep');
        await wait("JSON.parse(localStorage.getItem('tagline-settings')).timerSoundName === ''");
        assert.equal(await js('window.api.readTimerSound().then(sound => sound === null)'), true);
        dialog.showOpenDialog = showOpenDialog;
        const search = '[aria-label="Search settings"]';
        await input(search, 'line numbers');
        await wait(
          "document.querySelector('.settings-search-results')?.textContent.includes('Show line numbers')"
        );
        assert.equal(await js("document.querySelector('.settings-content').hidden"), true);
        await button('.settings-search-results button', 'EditorsShow line numbers');
        await wait(
          "document.querySelector('[data-section=editors]').getAttribute('aria-current') === 'page'"
        );
        await wait("document.activeElement.dataset.setting === 'sourceLineNumbers'");
        const lineTip = '[data-setting=sourceLineNumbers]';
        const tipButton = '[aria-label="About Show line numbers"]';
        assert.equal(
          await js(`(() => { const el = document.querySelector('${lineTip}');
          return el.labels[0].textContent; })()`),
          'Show line numbers',
          'help does not change the control name'
        );
        assert.equal(
          await js(`(() => { const el = document.querySelector('${lineTip}');
          return document.getElementById(el.getAttribute('aria-describedby')).textContent; })()`),
          'Show a numbered gutter.'
        );
        await js(`document.querySelector('${tipButton}').focus()`);
        await click(tipButton);
        await wait(
          "!document.querySelector('[data-setting=sourceLineNumbers]').closest('.setting-row').querySelector('[role=tooltip]').hidden"
        );
        assert.equal(
          await js("JSON.parse(localStorage.getItem('tagline-settings')).sourceLineNumbers"),
          false,
          'opening help does not toggle the setting'
        );
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
        await wait(
          "document.querySelector('[data-setting=sourceLineNumbers]').closest('.setting-row').querySelector('[role=tooltip]').hidden"
        );
        assert.equal(
          await js("!!document.querySelector('.settings')"),
          true,
          'Escape dismisses only the tooltip'
        );
        await js(`document.querySelector('${lineTip}').focus()`);
        await js(`document.querySelector('${tipButton}').focus()`);
        await wait(
          "!document.querySelector('[data-setting=sourceLineNumbers]').closest('.setting-row').querySelector('[role=tooltip]').hidden"
        );
        await js(`document.querySelector('${lineTip}').focus()`);
        await wait(
          "document.querySelector('[data-setting=sourceLineNumbers]').closest('.setting-row').querySelector('[role=tooltip]').hidden"
        );
        await js(
          `document.querySelector('${tipButton}').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`
        );
        await wait(
          "!document.querySelector('[data-setting=sourceLineNumbers]').closest('.setting-row').querySelector('[role=tooltip]').hidden"
        );
        await js(
          `document.querySelector('${tipButton}').dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))`
        );
        await wait(
          "document.querySelector('[data-setting=sourceLineNumbers]').closest('.setting-row').querySelector('[role=tooltip]').hidden"
        );
        await click('[data-setting=sourceLineNumbers]');
        await wait(
          "JSON.parse(localStorage.getItem('tagline-settings')).sourceLineNumbers === true"
        );
        await input(search, 'CHECK FOR UPDATES');
        await wait(
          "document.querySelector('.settings-search-results')?.textContent.includes('Check for updates')"
        );
        await button('.settings-search-results button', 'InstallationCheck for updates');
        await wait(
          "document.querySelector('[data-section=installation]').getAttribute('aria-current') === 'page'"
        );
        await input(search, 'nonexistent-setting-xyz');
        await wait(
          "document.querySelector('.settings-search-results')?.textContent.includes('No matching settings')"
        );
        await js(`document.querySelector(${JSON.stringify(search)}).dispatchEvent(
          new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
        await wait("!document.querySelector('.settings-search-results')");
        assert.equal(
          await js("!!document.querySelector('.settings')"),
          true,
          'Escape clears search without closing settings'
        );
        await input(search, 'focus outline');
        await wait(
          "document.querySelector('.settings-search-results')?.textContent.includes('Emphasize editor focus outline')"
        );
        await click('[aria-label="Clear settings search"]');
        assert.equal(
          await js("document.activeElement.getAttribute('aria-label')"),
          'Search settings'
        );
        await click('[data-section=appearance]');
        await js(`(() => { const select = document.querySelector('[data-setting=language]');
          select.value = 'es'; select.dispatchEvent(new Event('change', {bubbles: true})); })()`);
        await wait(
          "document.querySelector('.settings-search input').getAttribute('aria-label') === 'Buscar ajustes'"
        );
        assert.equal(
          await js(
            "document.querySelector('[data-settings-panel=files] > p.settings-help').textContent"
          ),
          platformCopy.es.flowAssociation
        );
        await click('[data-section=editors]');
        assert.equal(
          await js(`document.querySelector('[aria-label="Acerca de Mostrar números de línea"]')
          ?.parentElement.querySelector('[role=tooltip]').textContent`),
          'Mostrar números de línea al lado del código fuente.'
        );
        await click('[data-section=appearance]');
        await input('.settings-search input', 'números de línea');
        await wait(
          "document.querySelector('.settings-search-results button')?.textContent.includes('Editores')"
        );
        await click('[aria-label="Borrar búsqueda de ajustes"]');
        await js(`(() => { const select = document.querySelector('[data-setting=language]');
          select.value = 'en'; select.dispatchEvent(new Event('change', {bubbles: true})); })()`);
        await done();
        await js(`(() => { const saved = JSON.parse(localStorage.getItem('tagline-settings'));
          saved.format = 'policy'; localStorage.setItem('tagline-settings', JSON.stringify(saved)); })()`);
        await reload();
        await click('.right-panel [title="Timer"]');
        await wait(
          "document.querySelector('.timer [role=alert]')?.textContent.includes('Unsupported timer preset')"
        );
        assert.equal(
          await js("JSON.parse(localStorage.getItem('tagline-settings')).format"),
          'policy',
          'old timer values are rejected rather than migrated'
        );
        await js(`(() => { const select = document.querySelector('.timer select');
          select.value = 'college'; select.dispatchEvent(new Event('change', {bubbles: true})); })()`);
        await wait(
          "!!document.querySelector('.timer-display') && !document.querySelector('.timer [role=alert]')"
        );
        assert.equal(
          await js("JSON.parse(localStorage.getItem('tagline-settings')).format"),
          'college'
        );
        assert.equal(
          await js("document.querySelector('.timer-controls button:nth-child(2)').disabled"),
          true
        );
        assert.equal(
          await js(
            "[...document.querySelectorAll('.prep-box .link-btn')].every(button => button.disabled)"
          ),
          true
        );
        await click('.timer-controls button:first-child');
        await wait("document.querySelector('.timer-display').textContent !== '9:00'");
        assert.equal(
          await js("document.querySelector('.timer-controls button:nth-child(2)').disabled"),
          false
        );
        await click('.timer-controls button:first-child');
        await click('.timer-controls button:nth-child(2)');
        assert.equal(
          await js("document.querySelector('.timer-controls button:nth-child(2)').disabled"),
          true
        );
        await click('.prep-box:first-child button:first-of-type');
        await wait(
          "document.querySelector('.prep-box:first-child .prep-time').textContent !== '10:00'"
        );
        assert.equal(
          await js("document.querySelector('.prep-box:first-child .link-btn').disabled"),
          false
        );
        assert.equal(
          await js("document.querySelector('.prep-box:last-child .link-btn').disabled"),
          true
        );
        await click('.prep-box:first-child .link-btn');
        assert.equal(
          await js("document.querySelector('.prep-box:first-child .link-btn').disabled"),
          true
        );

        const chooseTimerPreset = (value) =>
          js(`(() => { const select = document.querySelector('.timer select');
          select.value = ${JSON.stringify(value)}; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        assert.equal(
          await js("document.querySelector('.timer select option:last-child').textContent"),
          'Add preset…'
        );
        await chooseTimerPreset('__add_preset__');
        await wait("!!document.querySelector('.timer-preset-dialog')");
        assert.equal(
          await js(
            "document.activeElement === document.querySelector('.timer-preset-dialog input')"
          ),
          true
        );
        assert.equal(await js("document.querySelector('.timer select').value"), 'college');
        assert.equal(
          await js("document.querySelector('.timer-preset-dialog button[type=submit]').disabled"),
          true
        );
        const originalSize = win.getSize();
        win.setSize(900, 600);
        await wait('window.innerWidth <= 900 && window.innerHeight <= 600');
        assert.equal(
          await js(`(() => {
            const dialog = document.querySelector('.timer-preset-dialog').getBoundingClientRect();
            const save = document.querySelector('.timer-preset-dialog button[type=submit]').getBoundingClientRect();
            return dialog.top >= 0 && dialog.bottom <= innerHeight && dialog.left >= 0 &&
              dialog.right <= innerWidth && save.bottom <= dialog.bottom;
          })()`),
          true
        );
        win.setSize(...originalSize);
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
        await wait("!document.querySelector('.timer-preset-dialog')");
        assert.equal(await js("document.querySelector('.timer select').value"), 'college');
        await chooseTimerPreset('__add_preset__');
        await wait("!!document.querySelector('.timer-preset-dialog')");
        await input('.timer-preset-dialog input', 'Test preset');
        await input('.timer-preset-field:nth-of-type(2) input', '1:60');
        assert.equal(
          await js("document.querySelector('.timer-preset-dialog button[type=submit]').disabled"),
          true
        );
        await input('.timer-preset-field:nth-of-type(2) input', '2:15');
        while (
          (await js(
            "document.querySelectorAll('.timer-preset-speech input[aria-label$=name]').length"
          )) > 1
        ) {
          await click('.timer-preset-speech button');
        }
        await input('[aria-label="Speech 1 name"]', 'Opening');
        await input('[aria-label="Speech 1 time (mm:ss)"]', '1:15');
        await button('.timer-preset-dialog button', 'Add speech');
        assert.equal(
          await js("document.activeElement.getAttribute('aria-label')"),
          'Speech 2 name'
        );
        await input('[aria-label="Speech 2 name"]', 'Closing');
        await input('[aria-label="Speech 2 time (mm:ss)"]', '0:30');
        await button('.timer-preset-dialog button', 'Save preset');
        await wait(
          "!document.querySelector('.timer-preset-dialog') && document.querySelector('.timer-display').textContent === '1:15'"
        );
        const customPreset = await js(
          "JSON.parse(localStorage.getItem('tagline-settings')).timerPresets[0]"
        );
        assert.equal(customPreset.label, 'Test preset');
        assert.equal(await js("document.querySelector('.timer select').value"), customPreset.id);
        assert.equal(await js("document.querySelector('.prep-time').textContent"), '2:15');
        assert.equal(
          await js("document.querySelector('.timer-controls button:nth-child(2)').disabled"),
          true
        );
        await click('.timer-speeches button:nth-child(2)');
        assert.equal(await js("document.querySelector('.timer-display').textContent"), '0:30');
        assert.equal(
          await js("document.querySelector('.timer-controls button:nth-child(2)').disabled"),
          true
        );
        await chooseTimerPreset('college');
        await chooseTimerPreset(customPreset.id);
        assert.equal(await js("document.querySelector('.timer-display').textContent"), '1:15');
        await reload();
        await click('.right-panel [title="Timer"]');
        await wait("document.querySelector('.timer-display')?.textContent === '1:15'");
        assert.equal(await js("document.querySelector('.timer select').value"), customPreset.id);
        assert.equal(await js("document.querySelector('.prep-time').textContent"), '2:15');
        await chooseTimerPreset('college');
        await open('Alpha.tagdoc');
        await wait('!!document.querySelector(\'[aria-label="Dismiss visual editor notice"]\')');
        await click('[aria-label="Dismiss visual editor notice"]');
        await wait("!document.querySelector('.editor-notice')");
        await reload();
        await wait("!!document.querySelector('.ProseMirror')");
        assert.equal(
          await js('!!document.querySelector(\'[aria-label="Dismiss visual editor notice"]\')'),
          false
        );
        await settings('advanced');
        assert.equal(
          await js('document.querySelector(\'[data-flag="visualNoticeDismissed"]\').checked'),
          true
        );
        await click('[data-flag="visualNoticeDismissed"]');
        await done();
        await wait('!!document.querySelector(\'[aria-label="Dismiss visual editor notice"]\')');

        await settings('integrations');
        assert.equal(await js("!!document.querySelector('[data-tournament-provider]')"), false);
        assert.equal(
          await js(
            "[...document.querySelectorAll('[data-settings-panel=integrations] button')].some(el => el.textContent.trim() === 'Open Tabroom')"
          ),
          true
        );
        assert.equal(await js("!!document.querySelector('.website-view')"), false);
        assert.equal(
          await js("document.querySelector('[data-setting=embedWebsites]').checked"),
          false
        );
        await done();

        await js(`window.open(${JSON.stringify(website)})`);
        for (let i = 0; i < 50 && !externalUrls.length; i++) {
          await delay(20);
        }
        assert.equal(externalUrls.pop(), website);
        assert.equal(await js("!!document.querySelector('.website-view')"), false);
        await settings('integrations');
        await toggle('embedWebsites', true);
        await done();

        await js(
          `window.browserUpdates = []; window.api.onWebsiteState(next => window.browserUpdates.push(next)); window.open(${JSON.stringify(website)})`
        );
        await wait("!!document.querySelector('.website-view')");
        await wait(
          `document.querySelector('.website-status')?.textContent === ${JSON.stringify(website)}`
        );
        const websiteView = win.contentView.children.find((view) => view.webContents);
        const checkBrowserBounds = async () => {
          let area, box;
          for (let i = 0; i < 30; i++) {
            area = await js(`(() => {
            const workspace = document.querySelector('.workspace').getBoundingClientRect();
            const surface = document.querySelector('.website-surface').getBoundingClientRect();
            const browser = document.querySelector('.website-view').getBoundingClientRect();
            return { x: surface.x, y: surface.y, width: surface.width, height: surface.height,
              inside: browser.x >= workspace.x && browser.y >= workspace.y &&
                browser.right <= workspace.right + 1 && browser.bottom <= workspace.bottom + 1 };
            })()`);
            box = websiteView.getBounds();
            if (
              ['x', 'y', 'width', 'height'].every(
                (key) => Math.abs(box[key] - area[key] * wc.getZoomFactor()) <= 1
              )
            ) {
              break;
            }
            await delay(100);
          }
          assert.equal(area.inside, true, 'Browser stays inside the note workspace');
          for (const key of ['x', 'y', 'width', 'height']) {
            assert.ok(
              Math.abs(box[key] - area[key] * wc.getZoomFactor()) <= 1,
              `Native browser ${key} matches the note surface: ${JSON.stringify({ box, area })}`
            );
          }
        };
        await checkBrowserBounds();
        const remote = websiteView.webContents;
        const preferences = remote.getLastWebPreferences();
        assert.equal(preferences.nodeIntegration, false);
        assert.equal(preferences.sandbox, true);
        assert.equal(preferences.contextIsolation, true);
        assert.equal(preferences.preload, undefined);
        assert.equal(await remote.executeJavaScript('document.body.dataset.rendered'), 'yes');
        assert.equal(
          await remote.executeJavaScript("typeof window.api + ',' + typeof require"),
          'undefined,undefined'
        );
        assert.doesNotMatch(
          await remote.executeJavaScript('navigator.userAgent'),
          /Electron|tagline/i
        );
        await remote.session.cookies.set({
          url: website,
          name: 'login-test',
          value: 'signed-in',
          expirationDate: Date.now() / 1000 + 3600,
        });
        assert.equal(
          (await wc.session.cookies.get({ url: website, name: 'login-test' })).length,
          0
        );
        await remote.executeJavaScript("document.querySelector('#next').click()", true);
        await wait("document.querySelector('.website-status')?.textContent.endsWith('/two')");
        await wait("!document.querySelector('.website-toolbar button').disabled");
        await button('.website-toolbar button', 'Back');
        await wait(
          `document.querySelector('.website-status')?.textContent === ${JSON.stringify(website)}`
        );
        await button('.website-toolbar button', 'Forward');
        await wait("document.querySelector('.website-status')?.textContent.endsWith('/two')");
        win.setSize(1200, 800);
        await delay(200);
        const surfaceWidth = await js(
          "document.querySelector('.website-surface').getBoundingClientRect().width"
        );
        assert.ok(
          Math.abs(websiteView.getBounds().width - surfaceWidth * wc.getZoomFactor()) <= 1,
          `Website bounds ${JSON.stringify(websiteView.getBounds())}, surface ${surfaceWidth}, zoom ${wc.getZoomFactor()}, content ${win.getContentSize()}`
        );
        await checkBrowserBounds();
        await button('.website-toolbar button', 'Open in browser');
        assert.equal(externalUrls.pop(), website.replace('/one', '/two'));
        await input('[aria-label="Website address"]', 'file:///C:/Windows/win.ini');
        await js(
          "document.querySelector('.website-toolbar').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))"
        );
        await wait("document.querySelector('.website-status')?.textContent.includes('Only HTTP')");
        assert.equal(remote.getURL(), website.replace('/one', '/two'));
        const sizeBeforeClose = win.getSize();
        win.setMinimumSize(400, 400);
        win.setSize(400, 600);
        await delay(200);
        const closeVisible = await js(`(() => {
          const button = document.querySelector('[aria-label="Close website"]');
          const rect = button.getBoundingClientRect();
          return rect.left >= 0 && rect.right <= innerWidth &&
            document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === button;
        })()`);
        assert.equal(closeVisible, true, 'Website close control stays reachable on narrow layouts');
        await remote.executeJavaScript('void (window.onbeforeunload = () => false)');
        await click('[aria-label="Close website"]');
        await wait("!document.querySelector('.website-view')");
        assert.equal(remote.isDestroyed(), true);
        win.setSize(...sizeBeforeClose);
        await js(`window.open(${JSON.stringify(website)})`);
        await wait(
          `document.querySelector('.website-status')?.textContent === ${JSON.stringify(website)}`
        );
        const reopened = win.contentView.children.find((view) => view.webContents).webContents;
        assert.equal(
          (await reopened.session.cookies.get({ url: website, name: 'login-test' }))[0].value,
          'signed-in'
        );
        await reload();
        assert.equal(
          reopened.isDestroyed(),
          true,
          'Reloading the application cleans up its native website view'
        );
        await wait(
          "document.querySelector('.tab.active')?.getAttribute('title') === 'Alpha.tagdoc' && !!document.querySelector('.ProseMirror')"
        );
        await js(`window.open(${JSON.stringify(website)})`);
        await wait(
          `document.querySelector('.website-status')?.textContent === ${JSON.stringify(website)}`
        );
        const beforeDialog = win.contentView.children.find((view) => view.webContents).webContents;
        await settings('integrations');
        assert.equal(
          beforeDialog.isDestroyed(),
          true,
          'Website does not cover application dialogs'
        );
        await done();
        await wait("!!document.querySelector('.website-view')");
        await open('Alpha.tagdoc');
        await wait("!document.querySelector('.website-view')");
        await settings('integrations');
        await toggle('embedWebsites', false);
        await done();
        await js(`window.open(${JSON.stringify(website)})`);
        await delay(100);
        assert.equal(externalUrls.pop(), website);
        assert.equal(await js("!!document.querySelector('.website-view')"), false);
        await settings('integrations');
        await toggle('embedWebsites', true);
        await done();
        await open('Beta.tagdoc');
        await settings('files');
        assert.equal(
          await js('!!document.querySelector(\'[data-setting="showMarkdownExtension"]\')'),
          false
        );
        await done();
        assert.equal(
          await js(
            'document.querySelector(\'.tree-item[title="Alpha.tagdoc"] .tree-label\').textContent'
          ),
          'Alpha'
        );
        assert.equal(
          await js('document.querySelector(\'.tab[title="Beta.tagdoc"] .tab-label\').textContent'),
          'Beta'
        );
        await settings('files');
        await toggle('autoRelink', false);
        await done();
        await renameToExisting('Beta.tagdoc', 'Alpha');
        assert.equal(await fs.readFile(path.join(vault, 'Beta.tagdoc'), 'utf8'), betaDocument);
        assert.equal(await fs.readFile(path.join(vault, 'Alpha.tagdoc'), 'utf8'), alphaDocument);
        await rename('Beta.tagdoc', 'Gamma');
        assert.deepEqual(
          wikiLinks(await fs.readFile(path.join(vault, 'Alpha.tagdoc'), 'utf8')).map(
            ({ target }) => target
          ),
          ['Beta']
        );
        assert.deepEqual(wikiLinks(await fs.readFile(path.join(vault, 'Links.tagdoc'), 'utf8')), [
          { target: 'Beta', heading: 'Beta', alias: 'alias', embed: false },
        ]);
        await settings('files');
        await toggle('autoRelink', true);
        await done();
        await rename('Gamma.tagdoc', 'Beta');
        await rename('Beta.tagdoc', 'Gamma');
        assert.deepEqual(
          wikiLinks(await fs.readFile(path.join(vault, 'Alpha.tagdoc'), 'utf8')).map(
            ({ target }) => target
          ),
          ['Gamma']
        );
        assert.deepEqual(wikiLinks(await fs.readFile(path.join(vault, 'Links.tagdoc'), 'utf8')), [
          { target: 'Gamma', heading: 'Beta', alias: 'alias', embed: false },
        ]);
        await wait(
          "document.querySelector('.tab.active')?.getAttribute('title') === 'Gamma.tagdoc'"
        );

        // Opt out of automatic tab cleanup, then remove and restore the active file externally.
        await settings('workspace');
        await toggle('closeMissingTabs', false);
        await done();
        const gamma = await fs.readFile(path.join(vault, 'Gamma.tagdoc'), 'utf8');
        await fs.unlink(path.join(vault, 'Gamma.tagdoc'));
        await click('.sidebar-header button[title="Refresh"]');
        await wait(
          "document.querySelector('.empty-workspace')?.textContent.includes('no longer in the vault')"
        );
        assert.equal(await js('!!document.querySelector(\'.tab[title="Gamma.tagdoc"]\')'), true);
        await fs.writeFile(path.join(vault, 'Gamma.tagdoc'), gamma);
        await button('.empty-workspace button', 'Reload vault');
        await wait("document.querySelector('.note-title')?.value === 'Gamma'");

        // Disabling persistence leaves its old snapshot untouched across reload and restores it on enable.
        await settings('workspace');
        await toggle('persistWorkspaceTabs', false);
        await done();
        const savedWorkspace = await js(
          "Object.entries(localStorage).find(([key]) => key.startsWith('tabs:'))[1]"
        );
        await click('.tab[title="Alpha.tagdoc"] .tab-close');
        await delay(150);
        assert.equal(
          await js("Object.entries(localStorage).find(([key]) => key.startsWith('tabs:'))[1]"),
          savedWorkspace
        );

        // Temporary tabs must not leak between vaults or create new persisted snapshots.
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [otherVault] });
        await click('.vault-switch');
        await wait("!!document.querySelector('.vault-manager-dialog')");
        await button('.vault-manager-dialog button', 'Add existing or create vault…');
        await wait(
          `document.querySelector('.sidebar-footer')?.title === ${JSON.stringify(otherVault)}`
        );
        await wait("document.querySelectorAll('.tab').length === 0");
        await wait('!!document.querySelector(\'.tree-item[title="Other.tagdoc"]\')');
        await open('Other.tagdoc');
        assert.equal(
          await js(`localStorage.getItem(${JSON.stringify('tabs:' + otherVault)})`),
          null
        );
        await settings('workspace');
        await toggle('persistWorkspaceTabs', true);
        await done();
        await wait(
          "document.querySelector('.tab.active')?.getAttribute('title') === 'Other.tagdoc'"
        );
        await wait(`!!localStorage.getItem(${JSON.stringify('tabs:' + otherVault)})`);
        await settings('workspace');
        await toggle('persistWorkspaceTabs', false);
        await done();
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [vault] });
        await click('.vault-switch');
        await wait("!!document.querySelector('.vault-manager-dialog')");
        await button('.vault-manager-dialog button', 'Add existing or create vault…');
        await wait(`document.querySelector('.sidebar-footer')?.title === ${JSON.stringify(vault)}`);
        await wait("document.querySelectorAll('.tab').length === 0");

        await settings('advanced');
        assert.equal(
          await js(
            "!!document.querySelector('[data-settings-panel=advanced] .custom-css-settings')"
          ),
          true
        );
        const css =
          '@media (min-width: 1px) { .sidebar { outline: 7px solid rgb(1, 2, 3) !important; } }';
        await setCss(css);
        await wait(`${cssText} === ${JSON.stringify(css)}`);
        await button('.custom-css-settings button', 'Apply CSS');
        await wait(
          `JSON.parse(localStorage.getItem('tagline-settings')).customCss === ${JSON.stringify(css)}`
        );
        assert.equal(await js("!!document.querySelector('#tagline-custom-css')"), false);
        await click('[data-setting="customCssEnabled"]');
        await wait("!!document.querySelector('.confirm-dialog')");
        await button('.confirm-dialog button', 'Cancel');
        assert.equal(
          await js('document.querySelector(\'[data-setting="customCssEnabled"]\').checked'),
          false
        );
        await click('[data-setting="customCssEnabled"]');
        await wait("!!document.querySelector('.confirm-dialog')");
        await button('.confirm-dialog button', 'Confirm');
        await wait(
          "JSON.parse(localStorage.getItem('tagline-settings')).customCssEnabled === true"
        );
        // Chromium rounds CSS border/outline widths to device pixels under Windows display scaling.
        await wait(
          "Math.abs(parseFloat(getComputedStyle(document.querySelector('.sidebar')).outlineWidth) - 7) < 1"
        );
        assert.equal(
          await js("getComputedStyle(document.querySelector('.sidebar')).outlineColor"),
          'rgb(1, 2, 3)'
        );
        await setCss('.sidebar { outline-width: 12px !important; }');
        assert.ok(
          await js(
            "Math.abs(parseFloat(getComputedStyle(document.querySelector('.sidebar')).outlineWidth) - 7) < 1"
          )
        );
        await button('.custom-css-settings button', 'Discard CSS edits');
        await wait(`${cssText} === ${JSON.stringify(css)}`);
        await done();
        await reload();
        await wait("document.querySelectorAll('.tab').length === 0");
        assert.ok(
          await js(
            "Math.abs(parseFloat(getComputedStyle(document.querySelector('.sidebar')).outlineWidth) - 7) < 1"
          )
        );
        assert.equal(
          await js(`localStorage.getItem(${JSON.stringify('tabs:' + vault)})`),
          savedWorkspace
        );
        await settings('workspace');
        await toggle('persistWorkspaceTabs', true);
        await done();
        await wait("document.querySelectorAll('.tab').length === 2");
        assert.equal(
          await js("document.querySelector('.tab.active').getAttribute('title')"),
          'Gamma.tagdoc'
        );
        await settings('advanced');
        await js(`(() => {
          const data = new DataTransfer();
          data.items.add(new File(['.sidebar { outline: 9px solid blue !important; }'], 'custom.css', {type: 'text/css'}));
          const el = document.querySelector('[aria-label="Import CSS file"]');
          el.files = data.files; el.dispatchEvent(new Event('change', {bubbles: true}));
        })()`);
        await wait(`${cssText}.includes('9px')`);
        await button('.custom-css-settings button', 'Apply CSS');
        await wait(
          "Math.abs(parseFloat(getComputedStyle(document.querySelector('.sidebar')).outlineWidth) - 9) < 1"
        );
        assert.equal(
          await js("getComputedStyle(document.querySelector('.sidebar')).outlineColor"),
          'rgb(0, 0, 255)'
        );
        await toggle('customCssEnabled', false);
        assert.equal(await js("!!document.querySelector('#tagline-custom-css')"), false);
        await button('.custom-css-settings button', 'Reset custom CSS');
        await wait(`${cssText} === ''`);
        await done();

        // Re-enabling cleanup prunes the active missing tab and activates a remaining tab.
        await settings('workspace');
        await toggle('closeMissingTabs', true);
        await done();
        await fs.unlink(path.join(vault, 'Gamma.tagdoc'));
        await click('.sidebar-header button[title="Refresh"]');
        await wait('!document.querySelector(\'.tab[title="Gamma.tagdoc"]\')');
        await wait("document.querySelector('.note-title')?.value === 'Alpha'");
        // In-app deletion still closes tabs when automatic external cleanup is disabled.
        await settings('workspace');
        await toggle('closeMissingTabs', false);
        await done();
        await js(
          "document.querySelector('.tree-item[title=\"Alpha.tagdoc\"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))"
        );
        await button('.context-menu button', 'Delete');
        await wait("!!document.querySelector('.confirm-dialog')");
        await button('.confirm-dialog button', 'Confirm');
        await wait('!document.querySelector(\'.tab[title="Alpha.tagdoc"]\')');
        await settings('history');
        assert.equal(
          await js("!!document.querySelector('[data-setting=experimentalHistoryDeltas]')"),
          false,
          'the experimental revision delta setting is gone'
        );
        await done();
        await reload();
        await js(
          `window.api.create('History.tagdoc', ${JSON.stringify(tagdoc([paragraph('Evidence '.repeat(1000))]))})`
        );
        await click('.sidebar-header button[title="Refresh"]');
        await wait('!!document.querySelector(\'.tree-item[title="History.tagdoc"]\')');
        await open('History.tagdoc');
        const appendHistory = async (text) => {
          await wait("!!document.querySelector('.ProseMirror')");
          await js(`(() => {
            const editor = document.querySelector('.ProseMirror');
            editor.focus();
            const range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
          })()`);
          await wc.insertText(text);
          await wait(
            `window.api.read('History.tagdoc').then(content => content.includes(${JSON.stringify(text)}))`
          );
        };
        await appendHistory(' first-revision');
        const previousHistoryContent = await js("window.api.read('History.tagdoc')");
        await appendHistory(' second-revision');
        const revisions = await js("window.api.listHistory('History.tagdoc')");
        assert.ok(revisions[0].id.endsWith('.snapshot'), 'editor saves full snapshots');
        assert.equal(
          await js(`window.api.readHistory('History.tagdoc', ${JSON.stringify(revisions[0].id)})`),
          previousHistoryContent
        );
        await appendHistory(' third-revision');
        assert.ok(
          (await js("window.api.listHistory('History.tagdoc')"))[0].id.endsWith('.snapshot')
        );
        await settings('editors');
        assert.deepEqual(
          await js(`Array.from(document.querySelectorAll('.editor-settings > details > summary'),
            el => getComputedStyle(el).borderTopWidth)`),
          ['0px', '0px', '0px', '0px', '0px'],
          'editor sections do not add a second divider'
        );
        for (const key of ['editorMode', 'flowEditorMode', 'canvasEditorMode']) {
          assert.equal(
            await js(`document.querySelector('[data-setting="${key}"]').value`),
            'visual'
          );
        }
        const editorDefaults = {
          visualSpellcheck: true,
          sourceIndentWithTabs: false,
          sourceBracketMatching: true,
          sourceCloseBrackets: true,
          sourceCodeFolding: false,
          sourceSelectionMatches: true,
        };
        for (const [key, value] of Object.entries(editorDefaults)) {
          assert.equal(
            await js(`document.querySelector('[data-setting="${key}"]').checked`),
            value
          );
        }
        for (const [key, value] of Object.entries(editorDefaults)) {
          await toggle(key, !value);
        }
        await input('[data-setting=sourceTabSize]', '4');
        await input('[data-setting=readableWidthPixels]', '600');
        await done();
        await wait("document.querySelector('.ProseMirror')?.spellcheck === false");
        assert.equal(
          await js("document.querySelector('.ProseMirror').getAttribute('role')"),
          'textbox'
        );
        assert.equal(
          await js("getComputedStyle(document.querySelector('.visual-document')).maxWidth"),
          '600px'
        );
        const visualText = await js("document.querySelector('.ProseMirror').textContent");
        await settings('performance');
        await toggle('lowResourceMode', true);
        assert.equal(
          JSON.parse(await fs.readFile(path.join(profile, 'config.json'), 'utf8')).lowResourceMode,
          true
        );
        assert.equal(
          await js("document.querySelector('[data-setting=searchMaxResults]').value"),
          '200'
        );
        await done();
        await reload();
        await settings('performance');
        await wait("document.querySelector('[data-setting=lowResourceMode]').checked");
        await click('[data-section="integrations"]');
        await wait(
          "document.querySelector('[data-mcp=allowModels]') && !document.querySelector('[data-mcp=allowModels]').disabled"
        );
        assert.equal(await js("document.querySelector('[data-mcp=allowModels]').checked"), false);
        await click('[data-mcp="allowModels"]');
        await wait(
          "document.querySelector('[data-mcp=allowModels]').checked && !document.querySelector('[data-mcp=allowModels]').disabled"
        );
        assert.equal(
          JSON.parse(await fs.readFile(path.join(profile, 'config.json'), 'utf8')).mcp.allowModels,
          true
        );
        const probe = http.createServer();
        await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
        const mcpPort = probe.address().port;
        await new Promise((resolve) => probe.close(resolve));
        const mcpStatus = await js(`window.api.mcp.configure({ enabled: true, port: ${mcpPort} })`);
        assert.equal(mcpStatus.running, true);
        const mcpCall = async (name, args) => {
          const response = await fetch(mcpStatus.url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${mcpStatus.token}`,
            },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name, arguments: args },
            }),
          });
          return (await response.json()).result;
        };
        const modelStatus = JSON.parse((await mcpCall('local_model_status', {})).content[0].text);
        assert.equal(modelStatus.allowed, true);
        assert.deepEqual(Object.keys(modelStatus.models).sort(), ['embeddings', 'nli', 'summary']);
        assert.equal(modelStatus.models.summary.ready, false);
        assert.equal((await mcpCall('summarize_text', { text: 'sample' })).isError, true);
        await js('window.api.mcp.configure({ enabled: false })');
        await done();
        await reload();
        await settings('integrations');
        await wait(
          "document.querySelector('[data-mcp=allowModels]').checked && !document.querySelector('[data-mcp=allowModels]').disabled"
        );
        await click('[data-mcp="allowModels"]');
        await wait(
          "!document.querySelector('[data-mcp=allowModels]').checked && !document.querySelector('[data-mcp=allowModels]').disabled"
        );
        await wait(
          "document.querySelector('.integration-settings')?.textContent.includes('Autoload is disabled by low-resource mode')"
        );
        await wait(
          "[...document.querySelectorAll('.integration-settings button')].some(el => el.textContent.trim() === 'Download model' && !el.disabled)"
        );
        await button('.integration-settings button', 'Download model');
        await wait("document.querySelector('.confirm-dialog')?.textContent.includes('23 MB')");
        await button('.confirm-dialog button', 'Cancel');
        assert.equal((await js('window.api.embeddingStatus()')).ready, false);
        const summaryRemove = `(() => {
          const row = [...document.querySelectorAll('.integration-settings div')].find(el =>
            el.querySelector(':scope > p')?.textContent.startsWith('Document summaries —'));
          return [...row.querySelectorAll('button')].find(el => el.textContent === 'Remove cached files');
        })()`;
        await wait(`${summaryRemove} && !${summaryRemove}.disabled`);
        await js(`${summaryRemove}.click()`);
        await wait(
          "document.querySelector('.confirm-dialog')?.textContent.includes('Document summaries')"
        );
        await button('.confirm-dialog button', 'Cancel');
        assert.equal(
          (await fs.stat(path.join(profile, 'summarization', 'models', 'fixture', 'model'))).size,
          100000
        );
        await wait(`${summaryRemove} && !${summaryRemove}.disabled`);
        await js(`${summaryRemove}.click()`);
        await button('.confirm-dialog button', 'Confirm');
        await wait(
          `${summaryRemove}.disabled && ${summaryRemove}.parentElement.parentElement.textContent.includes('0.0 MB')`
        );
        await assert.rejects(fs.stat(path.join(profile, 'summarization', 'models')), {
          code: 'ENOENT',
        });
        assert.equal(
          await fs.readFile(path.join(profile, 'summarization', 'keep'), 'utf8'),
          'safe'
        );
        await click('[data-section="performance"]');
        await toggle('lowResourceMode', false);
        assert.equal(
          JSON.parse(await fs.readFile(path.join(profile, 'config.json'), 'utf8')).lowResourceMode,
          false
        );
        await done();
        await settings('accessibility');
        await toggle('disableAnimations', true);
        assert.equal(
          await js("document.documentElement.classList.contains('reduce-motion')"),
          true
        );
        await toggle('disableAnimations', false);
        assert.equal(
          await js("document.documentElement.classList.contains('reduce-motion')"),
          false
        );
        const accessibilityKeys = [
          'reduceMotion',
          'strongFocusIndicators',
          'largerInterfaceText',
          'largerClickTargets',
        ];
        for (const key of accessibilityKeys) {
          assert.equal(
            await js(`document.querySelector('[data-setting="${key}"]').checked`),
            false
          );
          await toggle(key, true);
        }
        const doneButtonSize = await js(`(() => {
          const el = [...document.querySelectorAll('.settings button')].find(el => el.textContent.trim() === 'Done');
          const box = el.getBoundingClientRect();
          return { width: box.width, height: box.height, fontSize: getComputedStyle(el).fontSize,
            transitionDuration: getComputedStyle(el).transitionDuration };
        })()`);
        assert.ok(
          doneButtonSize.width >= 47.99 && doneButtonSize.height >= 47.99,
          JSON.stringify(doneButtonSize)
        );
        assert.equal(doneButtonSize.fontSize, '16px');
        assert.ok(
          doneButtonSize.transitionDuration.split(',').every((part) => parseFloat(part) <= 0.00001)
        );
        await done();
        assert.equal(
          await js("document.querySelector('.ProseMirror').textContent"),
          visualText,
          'settings do not replace editor content'
        );
        await js(`(() => {
          const el = document.createElement('a');
          el.id = 'accessibility-test-link';
          el.href = '#';
          el.textContent = 'Link';
          document.body.append(el);
        })()`);
        assert.match(
          await js(
            "getComputedStyle(document.querySelector('#accessibility-test-link')).textDecorationLine"
          ),
          /underline/
        );
        await js("document.querySelector('#accessibility-test-link').focus()");
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Tab', modifiers: ['shift'] });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Tab', modifiers: ['shift'] });
        await delay(100);
        assert.ok(
          await js('parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2.4')
        );
        await js("document.querySelector('#accessibility-test-link').remove()");
        await reload();
        await wait("document.documentElement.classList.contains('large-click-targets')");
        await open('History.tagdoc');
        await wait("document.querySelector('.ProseMirror')?.spellcheck === false");
        await settings('editors');
        assert.equal(await js("document.querySelector('[data-setting=sourceTabSize]').value"), '4');
        assert.equal(
          await js("document.querySelector('[data-setting=readableWidthPixels]').value"),
          '600'
        );
        await toggle('visualSpellcheck', true);
        await done();
        await wait("document.querySelector('.ProseMirror')?.spellcheck === true");
        const setMode = async (mode) => {
          await wait(
            '!!document.querySelector(\'.note-header select, select[aria-label="Canvas mode"]\')'
          );
          await js(`(() => {
            const el = document.querySelector('.note-header select, select[aria-label="Canvas mode"]');
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(mode)});
            el.dispatchEvent(new Event('change', { bubbles: true }));
          })()`);
        };
        await setMode('edit');
        await wait("!!document.querySelector('.source-editor .cm-content')");
        assert.equal(
          await js(
            "document.querySelector('.source-editor .cm-content').getAttribute('spellcheck')"
          ),
          'false'
        );
        await settings('editors');
        assert.equal(
          await js('!!document.querySelector(\'[data-setting="sourceSpellcheck"]\')'),
          false
        );
        await done();
        await wait(
          "document.querySelector('.source-editor .cm-content')?.getAttribute('spellcheck') === 'false'"
        );
        assert.equal(
          await js("JSON.parse(localStorage.getItem('tagline-settings')).visualSpellcheck"),
          true,
          'source spellcheck is independent from visual spellcheck'
        );
        assert.equal(
          await js(
            "getComputedStyle(document.querySelector('.source-editor .cm-content')).tabSize"
          ),
          '4'
        );
        assert.equal(
          await js(
            "getComputedStyle(document.querySelector('.source-editor .cm-content')).maxWidth"
          ),
          '600px'
        );
        await wait("!!document.querySelector('.cm-foldGutter')");
        const insertSource = async (text) => {
          await js("document.querySelector('.source-editor .cm-content').focus()");
          wc.sendInputEvent({ type: 'keyDown', keyCode: 'End', modifiers: ['control'] });
          wc.sendInputEvent({ type: 'keyUp', keyCode: 'End', modifiers: ['control'] });
          await wait(`(() => {
            const content = document.querySelector('.source-editor .cm-content');
            const selection = window.getSelection();
            if (!selection.isCollapsed || !content.contains(selection.anchorNode)) return false;
            const range = selection.getRangeAt(0).cloneRange();
            range.setEnd(content, content.childNodes.length);
            return range.toString() === '';
          })()`);
          await wc.insertText(text);
        };
        const selectWord = async () => {
          await js("document.querySelector('.source-editor .cm-content').focus()");
          wc.sendInputEvent({ type: 'keyDown', keyCode: 'End', modifiers: ['control'] });
          wc.sendInputEvent({ type: 'keyUp', keyCode: 'End', modifiers: ['control'] });
          for (let i = 0; i < 9; i++) {
            wc.sendInputEvent({ type: 'keyDown', keyCode: 'Left', modifiers: ['shift'] });
            wc.sendInputEvent({ type: 'keyUp', keyCode: 'Left', modifiers: ['shift'] });
          }
          await delay(300);
        };
        await insertSource('\nmatchword matchword');
        await selectWord();
        assert.equal(
          await js("document.querySelectorAll('.cm-selectionMatch').length"),
          0,
          'selection matches can be disabled'
        );
        const beforeMatches = await js(
          "document.querySelector('.source-editor .cm-content').textContent"
        );
        await settings('editors');
        await toggle('sourceSelectionMatches', true);
        await done();
        await selectWord();
        await wait("document.querySelectorAll('.cm-selectionMatch').length > 0");
        assert.equal(
          await js("document.querySelector('.source-editor .cm-content').textContent"),
          beforeMatches
        );
        await settings('editors');
        await toggle('sourceSelectionMatches', false);
        await done();
        await selectWord();
        assert.equal(await js("document.querySelectorAll('.cm-selectionMatch').length"), 0);
        const foldedBefore = await js("document.querySelectorAll('.cm-foldPlaceholder').length");
        await insertSource('\n\n```js\nfunction example() {\n  return 1;\n}\n```\n\n');
        await wait('!!document.querySelector(\'.cm-foldGutter [title="Fold line"]\')');
        await js("document.querySelector('.source-editor .cm-content').focus()");
        wc.sendInputEvent({ type: 'keyDown', keyCode: '[', modifiers: ['control', 'alt'] });
        wc.sendInputEvent({ type: 'keyUp', keyCode: '[', modifiers: ['control', 'alt'] });
        await wait(`document.querySelectorAll('.cm-foldPlaceholder').length > ${foldedBefore}`);
        wc.sendInputEvent({ type: 'keyDown', keyCode: ']', modifiers: ['control', 'alt'] });
        wc.sendInputEvent({ type: 'keyUp', keyCode: ']', modifiers: ['control', 'alt'] });
        await wait(`document.querySelectorAll('.cm-foldPlaceholder').length === ${foldedBefore}`);
        await insertSource('(');
        assert.ok(
          (await js("document.querySelector('.source-editor .cm-content').textContent")).endsWith(
            '('
          ),
          'automatic closing is disabled'
        );
        await settings('editors');
        await toggle('sourceCloseBrackets', true);
        await toggle('sourceBracketMatching', true);
        await toggle('sourceIndentWithTabs', false);
        await toggle('sourceCodeFolding', false);
        await done();
        await wait("!document.querySelector('.cm-foldGutter')");
        await insertSource('\n\n');
        wc.sendInputEvent({ type: 'char', keyCode: '(' });
        await wait(
          "document.querySelector('.source-editor .cm-content').textContent.endsWith('()')"
        );
        await wait("!!document.querySelector('.cm-matchingBracket')");
        await insertSource('\n');
        await js("document.querySelector('.source-editor .cm-content').focus()");
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
        await wait(
          "document.querySelector('.source-editor .cm-content').textContent.endsWith('    ')"
        );
        await settings('editors');
        await toggle('sourceIndentWithTabs', true);
        await done();
        await insertSource('\n');
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
        await wait(
          "document.querySelector('.source-editor .cm-content').textContent.endsWith('\\t')"
        );
        await setMode('read');
        await wait("!!document.querySelector('.preview')");
        assert.equal(
          await js("getComputedStyle(document.querySelector('.preview')).maxWidth"),
          '600px'
        );
        for (const [file, content, label] of [
          ['Settings.flow', JSON.stringify({ version: 1, sheets: [] }), 'Flow JSON'],
          ['Settings.canvas', JSON.stringify({ nodes: [], edges: [] }), 'Canvas JSON'],
        ]) {
          await js(`window.api.create(${JSON.stringify(file)}, ${JSON.stringify(content)})`);
          await click('.sidebar-header button[title="Refresh"]');
          await wait(`!!document.querySelector('.tree-item[title="${file}"]')`);
          await open(file);
          await setMode('source');
          await wait(`!!document.querySelector('[aria-label="${label}"]')`);
          assert.equal(
            await js(`getComputedStyle(document.querySelector('[aria-label="${label}"]')).tabSize`),
            '4'
          );
          assert.equal(await js("!!document.querySelector('.cm-foldGutter')"), false);
          await settings('editors');
          await toggle('sourceCodeFolding', true);
          await done();
          await wait("!!document.querySelector('.cm-foldGutter')");
          await settings('editors');
          await toggle('sourceCodeFolding', false);
          await done();
        }
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'G', modifiers: ['control'] });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'G', modifiers: ['control'] });
        await wait("!!document.querySelector('.graph canvas')");
        await delay(100);
        const stationaryGraph = await js("document.querySelector('.graph canvas').toDataURL()");
        await delay(150);
        assert.equal(
          await js("document.querySelector('.graph canvas').toDataURL()"),
          stationaryGraph,
          'reduced motion stops automatic graph movement'
        );
        await settings('accessibility');
        for (const key of accessibilityKeys) {
          await toggle(key, false);
        }
        await done();
        assert.equal(
          await js("document.documentElement.classList.contains('reduce-motion')"),
          false
        );
        assert.equal(
          await js("document.documentElement.classList.contains('large-click-targets')"),
          false
        );
        server.close();
        console.log(
          'PASS: editor settings, accessibility settings, revision history, notices, integrations, relinking, workspaces, and custom CSS.'
        );
        app.exit(0);
      } catch (error) {
        console.error('FAIL:', error.stack);
        console.error(
          'Vault files:',
          await fs.readdir(vault),
          'UI:',
          await js(`({
          files: [...document.querySelectorAll('.tree-item')].map(el => el.title),
          toast: document.querySelector('.toast')?.textContent,
          prompt: document.querySelector('.dialog input')?.value,
          dialog: document.querySelector('.dialog')?.textContent,
          foldGutter: document.querySelector('.cm-foldGutter')?.innerHTML,
          sourceTail: document.querySelector('.source-editor .cm-content')?.textContent.slice(-300)
        })`)
        );
        for (const view of win.contentView.children) {
          if (view.webContents) {
            console.error(
              'Website history:',
              view.webContents.navigationHistory.canGoBack(),
              view.webContents.navigationHistory.getActiveIndex(),
              view.webContents.navigationHistory.getAllEntries().map((entry) => entry.url)
            );
          }
        }
        app.exit(1);
      }
    });
  });
  require('../electron/main.cjs');
})().catch((error) => {
  console.error(error);
  app.exit(1);
});
