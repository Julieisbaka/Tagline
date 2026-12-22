const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tagline-profile-'));
  try {
    const result = spawnSync(require('electron'), [__filename], {
      env: { ...process.env, TAGLINE_PROFILE_ROOT: root },
      stdio: 'inherit',
      timeout: 60000,
    });
    if (result.error) {
      throw result.error;
    }
    process.exitCode = result.status ?? 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
  return;
}

const { app, dialog } = require('electron');
const root = process.env.TAGLINE_PROFILE_ROOT;
if (!root) {
  throw new Error('Run this test through Node or npm run test:smoke -- profile.');
}
const legacy = path.join(root, 'debate-vault');
const profile = path.join(root, 'Tagline');
const vault = path.join(root, 'vault');
const sampleParent = path.join(root, 'sample-parent');
fs.mkdirSync(vault, { recursive: true });
fs.mkdirSync(path.join(vault, '.tagline'), { recursive: true });
fs.writeFileSync(
  path.join(vault, '.tagline', 'vault.json'),
  JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
);
fs.mkdirSync(sampleParent, { recursive: true });
let dialogMode = 'sample';
let dialogCalls = 0;
dialog.showOpenDialog = async () => {
  dialogCalls++;
  if (dialogMode === 'cancel') {
    return { canceled: true, filePaths: [] };
  }
  if (dialogMode === 'error') {
    throw new Error('Vault picker failed');
  }
  return { canceled: false, filePaths: [sampleParent] };
};
fs.mkdirSync(path.join(legacy, 'semantic-search'), { recursive: true });
const config = JSON.stringify({ lastVault: vault, modelAutoload: false });
fs.writeFileSync(path.join(legacy, 'config.json'), config);
fs.writeFileSync(path.join(legacy, 'semantic-search', 'huggingface-token.bin'), 'old-profile-only');
app.setPath('appData', root);
app.setPath('userData', profile);

app.on('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', async () => {
    const js = (code) => win.webContents.executeJavaScript(code);
    const wait = require('./helpers/wait.cjs').rendererWait(js);
    try {
      assert.equal(await js('window.api.getLastVault()'), null);
      assert.equal(fs.existsSync(path.join(profile, 'config.json')), false);
      assert.equal(fs.existsSync(path.join(profile, 'semantic-search')), false);
      await wait(
        "JSON.parse(localStorage.getItem('tagline-settings'))?.syllablesPerMinute === 375"
      );
      await js(
        "localStorage.setItem('tagline-settings', JSON.stringify({ developerMode: true })); localStorage.setItem('debate-vault-settings', JSON.stringify({ wpm: 499, fontFamily: 'Legacy Font' }))"
      );
      await new Promise((resolve) => {
        win.webContents.once('did-finish-load', resolve);
        win.webContents.reload();
      });
      await wait(
        "JSON.parse(localStorage.getItem('tagline-settings'))?.syllablesPerMinute === 375"
      );
      const settings = await js("JSON.parse(localStorage.getItem('tagline-settings'))");
      assert.equal(settings.syllablesPerMinute, 375);
      assert.equal(settings.fontFamily, '');
      assert.equal(await js("JSON.parse(localStorage.getItem('debate-vault-settings')).wpm"), 499);
      await wait(
        "!!document.querySelector('.welcome') && !!document.querySelector('.onboarding-dialog')"
      );
      assert.equal(settings.internalFlags.hasSeenOnboarding, false);
      await js(
        "[...document.querySelectorAll('.onboarding-footer button')].find(button => button.textContent === 'Settings').click()"
      );
      await wait(
        "!!document.querySelector('[data-settings-panel=installation]:not([hidden]) .installation-settings')"
      );
      await js(
        "document.querySelector('.settings-backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))"
      );
      await wait("!!document.querySelector('.onboarding-dialog')");
      await js("document.querySelector('.onboarding-skip').click()");
      await wait("!document.querySelector('.onboarding-dialog')");
      assert.equal(
        await js(
          "JSON.parse(localStorage.getItem('tagline-settings')).internalFlags.hasSeenOnboarding"
        ),
        true
      );
      assert.equal(
        await js("!!document.querySelector('.welcome')"),
        true,
        'tour leaves vault choice to the user'
      );
      assert.equal(await js('window.api.getLastVault()'), null, 'tour never creates a vault');
      await js(
        "[...document.querySelectorAll('.welcome-actions button')].find(button => button.textContent === 'Settings').click()"
      );
      await wait(
        "!!document.querySelector('[data-settings-panel=installation]:not([hidden]) .installation-settings')"
      );
      assert.equal(
        await js(
          "!![...document.querySelectorAll('.installation-settings button')].find(button => button.textContent === 'Check for updates')"
        ),
        true
      );
      await js(
        "document.querySelector('.settings-backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))"
      );
      await wait("!document.querySelector('.settings-backdrop')");
      await new Promise((resolve) => {
        win.webContents.once('did-finish-load', resolve);
        win.webContents.reload();
      });
      await wait(
        "!!document.querySelector('.welcome') && !!localStorage.getItem('tagline-settings')"
      );
      assert.equal(
        await js("!!document.querySelector('.onboarding-dialog')"),
        false,
        'dismissal persists without a vault'
      );
      win.webContents.send('menu:command', 'openSettings');
      await wait("!!document.querySelector('[data-section=advanced]')");
      await js("document.querySelector('[data-section=advanced]').click()");
      await js(
        "[...document.querySelectorAll('.internal-flags button')].find(button => button.textContent.includes('Show onboarding again')).click()"
      );
      await wait(
        "JSON.parse(localStorage.getItem('tagline-settings')).internalFlags.hasSeenOnboarding === false"
      );
      await new Promise((resolve) => {
        win.webContents.once('did-finish-load', resolve);
        win.webContents.reload();
      });
      await wait("!!document.querySelector('.onboarding-dialog')");
      await js("document.querySelector('.onboarding-dialog .primary').click()");
      await js("document.querySelector('.onboarding-dialog .primary').click()");
      await wait(
        "document.querySelector('.onboarding-progress')?.textContent.includes('Step 3 of 3')"
      );
      assert.equal(await js("!!document.querySelector('.onboarding-actions')"), false);
      await js("document.querySelector('.onboarding-return').click()");
      await wait("!!document.querySelector('.onboarding-option-primary')");
      dialogMode = 'cancel';
      await js("document.querySelector('.onboarding-option-primary').click()");
      await wait("!document.querySelector('.onboarding-option-primary').disabled");
      assert.equal(dialogCalls, 1);
      assert.equal(
        await js(
          "JSON.parse(localStorage.getItem('tagline-settings')).internalFlags.hasSeenOnboarding"
        ),
        false,
        'cancelling the vault picker does not dismiss onboarding'
      );
      assert.equal(await js("!!document.querySelector('.onboarding-option-primary')"), true);
      dialogMode = 'error';
      await js("document.querySelector('.onboarding-option-primary').click()");
      await wait(
        "document.querySelector('.onboarding-dialog [role=alert]')?.textContent.includes('Vault picker failed')"
      );
      assert.equal(
        await js(
          "JSON.parse(localStorage.getItem('tagline-settings')).internalFlags.hasSeenOnboarding"
        ),
        false,
        'a picker failure remains visible without dismissing onboarding'
      );
      dialogMode = 'sample';
      await js(`[...document.querySelectorAll('.onboarding-vault-options button')]
        .find(button => button.textContent.includes('Create sample vault')).click()`);
      await wait('!!document.querySelector(\'.tree-item[title="Welcome.tagdoc"]\')');
      await wait(
        "document.querySelector('.onboarding-progress')?.textContent.includes('Step 2 of 3')"
      );
      assert.equal(
        fs.existsSync(path.join(sampleParent, 'Tagline Sample Vault', 'Welcome.tagdoc')),
        true,
        'sample-vault action from onboarding creates and opens the sample'
      );
      assert.equal(
        await js(
          "JSON.parse(localStorage.getItem('tagline-settings')).internalFlags.hasSeenOnboarding"
        ),
        false,
        'opening the sample continues onboarding'
      );
      await js("document.querySelector('.onboarding-dialog .primary').click()");
      await wait(
        "document.querySelector('.onboarding-progress')?.textContent.includes('Step 3 of 3')"
      );
      await js(
        "[...document.querySelectorAll('.onboarding-actions button')].find(button => button.textContent.includes('Create a note')).click()"
      );
      await wait("!document.querySelector('.onboarding-dialog')");
      await wait('!!document.querySelector(\'.tree-item[title="Untitled.tagdoc"]\')');
      assert.equal(
        await js(
          "JSON.parse(localStorage.getItem('tagline-settings')).internalFlags.hasSeenOnboarding"
        ),
        true
      );
      assert.equal(
        fs.existsSync(path.join(sampleParent, 'Tagline Sample Vault', 'Untitled.tagdoc')),
        true,
        'the onboarding shortcut creates a real note'
      );
      const replayToLastStep = async () => {
        win.webContents.send('menu:command', 'openSettings');
        await wait("!!document.querySelector('[data-section=advanced]')");
        await js("document.querySelector('[data-section=advanced]').click()");
        await js(
          "[...document.querySelectorAll('.internal-flags button')].find(button => button.textContent.includes('Show onboarding again')).click()"
        );
        await wait("!!document.querySelector('.onboarding-step-list button:last-child')");
        await js("document.querySelector('.onboarding-step-list button:last-child').click()");
        await wait("!!document.querySelector('.onboarding-actions')");
      };
      await replayToLastStep();
      await js(
        "[...document.querySelectorAll('.onboarding-actions button')].find(button => button.textContent.includes('Create a flow')).click()"
      );
      await wait('!!document.querySelector(\'.tree-item[title="Untitled Flow.flow"]\')');
      await replayToLastStep();
      await js(
        "[...document.querySelectorAll('.onboarding-actions button')].find(button => button.textContent.includes('Create a canvas')).click()"
      );
      await wait('!!document.querySelector(\'.tree-item[title="Untitled.canvas"]\')');
      assert.equal(
        fs.existsSync(path.join(sampleParent, 'Tagline Sample Vault', 'Untitled Flow.flow')),
        true,
        'the onboarding shortcut creates a real flow'
      );
      assert.equal(
        fs.existsSync(path.join(sampleParent, 'Tagline Sample Vault', 'Untitled.canvas')),
        true,
        'the onboarding shortcut creates a real canvas'
      );
      console.log(
        'PASS: legacy profiles stay untouched; first-run onboarding dismissal persists and sample-vault action works.'
      );
      app.exit(0);
    } catch (e) {
      console.error('FAIL:', e.stack || e);
      app.exit(1);
    }
  });
});
require('../electron/main.cjs');
