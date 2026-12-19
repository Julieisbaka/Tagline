const { app, clipboard } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { tagdoc, heading, paragraph, text, wikiLink } = require('./helpers/tagdoc.cjs');

const fixture = tagdoc(
  [
    heading('Test Pocket'),
    {
      type: 'card',
      content: [
        heading('First card', 4),
        paragraph([
          text('Evidence with '),
          text('highlight', [{ type: 'highlight' }]),
          text(' and '),
          text('underlining', [{ type: 'underline' }]),
          text('.'),
        ]),
        paragraph([wikiLink('Other.tagdoc', { heading: 'Section', alias: 'Alias' })]),
      ],
    },
    {
      type: 'card',
      content: [heading('Second card', 4), paragraph('Evidence for the next card.')],
    },
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: ['Side', 'Speech'].map((value) => ({
            type: 'tableHeader',
            content: [paragraph(value)],
          })),
        },
        {
          type: 'tableRow',
          content: ['Aff', '1AC'].map((value) => ({
            type: 'tableCell',
            content: [paragraph(value)],
          })),
        },
      ],
    },
    paragraph([text('FindAlpha', [{ type: 'bold' }]), text(' findalpha findalphabet FindAlpha.')]),
  ],
  { tags: ['aff', 'blocks'] }
);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const textNodes = (node, result = []) => {
  if (node?.type === 'text') {
    result.push(node);
  }
  node?.content?.forEach((child) => textNodes(child, result));
  return result;
};

(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-electron-test-'));
  const vault = path.join(temp, 'vault');
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.writeFile(path.join(vault, 'Cards.tagdoc'), fixture);
  await fs.writeFile(
    path.join(vault, 'Other.tagdoc'),
    tagdoc([heading('Other'), heading('Section', 2), paragraph('Other evidence.')])
  );
  await fs.writeFile(
    path.join(vault, 'Plain.tagdoc'),
    tagdoc([heading('Plain'), paragraph('Start.')])
  );
  await fs.writeFile(
    path.join(vault, 'Frontmatter.tagdoc'),
    tagdoc([heading('Note'), paragraph('Body')], { title: 'Keep Me' })
  );
  await fs.writeFile(
    path.join(vault, 'Grid.tagdoc'),
    tagdoc(
      [
        heading('Grid'),
        paragraph(
          'Wind and solar energy require upgrades to the electric power grid and transmission lines.'
        ),
      ],
      { tags: ['aff'] }
    )
  );
  await fs.writeFile(
    path.join(vault, 'Food.tagdoc'),
    tagdoc([heading('Food'), paragraph('A recipe for chocolate brownies with flour and butter.')], {
      tags: ['neg'],
    })
  );
  const userData = path.join(temp, 'userData');
  await fs.mkdir(userData);
  await fs.writeFile(path.join(userData, 'config.json'), JSON.stringify({ lastVault: vault }));
  if (process.env.TAGLINE_MODEL_CACHE) {
    await fs.cp(
      path.join(process.env.TAGLINE_MODEL_CACHE, 'models'),
      path.join(userData, 'semantic-search', 'models'),
      { recursive: true }
    );
  }
  app.setPath('userData', userData);
  app.getAppPath = () => path.resolve(__dirname, '..');
  app.on('browser-window-created', (_event, win) => {
    win.webContents.once('did-finish-load', async () => {
      const wc = win.webContents;
      const errors = [];
      wc.on('console-message', (event) => {
        if (event.level === 'error') {
          errors.push(event.message);
          console.error('RENDERER', event.message);
        }
      });
      const js = (source) => wc.executeJavaScript(source);
      const waitFor = require('./helpers/wait.cjs').rendererWait(js);
      const click = (selector, label) =>
        js(`(() => {
          const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
            .find(item => item.textContent.trim() === ${JSON.stringify(label)});
          if (!el) throw new Error('Missing ${label}');
          el.click();
        })()`);
      const mode = async (value) => {
        await js(`(() => {
          const select = document.querySelector('[aria-label="Editor mode"]');
          select.value = ${JSON.stringify(value)};
          select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await delay(150);
      };
      const inputValue = (selector, value) =>
        js(`(() => {
          const input = document.querySelector(${JSON.stringify(selector)});
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
          input.dispatchEvent(new Event('input', { bubbles: true }));
        })()`);
      try {
        await waitFor("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await waitFor('document.querySelectorAll(".tree-item").length === 6');
        await click('.tree-item', 'Cards');
        await waitFor("!!document.querySelector('.visual-document')");
        assert.equal(await fs.readFile(path.join(vault, 'Cards.tagdoc'), 'utf8'), fixture);
        assert.equal(await js("document.querySelectorAll('.visual-document h4').length"), 2);
        assert.equal(await js("document.querySelectorAll('.visual-document table').length"), 1);
        assert.equal(await js("document.querySelector('[data-wiki-link]').textContent"), 'Alias');

        await js(`(() => {
          const editor = document.querySelector('.visual-document').editor;
          editor.commands.insertContentAt(editor.state.doc.content.size, '<p>Added visually.</p>');
        })()`);
        await waitFor(
          "window.api.read('Cards.tagdoc').then(text => text.includes('Added visually.'))"
        );
        await js(`(() => {
          const editor = document.querySelector('.visual-document').editor;
          editor.state.doc.descendants((node, pos) => {
            if (node.text === 'Added visually.') {
              editor.commands.setTextSelection({ from: pos, to: pos + node.text.length });
            }
          });
        })()`);
        await click('.visual-toolbar button', 'Highlight');
        await waitFor(
          "[...document.querySelectorAll('.visual-document mark')].some(mark => mark.textContent === 'Added visually.')"
        );
        await waitFor(`window.api.read('Cards.tagdoc').then(text => {
          const visit = node => node?.type === 'text' && node.text === 'Added visually.'
            ? node.marks?.some(mark => mark.type === 'highlight')
            : node.content?.some(visit);
          return visit(JSON.parse(text).content);
        })`);
        const saved = JSON.parse(await fs.readFile(path.join(vault, 'Cards.tagdoc'), 'utf8'));
        const added = textNodes(saved.content).find((node) => node.text === 'Added visually.');
        assert.ok(added?.marks.some((mark) => mark.type === 'highlight'));
        assert.deepEqual(saved.metadata.tags, ['aff', 'blocks']);

        await click('.visual-toolbar button', 'Find and replace');
        await inputValue('[aria-label="Find text"]', 'findalpha');
        await waitFor(
          "document.querySelector('.visual-find [role=status]').textContent === '1 of 4'"
        );
        const beforeSearch = await fs.readFile(path.join(vault, 'Cards.tagdoc'), 'utf8');
        await inputValue('[aria-label="Replace with"]', 'Updated');
        await click('.visual-find button', 'Replace');
        await waitFor("window.api.read('Cards.tagdoc').then(text => text.includes('Updated'))");
        const beforeReplaceAll = await js(
          "JSON.stringify(document.querySelector('.visual-document').editor.getJSON())"
        );
        await click('.visual-find button', 'Replace all');
        await waitFor(
          "document.querySelector('.visual-find [role=status]').textContent === '0 of 0'"
        );
        assert.equal(
          await js(
            "document.querySelector('.visual-document').textContent.match(/Updated/g).length"
          ),
          4
        );
        await js("document.querySelector('.visual-document').editor.commands.undo()");
        await waitFor(
          `JSON.stringify(document.querySelector('.visual-document').editor.getJSON()) === ${JSON.stringify(beforeReplaceAll)}`
        );
        await click('.visual-find button', 'Close find');
        assert.notEqual(await fs.readFile(path.join(vault, 'Cards.tagdoc'), 'utf8'), beforeSearch);

        await mode('edit');
        await waitFor(
          '!!document.querySelector(\'.cm-content[aria-label="Tagline document JSON source"]\')'
        );
        assert.ok(
          await js("document.querySelector('.cm-content').textContent.includes('tagline-document')")
        );
        const persistedSource = await fs.readFile(path.join(vault, 'Cards.tagdoc'), 'utf8');
        assert.doesNotThrow(() => JSON.parse(persistedSource));
        await mode('visual');
        await waitFor("!!document.querySelector('.visual-document')");

        await click('.tree-item', 'Frontmatter');
        await waitFor("!!document.querySelector('.note-properties')");
        assert.deepEqual(
          JSON.parse(await fs.readFile(path.join(vault, 'Frontmatter.tagdoc'), 'utf8')).metadata,
          { title: 'Keep Me' }
        );
        assert.match(await js("document.querySelector('.note-properties').textContent"), /title/);

        await click('.tree-item', 'Plain');
        await waitFor("!!document.querySelector('.visual-document')");
        await clipboard.writeText('Clipboard evidence');
        await js(`(() => {
          const editor = document.querySelector('.visual-document').editor;
          editor.commands.setTextSelection(editor.state.doc.content.size - 1);
          editor.commands.focus();
        })()`);
        await waitFor("!!document.activeElement.closest('.visual-document')");
        wc.paste();
        await waitFor(
          "window.api.read('Plain.tagdoc').then(text => text.includes('Clipboard evidence'))"
        );
        const pasted = JSON.parse(await fs.readFile(path.join(vault, 'Plain.tagdoc'), 'utf8'));
        assert.match(JSON.stringify(pasted.content), /Clipboard evidence/);

        await js("window.api.saveHfToken('hf_DebateTestToken123')");
        const status = await js('window.api.embeddingStatus()');
        assert.equal(status.tokenConfigured, true);
        assert.equal('token' in status, false);
        const encrypted = await fs.readFile(
          path.join(userData, 'semantic-search', 'huggingface-token.bin')
        );
        assert.equal(encrypted.includes(Buffer.from('hf_DebateTestToken123')), false);
        await js("window.api.saveHfToken('')");

        if (process.env.TAGLINE_MODEL_CACHE) {
          const results = await js(`window.api.semanticSearch({
            query: 'clean electricity and transmission infrastructure',
            documents: {
              'Grid.tagdoc': 'Renewable wind and solar energy need electric grid upgrades.',
              'Food.tagdoc': 'A recipe for chocolate brownies with flour and butter.'
            }
          })`);
          assert.equal(results[0].path, 'Grid.tagdoc');
          assert.ok(results[0].score > results[1].score + 0.2);
        }
        assert.deepEqual(errors, []);
        console.log(
          'PASS: TagDoc editing, find/replace, JSON source, clipboard, and encrypted-token integration.'
        );
      } catch (error) {
        console.error('Renderer errors:', errors);
        console.error(
          'UI STATE',
          await js(
            "({tab: document.querySelector('.tab.active')?.textContent, mode: document.querySelector('[aria-label=\"Editor mode\"]')?.value, text: document.body.innerText.slice(-500)})"
          )
        );
        console.error(error);
        process.exitCode = 1;
      } finally {
        await fs.rm(path.join(temp, 'vault'), { recursive: true, force: true });
        await fs.rm(path.join(userData, 'semantic-search'), { recursive: true, force: true });
        app.exit(process.exitCode || 0);
      }
    });
  });
  require('../electron/main.cjs');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
  app.quit();
});
