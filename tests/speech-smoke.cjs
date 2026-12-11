if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-speech-',
    rootEnv: 'TAGLINE_SPEECH_ROOT',
  });
  return;
}

const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const root = process.env.TAGLINE_SPEECH_ROOT;
  const vault = path.join(root, 'vault');
  const profile = path.join(root, 'profile');
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.mkdir(profile);
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.writeFile(
    path.join(vault, 'Evidence.tagdoc'),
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
  await fs.writeFile(path.join(vault, 'Legacy.md'), '# Legacy\n');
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
        await js("document.querySelector('.onboarding-skip').click()");
        await wait('!!document.querySelector(\'.tree-item[title="Evidence.tagdoc"]\')');
        await js('document.querySelector(\'.tree-item[title="Evidence.tagdoc"]\').click()');
        await wait("!!document.querySelector('.visual-document')");
        assert.equal(
          await js('!!document.querySelector(\'[data-editor-action="send-card"]\')'),
          false
        );

        await js("document.querySelector('.ribbon-settings-button').click()");
        await wait("!!document.querySelector('.settings')");
        assert.equal(await js('!!document.querySelector(\'[data-setting="speechDoc"]\')'), false);
        assert.equal(
          await js('!!document.querySelector(\'[data-setting="warnDuplicateSend"]\')'),
          false
        );
        await js("document.querySelector('.settings-close').click()");

        await js('document.querySelector(\'.tree-item[title="Legacy.md"]\').click()');
        await wait("!!document.querySelector('.preview h1')");
        assert.equal(
          await js(
            '!!document.querySelector(\'.note-view [contenteditable=true], .note-view textarea, .note-view [aria-label="Editor mode"]\')'
          ),
          false
        );

        await js('document.querySelector(\'.panel-tabs [title="Timer"]\').click()');
        await wait("!!document.querySelector('.timer-controls .primary')");
        assert.equal(
          await js("document.querySelector('.timer-controls .primary').textContent"),
          'Start'
        );
        await js("document.querySelector('.timer-controls .primary').click()");
        await wait("document.querySelector('.timer-controls .primary').textContent === 'Pause'");
        await js("document.querySelector('.timer-controls .primary').click()");
        await wait("document.querySelector('.timer-controls .primary').textContent === 'Start'");
        console.log(
          'PASS: speech timer works; Markdown is read-only and speech-document controls are retired.'
        );
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../electron/main.cjs');
})();
