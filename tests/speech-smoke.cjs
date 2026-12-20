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
        content: [
          {
            type: 'card',
            content: [
              {
                type: 'citation',
                attrs: { author: 'Jones', year: '2021' },
                content: [{ type: 'text', text: 'Jones 2021' }],
              },
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Evidence', marks: [{ type: 'highlight' }] }],
              },
            ],
          },
        ],
      },
    })
  );
  await fs.writeFile(
    path.join(vault, 'Speech.tagdoc'),
    JSON.stringify({
      type: 'tagline-document',
      version: 1,
      metadata: { tags: ['speech'] },
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    })
  );
  await fs.writeFile(path.join(vault, 'Invalid.tagdoc'), '{ invalid JSON');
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
        await js(`(() => {
          const text = document.querySelector('.visual-document [data-tagline-card] p:last-child').firstChild;
          const range = document.createRange();
          range.setStart(text, 0);
          range.collapse(true);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.querySelector('.visual-document').focus();
        })()`);
        await js(`([...document.querySelectorAll('.note-actions button')].find(
          el => el.textContent.trim() === 'Send card to speech document'
        )).click()`);
        await wait('!!document.querySelector(\'[aria-label="Destination document"]\')');
        await js(`(() => {
          const select = document.querySelector('[aria-label="Destination document"]');
          select.value = 'Invalid.tagdoc';
          select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await js(
          'document.querySelector(\'[aria-label="Send card to speech document"] button[type=submit]\').click()'
        );
        await wait(
          '!!document.querySelector(\'[aria-label="Send card to speech document"] [role=alert]\')'
        );
        assert.equal(
          await fs.readFile(path.join(vault, 'Invalid.tagdoc'), 'utf8'),
          '{ invalid JSON'
        );
        await js(`(() => {
          const select = document.querySelector('[aria-label="Destination document"]');
          select.value = 'Speech.tagdoc';
          select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await js(
          'document.querySelector(\'[aria-label="Send card to speech document"] button[type=submit]\').click()'
        );
        await wait('!document.querySelector(\'[aria-label="Send card to speech document"]\')');
        await wait(
          "[...document.querySelectorAll('[role=status]')].some(el => el.textContent.includes('saving'))"
        );
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const speech = JSON.parse(await fs.readFile(path.join(vault, 'Speech.tagdoc'), 'utf8'));
        assert.deepEqual(speech.metadata.tags, ['speech']);
        assert.equal(speech.content.content.at(-2).content[0].attrs.target, 'Evidence.tagdoc');
        const card = speech.content.content.at(-1);
        assert.equal(card.type, 'card');
        assert.equal(card.content[0].attrs.author, 'Jones');
        assert.equal(card.content[1].content[0].marks[0].type, 'highlight');

        await js("document.querySelector('.ribbon-settings-button').click()");
        await wait("!!document.querySelector('.settings')");
        assert.equal(await js('!!document.querySelector(\'[data-setting="speechDoc"]\')'), false);
        assert.equal(
          await js('!!document.querySelector(\'[data-setting="warnDuplicateSend"]\')'),
          false
        );
        await js("document.querySelector('.settings-close').click()");

        await js('document.querySelector(\'.tree-item[title="Legacy.md"]\').click()');
        await wait(
          "document.querySelector('.note-view .preview')?.textContent.includes('# Legacy')"
        );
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
        await js(`(() => {
          window.timerWallClock = Date.now;
          window.timerClockOffset = 0;
          Date.now = () => window.timerWallClock() + window.timerClockOffset;
        })()`);
        try {
          for (let attempt = 0; attempt < 2; attempt++) {
            const before = await js(
              "window.timerBefore = document.querySelector('.timer-display').textContent"
            );
            await js("document.querySelector('.timer-controls .primary').click()");
            await wait(
              "document.querySelector('.timer-controls .primary').textContent === 'Pause'"
            );
            await js(
              'window.timerClockOffset = window.timerClockOffset === 0 ? 3_600_000 : -3_600_000'
            );
            await wait(
              "document.querySelector('.timer-display').textContent !== window.timerBefore"
            );
            await js("document.querySelector('.timer-controls .primary').click()");
            await wait(
              "document.querySelector('.timer-controls .primary').textContent === 'Start'"
            );
            const after = await js("document.querySelector('.timer-display').textContent");
            const seconds = (value) => {
              const [minutes, seconds] = value.split(':').map(Number);
              return minutes * 60 + seconds;
            };
            assert.ok(
              seconds(after) <= seconds(before) && seconds(after) >= seconds(before) - 5,
              `System-clock jump must not change the countdown: ${before} -> ${after}`
            );
          }
        } finally {
          await js(
            'Date.now = window.timerWallClock; delete window.timerWallClock; delete window.timerClockOffset; delete window.timerBefore'
          );
        }
        console.log(
          'PASS: structured speech-card transfer and timer work; Markdown remains read-only.'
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
