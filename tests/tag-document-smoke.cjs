if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-tagdoc-',
    rootEnv: 'TAGLINE_TAGDOC_ROOT',
  });
  return;
}

const { app, dialog, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { tagdoc, heading } = require('./helpers/tagdoc.cjs');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const root = process.env.TAGLINE_TAGDOC_ROOT;
  const vault = path.join(root, 'vault');
  const profile = path.join(root, 'profile');
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.mkdir(path.join(vault, 'Templates'));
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
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Original evidence' }] },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan A' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Hidden ' },
            { type: 'text', text: 'Visible', marks: [{ type: 'highlight' }] },
          ],
        },
      ],
    },
  };
  await fs.writeFile(path.join(vault, 'Evidence.tagdoc'), JSON.stringify(original));
  const colorMark = {
    type: 'googleDocsColor',
    attrs: {
      foregroundColor: { color: { rgbColor: { red: 0.5 } } },
      backgroundColor: { color: { rgbColor: { red: 1, blue: 1 } } },
    },
  };
  await fs.writeFile(
    path.join(vault, 'Colors.tagdoc'),
    JSON.stringify({
      type: 'tagline-document',
      version: 1,
      metadata: {},
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'quote', marks: [{ type: 'highlight' }, colorMark] }],
          },
        ],
      },
    })
  );
  const futureDocument = JSON.stringify({
    ...original,
    version: 99,
    futureField: true,
    content: {
      type: 'doc',
      content: [
        { type: 'futureNode' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Future evidence' }] },
      ],
    },
  });
  const futureFlow = JSON.stringify({
    version: 99,
    extra: 'retained',
    sheets: [{ name: 'Case', columns: ['1AC'], rows: [['Future argument']] }],
  });
  await fs.writeFile(path.join(vault, 'Future.tagdoc'), futureDocument);
  await fs.writeFile(path.join(vault, 'Future.flow'), futureFlow);
  await fs.writeFile(
    path.join(vault, 'Templates', 'Case.tagdoc'),
    JSON.stringify({
      type: 'tagline-document',
      version: 1,
      metadata: { topic: '{{title}}' },
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Template for {{title}}' }] },
        ],
      },
    })
  );
  await fs.writeFile(
    path.join(vault, 'Quote.tagdoc'),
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
                type: 'heading',
                attrs: { level: 4 },
                content: [{ type: 'text', text: 'Quote card' }],
              },
              {
                type: 'citation',
                attrs: { author: 'Jones', year: '2021', url: 'https://example.com' },
                content: [{ type: 'text', text: 'Jones 2021' }],
              },
              { type: 'paragraph', content: [{ type: 'text', text: 'These are evidence words.' }] },
            ],
          },
        ],
      },
    })
  );
  await fs.writeFile(path.join(vault, 'Other.tagdoc'), tagdoc([heading('Other')]));
  await fs.writeFile(
    path.join(vault, 'Round.flow'),
    JSON.stringify({
      version: 1,
      sheets: [{ name: 'Case', columns: ['1AC', '1NC'], rows: [['Claim', 'Answer']] }],
    })
  );
  await fs.writeFile(path.join(profile, 'config.json'), JSON.stringify({ lastVault: vault }));
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  app.getAppPath = () => path.resolve(__dirname, '..');
  app.on('browser-window-created', (_event, win) => {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const wc = win.webContents;
      const js = (code) =>
        wc.executeJavaScript(code).catch((error) => {
          throw new Error(`Renderer script failed: ${code}`, { cause: error });
        });
      const wait = require('./helpers/wait.cjs').rendererWait(js, { timeout: 10000 });
      try {
        await wait("!!document.querySelector('.onboarding-skip')");
        await js(`(async () => {
          const vault = await window.api.getLastVault();
          localStorage.setItem('tabs:' + vault.root, JSON.stringify({
            tabs: [{ id: 'restored', kind: 'file', path: 'Evidence.tagdoc' }],
            activeId: 'restored'
          }));
        })()`);
        await new Promise((resolve) => {
          wc.once('did-finish-load', resolve);
          wc.reload();
        });
        await wait("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await wait("!!document.querySelector('.visual-document p')");
        await js('document.querySelector(\'.tree-item[title="Colors.tagdoc"]\').click()');
        await wait("!!document.querySelector('.visual-document [data-tagline-google-docs-color]')");
        assert.equal(
          await js(`(() => {
            const span = document.querySelector('.visual-document [data-tagline-google-docs-color]');
            return span.getAttribute('style') === null &&
              getComputedStyle(span).color === getComputedStyle(span.parentElement).color;
          })()`),
          true
        );
        await js(`(() => {
          const span = document.querySelector('.visual-document [data-tagline-google-docs-color]');
          const range = document.createRange();
          range.setStart(span.firstChild, 2);
          range.collapse(true);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.querySelector('.visual-document').focus();
        })()`);
        await wc.insertText('X');
        await wait("document.querySelector('.visual-document')?.textContent.includes('quXote')");
        await delay(800);
        const editedColors = JSON.parse(
          await fs.readFile(path.join(vault, 'Colors.tagdoc'), 'utf8')
        );
        const editedText = editedColors.content.content[0].content[0];
        assert.equal(editedText.text, 'quXote');
        assert.deepEqual(
          editedText.marks.find((mark) => mark.type === 'googleDocsColor'),
          colorMark
        );
        await js('document.querySelector(\'.tree-item[title="Future.tagdoc"]\').click()');
        await wait(
          "!![...document.querySelectorAll('.editor-notice button')].find(button => button.textContent === 'Load anyway')"
        );
        await js(
          "[...document.querySelectorAll('.editor-notice button')].find(button => button.textContent === 'Load anyway').click()"
        );
        await wait(
          "document.querySelector('.visual-document')?.textContent.includes('Future evidence')"
        );
        assert.equal(await fs.readFile(path.join(vault, 'Future.tagdoc'), 'utf8'), futureDocument);
        await js("document.querySelector('.visual-document').focus()");
        await wc.insertText('Edited ');
        await wait("document.querySelector('.visual-document')?.textContent.includes('Edited')");
        await delay(800);
        const editedFuture = JSON.parse(
          await fs.readFile(path.join(vault, 'Future.tagdoc'), 'utf8')
        );
        assert.equal(editedFuture.version, 1);
        assert.match(JSON.stringify(editedFuture.content), /Edited/);
        await js('document.querySelector(\'.tree-item[title="Future.flow"]\').click()');
        await wait(
          "!![...document.querySelectorAll('.flow-error button')].find(button => button.textContent === 'Load anyway')"
        );
        await js(
          "[...document.querySelectorAll('.flow-error button')].find(button => button.textContent === 'Load anyway').click()"
        );
        await wait("document.querySelector('.flow-grid textarea')?.value === 'Future argument'");
        assert.equal(await fs.readFile(path.join(vault, 'Future.flow'), 'utf8'), futureFlow);
        await js("document.querySelector('.flow-add-row').click()");
        await delay(800);
        const editedFlow = JSON.parse(await fs.readFile(path.join(vault, 'Future.flow'), 'utf8'));
        assert.equal(editedFlow.version, 2);
        assert.equal(editedFlow.extra, 'retained');
        assert.equal(editedFlow.sheets[0].rows.length, 2);
        await wait('!!document.querySelector(\'.tree-item[title="Evidence.tagdoc"]\')');
        await js('document.querySelector(\'.tree-item[title="Evidence.tagdoc"]\').click()');
        await wait("!!document.querySelector('.visual-document p')");
        await wait("document.querySelector('.status-bar')?.textContent.includes('4 words')");
        await js(
          "Array.from(document.querySelectorAll('.note-actions button')).find(b => b.textContent === 'Split view').click()"
        );
        await wait(
          "document.querySelector('[aria-label=\"Live preview\"]')?.textContent.includes('Original evidence')"
        );
        await js(
          `document.querySelector('.note-splitter').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`
        );
        assert.equal(
          await js("document.querySelector('.note-splitter').getAttribute('aria-valuenow')"),
          '52'
        );
        await js("document.querySelector('.note-properties summary').click()");
        await js(`(() => {
          const input = document.querySelector('[aria-label="Property name"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'topic');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('.note-property-add button').click();
        })()`);
        await wait('!!document.querySelector(\'[aria-label="Value for topic"]\')');
        await js(`(() => {
          const input = document.querySelector('[aria-label="Value for topic"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'climate');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.parentElement.querySelector('button').click();
        })()`);
        await delay(800);
        assert.equal(
          JSON.parse(await fs.readFile(path.join(vault, 'Evidence.tagdoc'), 'utf8')).metadata.topic,
          'climate'
        );
        original.metadata.topic = 'climate';
        assert.equal(
          await js("document.querySelector('.note-properties').textContent.includes('YAML')"),
          false
        );
        await js(
          "Array.from(document.querySelectorAll('.note-actions button')).find(b => b.textContent === 'Split view').click()"
        );
        await js(`window.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'F', shiftKey: true, ctrlKey: ${process.platform !== 'darwin'},
          metaKey: ${process.platform === 'darwin'}, bubbles: true
        }))`);
        await wait("!!document.querySelector('.search .palette-input')");
        await js(`(() => {
          const input = document.querySelector('.search .palette-input');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Visible');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        })()`);
        await wait("document.querySelector('.search-line')?.textContent.includes('Visible')");
        await js("document.querySelector('.search-line').click()");
        await wait(`(() => {
          const node = window.getSelection()?.anchorNode;
          return (node?.nodeType === 1 ? node : node?.parentElement)
            ?.closest('p')?.textContent.includes('Visible');
        })()`);
        await js("document.querySelector('.panel-tabs [title=Outline]').click()");
        await wait("document.querySelector('.outline-item')?.textContent === 'Plan A'");
        await js("document.querySelector('.outline-item').click()");
        await wait(
          "window.getSelection()?.anchorNode?.parentElement?.closest('h2')?.textContent === 'Plan A'"
        );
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

        await js("document.querySelector('.visual-document').focus()");
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'F7' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'F7' });
        await wait('!!document.querySelector(".visual-document h4")');
        await js(`([...document.querySelectorAll('.note-actions button')].find(
          (button) => button.textContent.trim() === 'Insert card'
        )).click()`);
        await wait('!!document.querySelector(".visual-document [data-tagline-card]")');
        await wait("document.querySelector('.status-bar')?.textContent.includes('1 cards')");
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

        await js(`(() => {
          const cite = document.querySelector('.visual-document [data-tagline-citation]');
          const range = document.createRange();
          range.selectNodeContents(cite);
          range.collapse(true);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.querySelector('.visual-document').focus();
        })()`);
        await wait(`([...document.querySelectorAll('.note-actions button')].find(
          el => el.textContent.trim() === 'Edit citation fields'
        ))?.disabled === false`);
        await js(`([...document.querySelectorAll('.note-actions button')].find(
          el => el.textContent.trim() === 'Edit citation fields'
        )).click()`);
        await wait("!!document.querySelector('.citation-dialog input[name=author]')");
        await js("document.querySelector('.citation-dialog input[name=author]').focus()");
        await wc.insertText('Jones');
        await js("document.querySelector('.citation-dialog input[name=year]').focus()");
        await wc.insertText('2021');
        await js("document.querySelector('.citation-dialog button[type=submit]').click()");
        await wait("!document.querySelector('.citation-dialog')");
        await delay(800);
        const cited = JSON.parse(await fs.readFile(path.join(vault, 'Evidence.tagdoc'), 'utf8'));
        const citedNodes = [];
        const collectCites = (node) => {
          if (node.type === 'citation') {
            citedNodes.push(node);
          }
          node.content?.forEach(collectCites);
        };
        collectCites(cited.content);
        assert.equal(citedNodes[0].attrs.author, 'Jones');
        assert.equal(citedNodes[0].attrs.year, '2021');
        assert.match(citedNodes[0].content[0].text, /Jones 2021/);

        const primary = process.platform === 'darwin' ? 'meta' : 'control';
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'P', modifiers: [primary] });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'P', modifiers: [primary] });
        await wait(
          "[...document.querySelectorAll('.palette-item span')].some(el => el.textContent.trim() === 'Create citation')"
        );
        await js(`([...document.querySelectorAll('.palette-item span')].find(
          el => el.textContent.trim() === 'Create citation'
        )).click()`);
        await wait("!!document.querySelector('.citation-dialog input[name=author]')");
        await js("document.querySelector('.citation-dialog input[name=author]').focus()");
        await wc.insertText('Smith');
        await js("document.querySelector('.citation-dialog input[name=year]').focus()");
        await wc.insertText('2024');
        await js("document.querySelector('.citation-dialog input[name=title]').focus()");
        await wc.insertText('Source title');
        await js("document.querySelector('.citation-dialog button[type=submit]').click()");
        await wait("!document.querySelector('.citation-dialog')");
        await delay(800);
        const created = JSON.parse(await fs.readFile(path.join(vault, 'Evidence.tagdoc'), 'utf8'));
        const createdCites = [];
        const findCites = (node) => {
          if (node.type === 'citation') {
            createdCites.push(node);
          }
          node.content?.forEach(findCites);
        };
        findCites(created.content);
        const createdCitation = createdCites.find((node) => node.attrs.author === 'Smith');
        assert.equal(createdCitation?.attrs.year, '2024');
        assert.equal(createdCitation.attrs.title, 'Source title');
        assert.match(createdCitation.content[0].text, /Smith 2024, Source title/);

        ipcMain.removeHandler('evidence:quoteSource');
        ipcMain.handle('evidence:quoteSource', (_event, url) => ({
          text: 'Before. These are evidence words. After.',
          url,
        }));
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'P', modifiers: [primary] });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'P', modifiers: [primary] });
        await wait(
          "[...document.querySelectorAll('.palette-item span')].some(el => el.textContent.trim() === 'Quote verification: compare a card with its source')"
        );
        await js(`([...document.querySelectorAll('.palette-item span')].find(
          el => el.textContent.trim() === 'Quote verification: compare a card with its source'
        )).click()`);
        await wait("!!document.querySelector('.analysis-dialog select')");
        await js(`(() => {
          const select = document.querySelector('.analysis-dialog select');
          const option = [...select.options].find(el => el.textContent.includes('Quote.tagdoc'));
          if (!option) throw new Error('Structured quote card not found');
          select.value = option.value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        assert.equal(
          await js("document.querySelector('.analysis-dialog textarea').value"),
          'These are evidence words.'
        );
        assert.equal(
          await js("document.querySelector('.analysis-dialog input[type=url]').value"),
          'https://example.com'
        );
        await js("document.querySelector('.analysis-dialog button.primary').click()");
        await wait("!!document.querySelector('.quote-source mark')");
        assert.equal(
          await js("document.querySelector('.quote-source mark').textContent"),
          'These are evidence words'
        );
        await js(`([...document.querySelectorAll('.analysis-dialog button')].find(
          el => el.textContent.trim() === 'Close'
        )).click()`);

        await js("document.querySelector('.note-properties').open = true");
        await js('document.querySelector(\'[aria-label="Add a tag"]\').focus()');
        await wc.insertText('climate');
        await js("document.querySelector('.note-tag-add button').click()");
        await delay(800);
        const tagged = JSON.parse(await fs.readFile(path.join(vault, 'Evidence.tagdoc'), 'utf8'));
        assert.deepEqual(tagged.metadata.tags, ['policy', 'climate']);
        assert.deepEqual(tagged.content, created.content);

        const exportPath = path.join(root, 'exported.html');
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: exportPath });
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'P', modifiers: [primary] });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'P', modifiers: [primary] });
        await wait(
          "[...document.querySelectorAll('.palette-item span')].some(el => el.textContent.trim() === 'Export note')"
        );
        await js(`([...document.querySelectorAll('.palette-item span')].find(
          el => el.textContent.trim() === 'Export note'
        )).click()`);
        const exporter = await require('./helpers/wait.cjs').waitFor(
          async () => {
            for (const frame of win.webContents.mainFrame.framesInSubtree) {
              if (
                frame.url.endsWith('extension-webview.html') &&
                (await frame.executeJavaScript(
                  "document.body?.innerText.includes('Save HTML file') && !!document.querySelector('#export')"
                ))
              ) {
                return frame;
              }
            }
            return false;
          },
          { timeout: 5000, interval: 50, message: 'Importer export dialog did not open' }
        );
        await exporter.executeJavaScript("document.querySelector('#export').click()");
        for (
          let attempt = 0;
          attempt < 100 &&
          !(await exporter.executeJavaScript(
            "document.querySelector('#status').textContent.includes('Exported')"
          ));
          attempt++
        ) {
          await delay(50);
        }
        assert.ok(
          await exporter.executeJavaScript(
            "document.querySelector('#status').textContent.includes('Exported')"
          ),
          'Importer reports successful HTML export'
        );
        const exportedHtml = await fs.readFile(exportPath, 'utf8');
        assert.match(exportedHtml, /<strong>Original evidence<\/strong>/);
        assert.match(exportedHtml, /Source/);
        await js("document.querySelector('.extension-webview-dialog header button').click()");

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
        await js('document.querySelector(\'[aria-label="Show highlighted text only"]\').click()');
        await wait("!!document.querySelector('.highlighted-reading .visual-document mark')");
        assert.equal(
          await js(
            "getComputedStyle(document.querySelector('.highlighted-reading .visual-document p:has(mark)')).fontSize"
          ),
          '0px'
        );
        assert.notEqual(
          await js(
            "getComputedStyle(document.querySelector('.highlighted-reading .visual-document mark')).fontSize"
          ),
          '0px'
        );
        await js('document.querySelector(\'[aria-label="Show highlighted text only"]\').click()');
        await wait(
          "document.querySelector('[aria-label=\"Show highlighted text only\"]')?.getAttribute('aria-pressed') === 'false'"
        );
        await js('document.querySelector(\'[aria-label="Show highlighted text only"]\').focus()');
        const highlightModifiers = [process.platform === 'darwin' ? 'meta' : 'control', 'shift'];
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'H', modifiers: highlightModifiers });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'H', modifiers: highlightModifiers });
        await wait(
          "document.querySelector('[aria-label=\"Show highlighted text only\"]')?.getAttribute('aria-pressed') === 'true'"
        );
        await js('document.querySelector(\'[aria-label="Show highlighted text only"]\').click()');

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
        await js(`(() => {
          window.renameEvents = [];
          for (const name of ['focusin', 'focusout', 'input']) {
            document.addEventListener(name, (event) => {
              if (event.target.matches?.('[aria-label="Note title"]')) {
                window.renameEvents.push({name, value:event.target.value, connected:event.target.isConnected});
              }
            });
          }
          const title = document.querySelector('[aria-label="Note title"]');
          title.focus();
          title.select();
        })()`);
        await wait(`(() => {
          const title = document.querySelector('[aria-label="Note title"]');
          return document.activeElement === title && title.value === 'Untitled' &&
            title.selectionStart === 0 && title.selectionEnd === title.value.length;
        })()`);
        await wc.insertText('Renamed JSON');
        await wait(`(() => {
          const title = document.querySelector('[aria-label="Note title"]');
          return document.activeElement === title && title.value === 'Renamed JSON';
        })()`);
        await js('document.querySelector(\'[aria-label="Editor mode"]\').focus()');
        await require('./helpers/wait.cjs').waitFor(
          () =>
            js(
              '!!document.querySelector(\'.tree-item[title="Renamed JSON.tagdoc"]\') || !!document.querySelector(".note-header .error-text")'
            ),
          {
            message: 'Timed out waiting for JSON rename',
            details: async () =>
              JSON.stringify(
                await js(`({
              title: document.querySelector('[aria-label="Note title"]')?.value,
              disabled: document.querySelector('[aria-label="Note title"]')?.disabled,
              active: document.activeElement?.outerHTML?.slice(0, 400),
              events: window.renameEvents,
              tree: [...document.querySelectorAll('.tree-item')].map((item) => item.title),
              error: document.querySelector('.note-header .error-text')?.textContent,
              toast: document.querySelector('.toast')?.textContent
            })`)
              ),
          }
        );
        assert.equal(
          await js('document.querySelector(".note-header .error-text")?.textContent || ""'),
          ''
        );
        assert.equal(
          await js('!!document.querySelector(\'.tree-item[title="Renamed JSON.tagdoc"]\')'),
          true
        );
        await wait('document.querySelector(\'[aria-label="Note title"]\')?.disabled === false');
        assert.deepEqual(
          JSON.parse(await fs.readFile(path.join(vault, 'Renamed JSON.tagdoc'), 'utf8')),
          newNote
        );
        assert.equal(
          await fs.readFile(path.join(vault, 'Other.tagdoc'), 'utf8'),
          tagdoc([heading('Other')])
        );
        const choose = async (label) => {
          await wait(
            `!![...document.querySelectorAll('.palette-item')].find(el => el.textContent.includes(${JSON.stringify(label)}))`
          );
          await js(
            `([...document.querySelectorAll('.palette-item')].find(el => el.textContent.includes(${JSON.stringify(label)}))).click()`
          );
        };
        const command = async (label) => {
          await js(`window.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'p', ctrlKey: ${process.platform !== 'darwin'},
            metaKey: ${process.platform === 'darwin'}, bubbles: true
          }))`);
          await wait("!!document.querySelector('.palette-input')");
          await choose(label);
        };
        await command('Insert template at cursor');
        await choose('Case');
        await wait(
          "document.querySelector('.visual-document')?.textContent.includes('Template for Renamed JSON')"
        );
        await command('Apply template to current note');
        await choose('Case');
        await choose('Merge properties only');
        await wait("document.querySelector('.note-properties')?.textContent.includes('topic')");
        await command('Apply template to current note');
        await choose('Case');
        await choose('Merge properties and append');
        await wait(
          "(document.querySelector('.visual-document')?.textContent.match(/Template for Renamed JSON/g) || []).length === 2"
        );
        await command('Apply template to current note');
        await choose('Case');
        await choose('Merge properties and replace');
        await wait(
          "document.querySelector('.visual-document')?.textContent === 'Template for Renamed JSON'"
        );
        await command('Create new note from template');
        await choose('Case');
        await wait("!!document.querySelector('.dialog input')");
        await js(`(() => {
          const input = document.querySelector('.dialog input');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Template Result');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('.dialog button.primary').click();
        })()`);
        await choose('Vault root');
        await wait(
          "document.querySelector('.tab.active')?.getAttribute('title') === 'Template Result.tagdoc'"
        );
        const templateResult = JSON.parse(
          await fs.readFile(path.join(vault, 'Template Result.tagdoc'), 'utf8')
        );
        assert.equal(templateResult.metadata.topic, 'Template Result');
        assert.equal(
          templateResult.content.content[0].content[0].text,
          'Template for Template Result'
        );
        await js('document.querySelector(\'.tree-item[title="Round.flow"]\').click()');
        await wait('!!document.querySelector(\'[aria-label="Flow mode"]\')');
        await js(`(() => {
          const select = document.querySelector('[aria-label="Flow mode"]');
          select.value = 'source';
          select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await wait('!!document.querySelector(\'.cm-content[contenteditable="true"]\')');
        await js(`(() => {
          const select = document.querySelector('[aria-label="Flow mode"]');
          select.value = 'visual';
          select.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await wait("document.querySelector('.flow-grid')?.textContent.includes('Claim')");
        await js(`(() => {
          const title = document.querySelector('[aria-label="Note title"]');
          title.focus();
          title.select();
        })()`);
        await wait(`(() => {
          const title = document.querySelector('[aria-label="Note title"]');
          return document.activeElement === title && title.value === 'Round' &&
            title.selectionStart === 0 && title.selectionEnd === title.value.length;
        })()`);
        await wc.insertText('Round renamed');
        await wait(`(() => {
          const title = document.querySelector('[aria-label="Note title"]');
          return document.activeElement === title && title.value === 'Round renamed';
        })()`);
        await js('document.querySelector(\'[aria-label="Flow mode"]\').focus()');
        await require('./helpers/wait.cjs').waitFor(
          () =>
            js(
              '!!document.querySelector(\'.tree-item[title="Round renamed.flow"]\') || !!document.querySelector(".note-header .error-text")'
            ),
          {
            message: 'Timed out waiting for Flow rename',
            details: async () =>
              JSON.stringify(
                await js(`({
                  title: document.querySelector('[aria-label="Note title"]')?.value,
                  disabled: document.querySelector('[aria-label="Note title"]')?.disabled,
                  active: document.activeElement?.outerHTML?.slice(0, 400),
                  tree: [...document.querySelectorAll('.tree-item')].map((item) => item.title),
                  error: document.querySelector('.note-header .error-text')?.textContent,
                  toast: document.querySelector('.toast')?.textContent
                })`)
              ),
          }
        );
        assert.equal(
          await js('document.querySelector(".note-header .error-text")?.textContent || ""'),
          ''
        );
        assert.equal(
          await js('!!document.querySelector(\'.tree-item[title="Round renamed.flow"]\')'),
          true
        );
        assert.equal(
          await js('document.querySelector(\'[aria-label="Note title"]\').disabled'),
          false
        );
        assert.equal(
          JSON.parse(await fs.readFile(path.join(vault, 'Round renamed.flow'), 'utf8')).sheets[0]
            .rows[0][0],
          'Claim'
        );
        console.log('PASS: JSON editing, templates, Flow modes and rename.');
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
