const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { tagdoc, heading, paragraph } = require('./helpers/tagdoc.cjs');

if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tagline-installation-'));
  try {
    for (const version of ['1.0.0', '1.1.0']) {
      const installed = path.join(root, version, 'dist');
      fs.cpSync(path.join(__dirname, '..', 'dist'), installed, { recursive: true });
      const sourceApp = process.env.TAGLINE_INSTALLATION_APP || path.join(__dirname, '..');
      const electronDir = path.join(root, version, 'electron');
      fs.mkdirSync(electronDir, { recursive: true });
      fs.copyFileSync(
        path.join(sourceApp, 'electron', 'preload.cjs'),
        path.join(electronDir, 'preload.cjs')
      );
      const result = spawnSync(require('electron'), [__filename], {
        env: {
          ...process.env,
          TAGLINE_INSTALLATION_ROOT: root,
          TAGLINE_INSTALLATION_VERSION: version,
          // Keep the manual check/download/install counts deterministic here;
          // the background startup check is covered by registration in main.cjs.
          TAGLINE_DISABLE_AUTO_UPDATE: '1',
        },
        stdio: 'inherit',
        timeout: 60000,
      });
      if (result.error) {
        throw result.error;
      }
      assert.equal(result.status, 0, `Installation launch ${version} failed`);
    }
    console.log(
      'PASS: simulated version/location upgrade preserves profile, settings, tabs, extensions, models, credentials and vault history.'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
  return;
}

const { app, safeStorage, session, shell } = require('electron');
const root = process.env.TAGLINE_INSTALLATION_ROOT;
assert.ok(root, 'Run through npm run test:smoke -- installation after building.');
const version = process.env.TAGLINE_INSTALLATION_VERSION;
const first = version === '1.0.0';
const profile = path.join(root, 'Tagline');
const vault = path.join(root, 'vault');
const openedUrls = [];
shell.openExternal = async (url) => {
  openedUrls.push(url);
};
let releaseCalls = 0;
const installerBytes = Buffer.from('Verified test installer, never executable.');
const installerName = `Tagline-9.0.0-${process.platform === 'darwin' ? 'mac-arm64.dmg' : 'win-x64.exe'}`;
const installerHash = require('node:crypto')
  .createHash('sha256')
  .update(installerBytes)
  .digest('hex');
let invalidChecksum = true;
global.fetch = async (url) => {
  if (url.endsWith('/releases/latest')) {
    releaseCalls++;
    if (releaseCalls === 2) {
      throw new Error('Simulated GitHub rate limit');
    }
    return new Response(
      JSON.stringify({
        tag_name: 'v9.0.0',
        assets: [{ name: installerName, size: installerBytes.length }, { name: 'SHA256SUMS.txt' }],
      })
    );
  }
  if (url.endsWith('/SHA256SUMS.txt')) {
    return new Response(`${invalidChecksum ? 'a'.repeat(64) : installerHash}  ${installerName}\n`);
  }
  if (url.endsWith('/' + installerName)) {
    return new Response(installerBytes);
  }
  throw new Error('Unexpected test network request: ' + url);
};
const updateModule = require('../electron/appUpdates.cjs');
const realCreateUpdateManager = updateModule.createUpdateManager;
let installerOpened = false;
updateModule.createUpdateManager = (options) =>
  realCreateUpdateManager({
    ...options,
    install: async ({ file }) => {
      assert.deepEqual(fs.readFileSync(file), installerBytes);
      installerOpened = true;
      return { manual: process.platform === 'darwin' };
    },
  });
app.setPath('appData', root);
app.setPath('userData', profile);
fs.mkdirSync(path.join(root, 'downloads'), { recursive: true });
app.setPath('temp', path.join(root, 'downloads'));
// Exercise packaged version reporting without requiring an installer inside the test harness.
Object.defineProperty(app, 'isPackaged', { value: true });
const sourceApp = process.env.TAGLINE_INSTALLATION_APP || path.resolve(__dirname, '..');
app.getAppPath = () => sourceApp;
app.getVersion = () => version;
const windowModule = require(path.join(sourceApp, 'electron', 'main', 'window.cjs'));
const createWindowManager = windowModule.createWindowManager;
// Keep the window's preload, renderer, and sandbox allowlist in the simulated installation.
windowModule.createWindowManager = (dependencies, state) =>
  createWindowManager({ ...dependencies, mainDir: path.join(root, version, 'electron') }, state);
if (first) {
  fs.mkdirSync(path.join(vault, '.tagline'), { recursive: true });
  fs.writeFileSync(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(
    path.join(vault, 'Card.tagdoc'),
    tagdoc([heading('Saved evidence'), paragraph('Keep this note.')], { title: 'Card' })
  );
  fs.writeFileSync(
    path.join(profile, 'config.json'),
    JSON.stringify({
      lastVault: vault,
      modelAutoload: false,
      upgradeSentinel: { keep: true },
    })
  );
}

app.on('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', async () => {
    const js = (code) => win.webContents.executeJavaScript(code);
    const wait = require('./helpers/wait.cjs').rendererWait(js, {
      timeout: 30000,
      details: (code) => js(`(async () => ({
        condition: ${JSON.stringify(code)},
        theme: document.documentElement.dataset.theme,
        settings: localStorage.getItem('tagline-settings'),
        extensions: await window.api.listExtensions().catch(error => ({ error: error.message }))
      }))()`),
    });
    try {
      await wait(
        "!!document.querySelector('.onboarding-skip') || JSON.parse(localStorage.getItem('tagline-settings'))?.internalFlags.hasSeenOnboarding"
      );
      await js("document.querySelector('.onboarding-skip')?.click()");
      await wait('!!document.querySelector(\'.tree-item[title="Card.tagdoc"]\')');
      assert.equal(app.getName(), 'Tagline');
      const info = await js('window.api.getInstallationInfo()');
      assert.equal(info.version, version);
      assert.equal(info.packaged, true);
      assert.equal(info.profile, profile);
      assert.equal(info.arch, process.arch);
      assert.equal(info.electron, process.versions.electron);
      if (first) {
        const created = await js(`Promise.all(Array.from({ length: 8 }, (_, i) =>
          window.api.create('Concurrent.md', 'Note ' + i)))`);
        assert.equal(
          new Set(created).size,
          created.length,
          'Concurrent note creation must use distinct filenames'
        );
        for (const [index, file] of created.entries()) {
          assert.equal(fs.readFileSync(path.join(vault, file), 'utf8'), `Note ${index}`);
          fs.unlinkSync(path.join(vault, file));
        }
        const folders = await js(
          `Promise.all(Array.from({ length: 8 }, () => window.api.mkdir('Concurrent folder', true)))`
        );
        assert.equal(
          new Set(folders).size,
          folders.length,
          'Concurrent folder creation must use distinct paths'
        );
        for (const folder of folders) {
          fs.rmdirSync(path.join(vault, folder));
        }
        const disk = require('node:fs/promises');
        const writeFile = disk.writeFile;
        const card = path.join(vault, 'Card.tagdoc');
        const original = fs.readFileSync(card, 'utf8');
        disk.writeFile = async (file, ...args) => {
          if (file === card || path.basename(file).startsWith('.tagline-save-')) {
            await writeFile(file, 'Partial write', ...args.slice(1));
            throw Object.assign(new Error('Simulated disk full'), { code: 'ENOSPC' });
          }
          return writeFile(file, ...args);
        };
        try {
          await assert.rejects(js("window.api.write('Card.tagdoc', 'Unsaved edit')"), /disk full/);
        } finally {
          disk.writeFile = writeFile;
        }
        assert.equal(
          fs.readFileSync(card, 'utf8'),
          original,
          'Failed saves must not truncate the original note'
        );
        assert.equal(
          fs.readdirSync(vault).some((file) => file.startsWith('.tagline-save-')),
          false,
          'Failed saves clean up temporary files'
        );
        const defaults = require('../src/lib/settings/defaultSettings.json');
        const settings = {
          ...defaults,
          internalFlags: { ...defaults.internalFlags, hasSeenOnboarding: true },
          syllablesPerMinute: 500,
          theme: 'ext:high-contrast-themes:0',
          modelAutoload: false,
          timerState: {
            format: 'highschool',
            speech: 1,
            remaining: 120,
            affRemaining: 99,
            negRemaining: 240,
          },
          customCss: '.note-title { font-weight: 600; }',
          keybindings: { settings: 'Mod+,' },
          themeSettings: { dark: { customOption: 'saved' } },
        };
        const retained = {
          'extensions/upgrade-test/manifest.json': JSON.stringify({
            manifestVersion: 1,
            id: 'upgrade-test',
            name: 'Upgrade test',
            version: '1.0.0',
            main: 'main.js',
          }),
          'extensions/upgrade-test/main.js': '// Saved extension\n',
          'semantic-search/models/keep.bin': 'cached model bytes',
        };
        for (const [file, text] of Object.entries(retained)) {
          fs.mkdirSync(path.dirname(path.join(profile, file)), { recursive: true });
          fs.writeFileSync(path.join(profile, file), text);
        }
        const encrypted = await safeStorage.isAsyncEncryptionAvailable();
        const credential = encrypted
          ? await safeStorage.encryptStringAsync('upgrade-test-token')
          : Buffer.from('sentinel');
        fs.writeFileSync(path.join(profile, 'credential-preservation.bin'), credential);
        await js(
          `window.api.write('Card.tagdoc', ${JSON.stringify(
            tagdoc([heading('Saved evidence'), paragraph('Updated before upgrade.')])
          )}, 50)`
        );
        fs.writeFileSync(
          path.join(root, 'expected.json'),
          JSON.stringify({
            settings,
            retained,
            encrypted,
            credential: credential.toString('base64'),
            history: await js("window.api.listHistory('Card.tagdoc')"),
          })
        );
        // Stop the running app from overwriting the fixture with its in-memory state.
        const fixturePage = path.join(root, version, 'dist', 'installation-fixture.html');
        fs.writeFileSync(fixturePage, '<!doctype html><title>Installation fixture</title>');
        await win.loadFile(fixturePage);
        await js(`localStorage.setItem('tagline-settings', ${JSON.stringify(JSON.stringify(settings))});
          localStorage.setItem('tagline-extension:upgrade-test', '{"saved":"extension data"}');
          localStorage.setItem(${JSON.stringify(`tabs:${vault}`)}, ${JSON.stringify(
            JSON.stringify({
              tabs: [{ id: 'saved-card', kind: 'file', path: 'Card.tagdoc' }],
              activeId: 'saved-card',
            })
          )});`);
        await win.loadFile(path.join(root, version, 'dist', 'index.html'));
        await wait("!!document.querySelector('.note-title')");
        await wait("document.documentElement.dataset.theme === 'ext:high-contrast-themes:0'");
        const sandboxUrl = await js(
          `document.querySelector('iframe[data-extension="importer"]')?.src`
        );
        assert.equal(
          fs.realpathSync.native(
            path.dirname(require('node:url').fileURLToPath(sandboxUrl))
          ),
          fs.realpathSync.native(path.join(root, version, 'dist'))
        );
        assert.equal(
          path.basename(new URL(sandboxUrl).pathname),
          'extension-sandbox.html'
        );
        const savedSettings = await js("JSON.parse(localStorage.getItem('tagline-settings'))");
        assert.deepEqual(savedSettings, settings);
        assert.equal(await js("document.querySelector('.note-title').value"), 'Card');
        session.defaultSession.flushStorageData();
      } else {
        const expected = JSON.parse(fs.readFileSync(path.join(root, 'expected.json'), 'utf8'));
        await wait("!!document.querySelector('.note-title')");
        await wait("document.documentElement.dataset.theme === 'ext:high-contrast-themes:0'");
        const settings = await js("JSON.parse(localStorage.getItem('tagline-settings'))");
        for (const [key, value] of Object.entries(expected.settings)) {
          assert.deepEqual(settings[key], value, key);
        }
        assert.deepEqual(
          await js("JSON.parse(localStorage.getItem('tagline-extension:upgrade-test'))"),
          { saved: 'extension data' }
        );
        assert.equal(await js("document.querySelector('.note-title').value"), 'Card');
        for (const [file, text] of Object.entries(expected.retained)) {
          assert.equal(fs.readFileSync(path.join(profile, file), 'utf8'), text);
        }
        assert.equal(
          fs.readFileSync(path.join(profile, 'credential-preservation.bin')).toString('base64'),
          expected.credential
        );
        if (expected.encrypted) {
          const decrypted = await safeStorage.decryptStringAsync(
            fs.readFileSync(path.join(profile, 'credential-preservation.bin'))
          );
          assert.equal(decrypted.result, 'upgrade-test-token');
        }
        assert.deepEqual(
          JSON.parse(fs.readFileSync(path.join(profile, 'config.json'), 'utf8')).upgradeSentinel,
          { keep: true }
        );
        assert.match(
          fs.readFileSync(path.join(vault, 'Card.tagdoc'), 'utf8'),
          /Updated before upgrade/
        );
        assert.equal(
          JSON.parse(fs.readFileSync(path.join(vault, '.tagline', 'vault.json'), 'utf8')).version,
          require('../electron/vaultMigrations.cjs').migrations.length
        );
        assert.deepEqual(await js("window.api.listHistory('Card.tagdoc')"), expected.history);
        assert.ok(expected.history.length > 0);
        await js("document.querySelector('.ribbon-settings-button').click()");
        await wait("!!document.querySelector('[data-section=installation]')");
        await js("document.querySelector('[data-section=installation]').click()");
        await wait("!!document.querySelector('.installation-details')");
        const reportWidth = await js(
          "document.querySelector('.installation-report').getBoundingClientRect().width"
        );
        const settingsWidth = await js(
          "document.querySelector('.installation-settings').getBoundingClientRect().width"
        );
        assert.ok(
          reportWidth > settingsWidth * 0.8,
          'Copyable bug report details should fill the settings width'
        );
        const displayed = await js("document.querySelector('.installation-settings').textContent");
        assert.ok(displayed.includes(version));
        assert.ok(displayed.includes(profile));
        const platformCopy = require(`../src/platform/${process.platform}.json`).en;
        assert.ok(displayed.includes(platformCopy.updates));
        assert.ok(displayed.includes(platformCopy.installInstructions));
        assert.equal(releaseCalls, 0, 'opening settings never contacts GitHub automatically');
        await wait(
          "!![...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'Check for updates' && !el.disabled)"
        );
        await js(
          "[...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'Check for updates').click()"
        );
        await wait(
          "document.querySelector('.installation-settings [role=status]')?.textContent.includes('v9.0.0')"
        );
        await wait(
          "!![...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'Check for updates' && !el.disabled)"
        );
        await js(
          "[...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'Check for updates').click()"
        );
        await wait(
          "document.querySelector('.installation-settings [role=alert]')?.textContent.includes('Simulated GitHub rate limit')"
        );
        await wait(
          "!![...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'Check for updates' && !el.disabled)"
        );
        await js(
          "[...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'Check for updates').click()"
        );
        const canInstallUpdates = ['win32', 'darwin'].includes(process.platform);
        if (canInstallUpdates) {
          await wait(
            "!![...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'Download update')"
          );
          await js(
            "[...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'Download update').click()"
          );
          await wait(
            "document.querySelector('.installation-settings [role=alert]')?.textContent.includes('verification failed')"
          );
          assert.equal(installerOpened, false);
          invalidChecksum = false;
          await js(
            "[...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'Download update').click()"
          );
          await wait(
            "!![...document.querySelectorAll('.installation-settings button')].find(el => /Install update and restart|Open installer/.test(el.textContent))"
          );
          assert.equal((await js('window.api.getUpdateState()')).status, 'ready');
        } else {
          await wait(
            "document.querySelector('.installation-settings [role=status]')?.textContent.includes('v9.0.0')"
          );
          assert.equal(
            await js(
              "!![...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'Download update')"
            ),
            false,
            'Linux has no in-app installer download'
          );
        }
        await js(
          "[...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'GitHub repository').click()"
        );
        await js(
          "[...document.querySelectorAll('.installation-settings button')].find(el => el.textContent === 'View releases').click()"
        );
        assert.deepEqual(openedUrls, [
          'https://github.com/Julieisbaka/Tagline',
          'https://github.com/Julieisbaka/Tagline/releases',
        ]);
        await assert.rejects(
          js("window.api.openProjectPage('https://example.com')"),
          /Unknown project page/
        );
        await js("document.querySelector('.installation-settings button.danger').click()");
        await wait("!!document.querySelector('.uninstall-dialog')");
        const uninstallChoices = await js(
          "document.querySelector('.uninstall-dialog').textContent"
        );
        assert.ok(uninstallChoices.includes('Keep profile data'));
        assert.ok(uninstallChoices.includes('Remove profile data'));
        assert.match(uninstallChoices, /vault files and revision history/i);
        assert.equal(
          await js("document.querySelector('.uninstall-dialog input[type=radio]').checked"),
          true
        );
        await js("document.querySelector('.uninstall-dialog button').click()");
        await wait("!document.querySelector('.uninstall-dialog')");
        if (canInstallUpdates) {
          const originalQuit = app.quit;
          let quitRequested = false;
          app.quit = () => {
            quitRequested = true;
          };
          try {
            await js(
              "[...document.querySelectorAll('.installation-settings button')].find(el => /Install update and restart|Open installer/.test(el.textContent)).click()"
            );
            await wait(
              `window.api.getUpdateState().then(state => state.status === '${process.platform === 'darwin' ? 'ready' : 'installing'}')`
            );
            await require('./helpers/wait.cjs').waitFor(
              () => installerOpened && (process.platform === 'darwin' || quitRequested),
              { message: 'Installer launch did not finish' }
            );
            assert.equal(installerOpened, true);
            assert.equal(quitRequested, process.platform !== 'darwin');
          } finally {
            app.quit = originalQuit;
          }
        }
      }
      app.quit();
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
require(path.join(sourceApp, 'electron', 'main.cjs'));
