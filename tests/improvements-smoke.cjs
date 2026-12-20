if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-improvements-',
    rootEnv: 'TAGLINE_IMPROVEMENTS_ROOT',
    timeout: 300000,
  });
  return;
}

const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const { tagdoc, heading, paragraph, text, wikiLink } = require('./helpers/tagdoc.cjs');

(async () => {
  const root = process.env.TAGLINE_IMPROVEMENTS_ROOT;
  if (!root) {
    throw new Error('Run this test through Node or npm run test:smoke -- improvements.');
  }
  const vault = path.join(root, 'vault');
  const profile = path.join(root, 'profile');
  await fs.mkdir(path.join(vault, 'Old Folder', 'Sub Folder'), { recursive: true });
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.mkdir(profile);
  await fs.writeFile(
    path.join(profile, 'config.json'),
    JSON.stringify({ lastVault: vault, modelAutoload: false })
  );
  if (process.env.TAGLINE_MODEL_CACHE) {
    await fs.cp(
      path.join(process.env.TAGLINE_MODEL_CACHE, 'models'),
      path.join(profile, 'semantic-search', 'models'),
      { recursive: true }
    );
  }
  const html = tagdoc([
    heading('HTML'),
    paragraph(
      '<details open><summary>Extra detail</summary><p>CO<sub>2</sub> and x<sup>2</sup></p></details>'
    ),
    paragraph(
      '<script>window.injected = true</script><img src="x" onerror="window.injected = true">'
    ),
    paragraph('![Remote image](http://127.0.0.1/private)'),
  ]);
  await fs.writeFile(path.join(vault, 'HTML.tagdoc'), html);
  await fs.writeFile(
    path.join(vault, 'Card.tagdoc'),
    tagdoc([
      heading('Cards'),
      {
        type: 'card',
        content: [heading('Tag', 4), paragraph([text('Evidence words', [{ type: 'highlight' }])])],
      },
    ])
  );
  await fs.writeFile(
    path.join(vault, 'Old Folder', 'Sub Folder', 'Nested.tagdoc'),
    tagdoc([heading('Nested'), paragraph([wikiLink('Card')])])
  );
  await fs.writeFile(
    path.join(vault, 'Links.tagdoc'),
    tagdoc([
      paragraph([
        wikiLink('Old Folder/Sub Folder/Nested', {
          heading: 'Nested',
          alias: 'alias',
        }),
      ]),
    ])
  );
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  dialog.showMessageBox = async () => ({ response: 0 });
  // showErrorBox is synchronous and modal. A startup failure would otherwise
  // block until the outer spawnSync timeout, with no FAIL line.
  dialog.showErrorBox = (title, content) => {
    console.error(`FAIL: ${title}\n${content}`);
    app.exit(1);
  };
  const font =
    process.platform === 'win32'
      ? path.join(process.env.WINDIR, 'Fonts', 'arial.ttf')
      : process.platform === 'darwin'
        ? '/System/Library/Fonts/Supplemental/Arial.ttf'
        : '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [font] });
  const hangWatchdog = setTimeout(() => {
    console.error('FAIL: improvements smoke did not finish before the hang watchdog');
    app.exit(1);
  }, 180000);
  app.on('browser-window-created', (_event, win) => {
    const contents = win.webContents;
    // A dirty document calls preventDefault in beforeunload. The main window
    // does not dismiss that, so Chromium shows a native dialog CI cannot click
    // and reload never reaches did-finish-load.
    contents.on('will-prevent-unload', (event) => event.preventDefault());
    const loadTimer = setTimeout(() => {
      console.error('FAIL: timed out waiting for the window to load');
      app.exit(1);
    }, 30000);
    contents.once('did-finish-load', () => clearTimeout(loadTimer));
    contents.once('did-finish-load', async () => {
      const wc = contents;
      const js = (code) =>
        wc.executeJavaScript(code).catch((e) => {
          throw new Error(`${e.message}\nScript: ${code}`);
        });
      wc.on('console-message', (event) => {
        if (event.level === 'error') {
          console.error('Renderer:', event.message);
        }
      });
      const wait = require('./helpers/wait.cjs').rendererWait(js, {
        timeout: 12000,
        details: async () =>
          '\nFonts: ' +
          JSON.stringify(
            await js('[...document.fonts].map(f => ({ family: f.family, status: f.status }))')
          ),
      });
      const click = (selector, text) =>
        js(`(() => {
        const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim() === ${JSON.stringify(text)});
        if (!el) throw new Error('Missing button ' + ${JSON.stringify(text)}); el.click();
      })()`);
      const command = async (label) => {
        const modifiers = [process.platform === 'darwin' ? 'meta' : 'control'];
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'P', modifiers });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'P', modifiers });
        await wait("!!document.querySelector('.palette')");
        await click('.palette-item span', label);
      };
      const input = (selector, value) =>
        js(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      const mode = (value) =>
        js(`(() => { const el = document.querySelector('.note-actions select');
        el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      const settings = async () => {
        await js("document.querySelector('.ribbon button:last-child').click()");
        await wait("!!document.querySelector('.advanced-settings')");
      };
      const reload = async () => {
        await wait(
          "!document.querySelector('.tab-save-status.saving, .tab-save-status.unsaved')",
          'document saved before reload'
        );
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            wc.removeListener('did-finish-load', onLoad);
            reject(new Error('Timed out waiting for reload'));
          }, 20000);
          const onLoad = () => {
            clearTimeout(timer);
            resolve();
          };
          wc.once('did-finish-load', onLoad);
          wc.reload();
        });
      };
      try {
        await wait("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await wait("document.querySelectorAll('.tree-item').length >= 4");
        await click('.tree-item', 'HTML');
        await wait("!!document.querySelector('.visual-document')");
        await mode('read');
        await wait("document.querySelector('.note-actions select').value === 'read'");
        assert.ok(
          await js(
            "document.querySelector('.visual-document').textContent.includes('<details open>')"
          )
        );
        assert.equal(
          await js(
            "!!document.querySelector('.visual-document script, .visual-document img, .visual-document [onerror]')"
          ),
          false
        );
        assert.equal(await js('!!window.injected'), false);

        await click('.tree-item', 'Card');
        await wait("!!document.querySelector('.visual-document')");
        await js("document.querySelector('.visual-document').editor.commands.setTextSelection(12)");
        await command('Create citation');
        await wait("!!document.querySelector('.citation-dialog')");
        await input('[name=author]', 'Smith');
        await input('[name=year]', '2024');
        await input('[name=title]', 'A study');
        assert.equal(
          await js("document.querySelector('[name=accessed]').type"),
          'text',
          'no native date control remains'
        );
        await input('[name=accessed]', '2024-01-31');
        assert.equal(
          await js("document.querySelector('.citation-preview').textContent"),
          'Smith 2024, A study, Accessed 2024-01-31'
        );
        const openCalendar = () =>
          js('document.querySelector(\'.date-picker [aria-label="Choose date"]\').click()');
        const dialogHeight = await js("document.querySelector('.citation-dialog').offsetHeight");
        await openCalendar();
        await wait("document.activeElement.dataset.date === '2024-01-31'");
        assert.equal(
          await js("document.querySelector('.citation-dialog').offsetHeight"),
          dialogHeight,
          'opening the picker must not resize the form'
        );
        assert.equal(
          await js(
            "document.querySelector('.date-picker-calendar').parentElement === document.body"
          ),
          true,
          'the calendar floats outside the scrolling form'
        );
        assert.ok(
          await js(`(() => {
          const r = document.querySelector('.date-picker-calendar').getBoundingClientRect();
          return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
        })()`),
          'popup stays inside the viewport'
        );
        assert.equal(
          await js("getComputedStyle(document.querySelector('.date-picker')).width"),
          '200px'
        );
        await js(
          "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }))"
        );
        await wait("document.activeElement.dataset.date === '2024-02-29'");
        await js('document.activeElement.click()');
        await wait("!document.querySelector('.date-picker-calendar')");
        assert.equal(await js("document.querySelector('[name=accessed]').value"), '2024-02-29');
        assert.equal(await js("document.activeElement.getAttribute('aria-label')"), 'Choose date');
        await openCalendar();
        await wait("!!document.querySelector('.date-picker-calendar')");
        await js(
          `document.querySelector('.date-picker-calendar [aria-label="Next month"]').click()`
        );
        await wait(
          "document.querySelector('.date-picker-calendar [role=grid]').getAttribute('aria-label').includes('March')"
        );
        assert.equal(
          await js("document.querySelector('[name=accessed]').value"),
          '2024-02-29',
          'browsing months does not commit a date'
        );
        await js(
          `document.querySelector('.date-picker-calendar [aria-label="Previous month"]').click()`
        );
        await js(`(() => {
          const last = document.querySelector('.date-picker-actions button:last-child'); last.focus();
          last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
        })()`);
        assert.equal(
          await js("document.activeElement.getAttribute('aria-label')"),
          'Previous month',
          'Tab stays inside the open calendar'
        );
        await js(
          `document.querySelector('.date-picker-calendar [data-date="2024-02-29"]').focus()`
        );
        await js(
          "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))"
        );
        await wait("document.activeElement.dataset.date === '2024-03-01'");
        await js(
          "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))"
        );
        await wait("!document.querySelector('.date-picker-calendar')");
        assert.ok(
          await js("!!document.querySelector('.citation-dialog')"),
          'Escape closes the calendar, not the citation dialog'
        );
        assert.equal(
          await js("document.querySelector('[name=accessed]').value"),
          '2024-02-29',
          'navigation without selection does not change the value'
        );
        await openCalendar();
        await click('.date-picker-actions button', 'Clear');
        assert.equal(await js("document.querySelector('[name=accessed]').value"), '');
        await openCalendar();
        await click('.date-picker-actions button', 'Today');
        assert.equal(
          await js("document.querySelector('[name=accessed]').value"),
          await js(`(() => {
          const now = new Date();
          return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
        })()`)
        );
        await input('[name=accessed]', '2023-02-29');
        await click('.citation-dialog button', 'Copy citation');
        await wait(
          "document.querySelector('.citation-dialog [role=alert]')?.textContent.includes('valid date')"
        );
        await input('[name=accessed]', '2024-02-29');
        await openCalendar();
        assert.equal(
          await js(`(() => {
          const calendar = document.querySelector('.date-picker-calendar');
          const probe = document.createElement('span');
          probe.style.backgroundColor = 'var(--bg-elevated)';
          calendar.append(probe);
          const matches = getComputedStyle(calendar).backgroundColor === getComputedStyle(probe).backgroundColor;
          probe.remove();
          return matches;
        })()`),
          true,
          'calendar uses theme tokens'
        );
        await js(`(() => {
          const el = document.querySelector('[name=author]');
          el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); el.focus();
        })()`);
        await wait("!document.querySelector('.date-picker-calendar')");
        assert.ok(
          await js("!!document.querySelector('.citation-dialog')"),
          'clicking elsewhere dismisses only the calendar'
        );
        await js(`(() => {
          const el = document.querySelector('[name=accessed]'); el.focus();
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true }));
        })()`);
        await wait("document.activeElement.dataset.date === '2024-02-29'");
        await js("document.querySelector('[name=author]').focus()");
        await wait("!document.querySelector('.date-picker-calendar')");
        await click('.citation-dialog button', 'Insert citation');
        await wait("!document.querySelector('.citation-dialog')");
        await wait("document.querySelector('.visual-document').textContent.includes('Smith 2024')");
        assert.ok(
          await js(
            "document.querySelector('.visual-document').textContent.includes('Accessed 2024-02-29')"
          )
        );
        // The spoken year adds several syllables; a word-only estimate was 0:01.
        await wait(
          "document.querySelector('.status-bar').textContent.includes('2 highlighted (~0:02 read)')"
        );

        await settings('appearance');
        await js("document.querySelector('[data-section=appearance]').click()");
        await js("document.querySelector('[data-section=editors]').click()");
        await js(`(() => { const el = document.querySelector('[data-setting=sourceLineNumbers]');
          el.focus(); })()`);
        const nativeState = await js(
          "document.querySelector('[data-setting=sourceLineNumbers]').checked"
        );
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
        await wait(
          `document.querySelector('[data-setting=sourceLineNumbers]').checked === ${!nativeState}`
        );
        assert.equal(
          await js(
            "getComputedStyle(document.querySelector('[data-setting=sourceLineNumbers]'), '::after').content"
          ),
          '""'
        );
        await js(`(() => { const el = document.querySelector('[data-setting=sourceLineNumbers]');
          el.indeterminate = false; el.disabled = false; el.click(); })()`);
        await wait(
          `document.querySelector('[data-setting=sourceLineNumbers]').checked === ${nativeState}`
        );
        await js("document.querySelector('[data-section=appearance]').click()");
        const theme = async (value) => {
          await js(`(() => { const el = document.querySelector('[data-setting=theme]');
            el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', {bubbles:true})); })()`);
          await delay(100);
        };
        await theme('light');
        await theme('dark');
        await click('.settings button', 'Done');
        await reload();
        await wait("!!document.querySelector('.note-actions')");
        await command('Create citation');
        await wait("!!document.querySelector('[name=accessed]')");
        await input('[name=accessed]', '2024-03-04');
        assert.equal(await js("document.querySelector('[name=accessed]').value"), '2024-03-04');
        await click('.citation-dialog button', 'Cancel');

        await settings();
        await js("document.querySelector('[data-section=advanced]').click()");
        await js("document.querySelector('[data-setting=customCssEnabled]').click()");
        await wait("!!document.querySelector('.confirm-dialog')");
        assert.ok(
          await js("document.querySelector('.confirm-dialog').textContent.includes('Custom CSS')")
        );
        await click('.confirm-dialog button', 'Cancel');
        await wait("!document.querySelector('[data-setting=customCssEnabled]').checked");
        assert.equal(await js("!!document.querySelector('.confirm-dialog')"), false);
        await click('.settings button', 'Done');
        await command('Create citation');
        await wait("document.querySelector('[name=accessed]')?.type === 'text'");
        await click('.citation-dialog button', 'Cancel');

        await settings();
        const status = await js('window.api.embeddingStatus()');
        assert.equal(status.autoload, false);
        assert.equal(status.ready, false);
        assert.equal(status.downloaded, !!process.env.TAGLINE_MODEL_CACHE);
        const modelButton = status.downloaded ? 'Load model' : 'Download model';
        await wait(
          `[...document.querySelectorAll('.integration-settings button')].some(b => b.textContent === '${modelButton}')`
        );
        await input('[data-setting=visualCacheEntries]', '0');
        await input('[data-setting=visualCacheCharacters]', '1000');
        await input('[data-setting=searchMaxResults]', '1');
        await click('.advanced-settings button', 'Import font file');
        await wait("JSON.parse(localStorage.getItem('tagline-settings')).importedFont > 0");
        await wait(
          "[...document.fonts].some(f => f.family.replaceAll('\"', '') === 'Tagline Custom' && f.status === 'loaded')"
        );
        const fontData = await js('window.api.readFont()');
        assert.ok(fontData.startsWith('data:font/ttf;base64,'));
        assert.equal(
          await js("getComputedStyle(document.querySelector('.visual-document')).fontFamily"),
          '"Tagline Custom"'
        );
        await reload();
        await wait(
          "[...document.fonts].some(f => f.family.replaceAll('\"', '') === 'Tagline Custom' && f.status === 'loaded')"
        );
        await wait("!!document.querySelector('.visual-document')");
        await settings();
        assert.equal(
          await js("JSON.parse(localStorage.getItem('tagline-settings')).visualCacheEntries"),
          0
        );
        assert.equal(
          await js("JSON.parse(localStorage.getItem('tagline-settings')).searchMaxResults"),
          1
        );
        await click('.advanced-settings button', 'Reset font');

        // Existing folders and links remain unchanged; no migration action is offered.
        assert.equal(
          await js(
            "[...document.querySelectorAll('.advanced-settings button')].some(b => b.textContent === 'Auto migrate folders')"
          ),
          false
        );
        const links = await fs.readFile(path.join(vault, 'Links.tagdoc'), 'utf8');
        assert.deepEqual(JSON.parse(links).content.content[0].content[0].attrs, {
          target: 'Old Folder/Sub Folder/Nested',
          heading: 'Nested',
          alias: 'alias',
        });
        assert.ok(await fs.stat(path.join(vault, 'Old Folder', 'Sub Folder', 'Nested.tagdoc')));
        assert.ok(
          await js(
            "[...document.querySelectorAll('.tree-label')].some(e => e.textContent === 'Old Folder')"
          )
        );
        assert.equal(
          await js(
            "[...document.querySelectorAll('.tree-label')].some(e => e.textContent.includes('Old_Folder'))"
          ),
          false
        );
        await click('.settings button', 'Done');
        const createFolder = async (name, displayed = name) => {
          await js('document.querySelector(\'.sidebar-header [title="New folder"]\').click()');
          await wait("!!document.querySelector('.dialog input')");
          await input('.dialog input', name);
          await click('.dialog button', 'OK');
          await wait(
            `!![...document.querySelectorAll('.tree-label')].find(e => e.textContent === ${JSON.stringify(displayed)})`
          );
        };
        await createFolder('New Folder');
        assert.ok(await fs.stat(path.join(vault, 'New Folder')));
        await createFolder('New Folder', 'New Folder 1');
        assert.ok(await fs.stat(path.join(vault, 'New Folder 1')));
        await createFolder('Literal Folder');
        assert.ok(await fs.stat(path.join(vault, 'Literal Folder')));
        await createFolder('Literal Folder', 'Literal Folder 1');
        assert.ok(await fs.stat(path.join(vault, 'Literal Folder 1')));
        // Folder names are shown exactly as they are stored on disk.
        await wait(
          "[...document.querySelectorAll('.tree-label')].some(e => e.textContent === 'Old Folder')"
        );
        await wait(
          "[...document.querySelectorAll('.tree-label')].some(e => e.textContent === 'New Folder')"
        );
        assert.ok(await fs.stat(path.join(vault, 'Old Folder', 'Sub Folder', 'Nested.tagdoc')));
        assert.equal(await fs.readFile(path.join(vault, 'Links.tagdoc'), 'utf8'), links);
        // Disabling model autoload survives in the main-process config.
        if (process.env.TAGLINE_MODEL_CACHE) {
          await js('window.api.setModelAutoload(true)');
          assert.equal((await js('window.api.embeddingStatus()')).ready, true);
          await js('window.api.setModelAutoload(false)');
        }
        assert.equal(
          JSON.parse(await fs.readFile(path.join(profile, 'config.json'), 'utf8')).modelAutoload,
          false
        );
        // Cmd-compatible menu IPC reaches the same UI on all platforms.
        wc.send('menu:command', 'openSearch');
        await wait("!!document.querySelector('.modal.search')");
        await input('.search .palette-input', 'tag');
        assert.equal(await js("document.querySelectorAll('.search-result').length"), 1);
        console.log(
          'PASS: safe embedded HTML/export, visual citation insertion/read time, settings limits, fonts, unchanged existing folders, menu IPC.'
        );
        clearTimeout(hangWatchdog);
        app.exit(0);
      } catch (e) {
        console.error('FAIL:', e.stack || e);
        clearTimeout(hangWatchdog);
        app.exit(1);
      }
    });
  });
  require('../electron/main.cjs');
})();
