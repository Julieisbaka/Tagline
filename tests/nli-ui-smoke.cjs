// UI check for the on-demand Political DEBATE hypothesis dialog.
// Without TAGLINE_NLI_MODEL it verifies nothing loads automatically; with a converted
// ONNX folder it also loads the model and analyzes a note through the UI.
if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-nli-',
    rootEnv: 'TAGLINE_NLI_ROOT',
    timeout: 300000,
  });
  return;
}

const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { tagdoc, heading, paragraph, text } = require('./helpers/tagdoc.cjs');

(async () => {
  const root = process.env.TAGLINE_NLI_ROOT;
  if (!root) {
    throw new Error('Run through npm run test:smoke -- nli-ui.');
  }
  const model = process.env.TAGLINE_NLI_MODEL ? path.resolve(process.env.TAGLINE_NLI_MODEL) : null;
  const profile = path.join(root, 'profile');
  const vault = path.join(root, 'vault');
  await fs.mkdir(profile, { recursive: true });
  await fs.mkdir(vault);
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.writeFile(
    path.join(vault, 'Wage.tagdoc'),
    tagdoc([
      heading('Minimum wage aff'),
      {
        type: 'card',
        content: [
          heading('Minimum wage', 4),
          paragraph([
            text(
              'The senator argued that raising the minimum wage would lift millions of families out of poverty. She dismissed claims that it would cost jobs.',
              [{ type: 'highlight' }]
            ),
          ]),
        ],
      },
    ])
  );
  await fs.writeFile(
    path.join(profile, 'config.json'),
    JSON.stringify({
      lastVault: vault,
      modelAutoload: false,
      ...(model ? { nliModel: { folder: model } } : {}),
    })
  );
  app.setPath('userData', profile);

  app.on('browser-window-created', (_event, win) => {
    win.webContents.once('did-finish-load', async () => {
      win.webContents.on('console-message', (event) => {
        if (event.level === 'error') {
          console.error('Renderer:', event.message);
        }
      });
      const js = (code) =>
        win.webContents.executeJavaScript(code).catch((error) => {
          throw new Error(`${error.message}\nScript: ${code}`, { cause: error });
        });
      const wait = (code, tries = 100) =>
        require('./helpers/wait.cjs').rendererWait(js, {
          timeout: tries * 100,
          details: async () =>
            `\n${await js("document.querySelector('.hypothesis-dialog')?.innerText")}`,
        })(code);
      const button = (selector, text) =>
        js(`(() => {
        const item = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.trim().startsWith(${JSON.stringify(text)}));
        if (!item) throw new Error('Missing button: ' + ${JSON.stringify(text)});
        item.click();
      })()`);
      const command = async (label) => {
        const modifiers = [process.platform === 'darwin' ? 'meta' : 'control'];
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'P', modifiers });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'P', modifiers });
        await wait("!!document.querySelector('.palette')");
        await js(`(() => {
          const input = document.querySelector('.palette-input');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        })()`);
        await button('.palette-item span', label);
      };
      try {
        await wait("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await js(
          "window.addEventListener('error', event => console.error(event.error?.stack || event.message))"
        );
        await wait("document.querySelectorAll('.tree-item').length === 1");
        await js(`document.querySelector('.tree-item[title="Wage.tagdoc"]').click()`);
        await wait("!!document.querySelector('.note-actions')");
        const before = await js('window.api.nliStatus()');
        assert.equal(before.ready, false, 'Model is not loaded automatically');
        assert.equal(before.busy, false);
        await command('Test a hypothesis against this note (Political DEBATE)');
        await wait("!!document.querySelector('.hypothesis-dialog')");
        await wait("document.querySelector('.hypothesis-model')?.textContent.includes('not')");
        assert.equal(
          await js("document.querySelector('#hypothesis-run').disabled"),
          true,
          'Analyze requires a loaded model'
        );
        assert.equal(
          (await js('window.api.nliStatus()')).ready,
          false,
          'Opening the dialog does not load the model'
        );
        await js(`(() => {
          const el = document.querySelector('.hypothesis-input textarea');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'raising the minimum wage is good\\nraising the minimum wage is harmful');
          el.dispatchEvent(new Event('input', { bubbles: true }));
        })()`);
        await wait(
          "document.querySelector('.hypothesis-dialog').innerText.includes('The author of this text believes raising the minimum wage is good.')"
        );
        await assert.rejects(
          js("window.api.analyzeHypotheses({ premise: 'x', hypotheses: ['y'] })"),
          /Load the Political DEBATE model first/
        );
        if (model) {
          await button('.hypothesis-model button', 'Load model');
          await wait(
            "document.querySelector('.hypothesis-model')?.textContent.includes('loaded') && !document.querySelector('.hypothesis-model')?.textContent.includes('not loaded')",
            1200
          );
          await wait("!document.querySelector('#hypothesis-run').disabled");
          await js("document.querySelector('#hypothesis-run').click()");
          await wait("document.querySelectorAll('.hypothesis-result').length === 2", 1200);
          const scores = await js(
            "[...document.querySelectorAll('.hypothesis-result meter')].map(m => m.value)"
          );
          assert.ok(scores[0] > 0.5 && scores[1] < 0.5, `Stance scores ${scores}`);
          await button('.hypothesis-model button', 'Unload model');
          await wait('window.api.nliStatus().then(s => !s.ready)');
        } else {
          await button('.hypothesis-model button', 'Download and load');
          await wait("document.querySelector('.confirm-dialog')?.textContent.includes('650 MB')");
          await button('.confirm-dialog button', 'Cancel');
          await wait("!document.querySelector('.confirm-dialog')");
          assert.equal((await js('window.api.nliStatus()')).busy, false);
          assert.equal((await js('window.api.nliStatus()')).ready, false);
        }
        await button('.hypothesis-dialog button', 'Close');
        await command('Summarize current note');
        await wait("!!document.querySelector('.summary-dialog')");
        await wait(
          "[...document.querySelectorAll('.summary-dialog button')].some(el => el.textContent.startsWith('Download and load') && !el.disabled)"
        );
        await button('.summary-dialog button', 'Download and load');
        await wait("document.querySelector('.confirm-dialog')?.textContent.includes('334 MB')");
        await button('.confirm-dialog button', 'Cancel');
        assert.equal((await js('window.api.summaryStatus()')).ready, false);
        console.log(
          `PASS: on-demand hypothesis dialog${model ? ' with real model analysis' : ' (set TAGLINE_NLI_MODEL for inference)'}.`
        );
        app.exit(0);
      } catch (e) {
        console.error('FAIL:', e.stack || e);
        app.exit(1);
      }
    });
  });
  require('../electron/main.cjs');
})().catch((e) => {
  console.error(e);
  app.exit(1);
});
