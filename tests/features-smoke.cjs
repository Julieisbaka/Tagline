const { app, dialog, Menu } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { docx } = require('./helpers/import-fixtures.cjs');
const { tagdoc, heading, paragraph, text, wikiLink } = require('./helpers/tagdoc.cjs');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'debate-features-'));
  const vault = path.join(temp, 'vault');
  const userData = path.join(temp, 'userData');
  await fs.mkdir(vault);
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.mkdir(userData);
  const source = tagdoc(
    [
      heading('Cards'),
      {
        type: 'card',
        content: [
          heading('Evidence', 4),
          {
            type: 'citation',
            attrs: { author: 'Author' },
            content: [text('Author')],
          },
          paragraph([
            text('Warrant', [{ type: 'bold' }, { type: 'underline' }]),
            text(' and '),
            text('read this', [{ type: 'highlight' }]),
            text('. '),
            wikiLink('Other'),
          ]),
        ],
      },
    ],
    { title: 'Cards' }
  );
  const changedDocument = JSON.parse(source);
  changedDocument.content.content[1].content[2].content[2].text = 'Changed in source.';
  const changedSource = JSON.stringify(changedDocument, null, 2);
  const flow = {
    version: 1,
    sheets: [
      {
        name: 'Case',
        columns: ['1AC', '1NC', '2AC', 'Block'],
        rows: [['Argument', 'Reply', '', '']],
      },
    ],
  };
  await fs.writeFile(path.join(vault, 'Cards.tagdoc'), source);
  await fs.writeFile(
    path.join(vault, 'Other.tagdoc'),
    tagdoc([heading('Safe <script>window.injected = true</script> Heading')])
  );
  await fs.writeFile(path.join(vault, 'Round.flow'), JSON.stringify(flow));
  await fs.writeFile(
    path.join(vault, 'Map.canvas'),
    JSON.stringify({
      nodes: [
        { id: 'claim', type: 'text', x: 40, y: 40, width: 260, height: 180, text: 'Claim' },
        {
          id: 'evidence',
          type: 'file',
          x: 380,
          y: 40,
          width: 260,
          height: 180,
          file: 'Cards.tagdoc',
        },
      ],
      edges: [
        {
          id: 'support',
          fromNode: 'claim',
          toNode: 'evidence',
          fromSide: 'right',
          toSide: 'left',
          label: 'supports',
        },
      ],
    })
  );
  await fs.writeFile(path.join(userData, 'config.json'), JSON.stringify({ lastVault: vault }));
  app.setPath('userData', userData);
  app.getAppPath = () => path.resolve(__dirname, '..');
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(temp, 'note.html') });
  dialog.showMessageBox = async () => ({ response: 0 });
  const original = path.join(temp, 'Source.docx');
  await fs.writeFile(original, 'untouched source');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [original] });
  const nativeMenus = [];
  const buildMenu = Menu.buildFromTemplate.bind(Menu);
  Menu.buildFromTemplate = (template) => {
    const menu = buildMenu(template);
    menu.popup = () => nativeMenus.push(template.map((item) => item.role));
    return menu;
  };

  app.on('browser-window-created', (_event, win) => {
    win.webContents.once('did-finish-load', async () => {
      const wc = win.webContents;
      const errors = [];
      wc.on('console-message', (e) => {
        if (e.level === 'error') {
          errors.push(e.message);
        }
      });
      const js = (s) =>
        wc.executeJavaScript(s).catch((error) => {
          console.error('Renderer script failed:', s, error);
          throw error;
        });
      const wait = require('./helpers/wait.cjs').rendererWait((code) => wc.executeJavaScript(code));
      const click = async (selector, text) => {
        const target = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim() === ${JSON.stringify(text)})`;
        await wait(`!!(${target})`);
        return js(`(${target}).click()`);
      };
      const primary = process.platform === 'darwin' ? 'meta' : 'control';
      const key = async (keyCode, modifiers = []) => {
        wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
        wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
        await delay(100);
      };
      const select = async (selector, value) => {
        await js(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
          el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await delay(150);
      };
      const check = async (selector, value, key) => {
        await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
        await wait(
          `JSON.parse(localStorage.getItem('tagline-settings')).${key} === ${JSON.stringify(value)}`
        );
        await wait(
          `document.querySelector(${JSON.stringify(selector)}).checked === ${JSON.stringify(value)}`
        );
      };
      const settings = async () => {
        await js("document.querySelector('.ribbon button:last-child').click()");
        await wait("!!document.querySelector('.settings')");
      };
      const extensionFrame = async (label) => {
        for (let attempt = 0; attempt < 100; attempt++) {
          for (const frame of win.webContents.mainFrame.framesInSubtree) {
            if (
              frame.url.endsWith('extension-webview.html') &&
              (await frame.executeJavaScript('document.body.innerText')).includes(label)
            ) {
              return frame;
            }
          }
          await delay(50);
        }
        throw new Error(`Missing Importer frame containing: ${label}`);
      };
      const waitFrame = async (frame, expression) => {
        for (let attempt = 0; attempt < 100; attempt++) {
          if (await frame.executeJavaScript(expression)) {
            return;
          }
          await delay(50);
        }
        throw new Error(`Timed out in Importer frame: ${expression}`);
      };
      try {
        await wait("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await wait("document.querySelectorAll('.tree-item').length === 4");
        await js(`([...document.querySelectorAll('.tree-item')].find(item => item.textContent.trim() === 'Cards'))
          .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))`);
        await click('[role=menuitem]', 'Pin note');
        await wait("document.querySelector('.pinned-note-open')?.textContent.trim() === 'Cards'");
        await wait("window.api.readPins().then(pins => pins.favorites.includes('Cards.tagdoc'))");
        assert.deepEqual(
          JSON.parse(await fs.readFile(path.join(vault, '.tagline', 'pins.json'), 'utf8'))
            .favorites,
          ['Cards.tagdoc'],
          'Pinned notes are stored in the vault pins file'
        );
        await js("document.querySelector('.pinned-note-remove').click()");
        await wait("!document.querySelector('.pinned-note-open')");
        await js(`([...document.querySelectorAll('.tree-item')].find(item => item.textContent.trim() === 'Cards'))
          .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))`);
        await click('[role=menuitem]', 'Pin note');
        assert.equal(
          await js(
            'document.querySelectorAll(\'[title="Settings (Ctrl+,)"], [title="Settings"]\').length'
          ),
          1
        );
        await click('.tree-item', 'Other');
        await select('[aria-label="Editor mode"]', 'read');
        await wait(
          "document.querySelector('.visual-document')?.textContent.includes('Safe <script>')"
        );
        assert.equal(await js('window.injected'), undefined);
        await click('.tree-item', 'Cards');
        await select('[aria-label="Editor mode"]', 'visual');
        await wait("!!document.querySelector('.visual-document')");
        await click('.tree-item', 'Map');
        await wait(
          "document.querySelectorAll('.canvas-node').length === 2 && document.querySelectorAll('.canvas-edge-line').length === 1"
        );
        await click('button', 'Add text');
        await wait("document.querySelectorAll('.canvas-node').length === 3");
        await select('.canvas-view select', 'source');
        await wait("!!document.querySelector('.canvas-json-editor .cm-content')");
        assert.match(
          await js("document.querySelector('.canvas-json-editor .cm-content').textContent"),
          /fromNode/
        );
        await select('.canvas-view select', 'visual');
        await wait("document.querySelectorAll('.canvas-node').length === 3");
        await click('button', 'Connect nodes');
        await js('document.querySelector(\'[data-node-id="claim"]\').click()');
        await js('document.querySelector(\'[data-node-id="evidence"]\').click()');
        await wait("document.querySelectorAll('.canvas-edge-line').length === 2");
        await click('.tree-item', 'Round');
        await wait("!!document.querySelector('.flow-grid textarea')");
        assert.equal(
          await js("document.querySelector('.flow-grid textarea').getAttribute('spellcheck')"),
          'true'
        );
        assert.equal(
          await js("document.querySelector('.flow-grid th input').getAttribute('spellcheck')"),
          'true'
        );
        await js("document.querySelector('.flow-grid textarea').focus()");
        const previewPoint = await js(`(() => {
          const rect = document.querySelector('[data-row="0"][data-column="2"]').getBoundingClientRect();
          return { x: Math.floor(rect.left + rect.width / 2), y: Math.floor(rect.top + rect.height / 2) };
        })()`);
        wc.sendInputEvent({
          type: 'mouseDown',
          x: previewPoint.x,
          y: previewPoint.y,
          button: 'left',
          clickCount: 1,
        });
        wc.sendInputEvent({
          type: 'mouseUp',
          x: previewPoint.x,
          y: previewPoint.y,
          button: 'left',
          clickCount: 1,
        });
        await wait(
          "document.activeElement?.matches('.flow-grid textarea') && document.activeElement.dataset.column === '2'"
        );
        await wc.insertText('editable');
        await wait("document.activeElement?.value === 'editable'");
        assert.equal(
          await js(
            "!![...document.querySelectorAll('.flow-footer button')].find(button => button.textContent.includes('Copy cells'))"
          ),
          false,
          'Selected cells do not show a redundant copy button'
        );
        assert.equal(
          await js("document.querySelector('.flow-footer').textContent.includes('Not assigned')"),
          false,
          'Unassigned shortcuts do not add footer clutter'
        );
        assert.equal(
          await js("getComputedStyle(document.querySelector('.flow-sheet-tab.active')).boxShadow"),
          'none'
        );
        const flowRect = await js(`(() => {
          const grid = document.querySelector('.flow-grid').getBoundingClientRect();
          const wrap = document.querySelector('.flow-grid-wrap').getBoundingClientRect();
          const last = document.querySelector('.flow-grid .flow-actions').getBoundingClientRect();
          return { grid: grid.width, wrap: wrap.width, lastRight: last.right, wrapRight: wrap.right };
        })()`);
        assert.ok(
          flowRect.lastRight <= flowRect.wrapRight + 1,
          'Flow row actions should remain visible'
        );
        const addKey = async (row, col) => {
          await js(`document.querySelector('[data-row="${row}"][data-column="${col}"]').focus()`);
          await key('Enter', [primary]);
        };
        await addKey(0, 1);
        await wait(
          "document.activeElement?.matches('.flow-grid textarea') && document.activeElement?.dataset?.row === '1' && document.activeElement?.dataset?.column === '1'"
        );
        assert.deepEqual(
          await js(
            '({ row: document.activeElement.dataset.row, column: document.activeElement.dataset.column, editing: document.activeElement.matches(".flow-grid textarea") })'
          ),
          { row: '1', column: '1', editing: true },
          'Ctrl+Enter adds a row and focuses its new cell as an editable textarea'
        );
        assert.equal(await js("document.querySelectorAll('.flow-grid tbody tr').length"), 2);
        await key('Tab');
        await wait("document.activeElement?.dataset?.column === '2'");
        await settings();
        await js("document.querySelector('[data-section=editors]').click()");
        await check('[data-setting=flowSpellcheck]', false, 'flowSpellcheck');
        await click('.settings button', 'Done');
        await js('document.querySelector(\'[data-row="0"][data-column="1"]\').focus()');
        await key('Enter', [primary]);
        await wait(
          "document.querySelector('.flow-grid textarea')?.getAttribute('spellcheck') === 'false'"
        );
        assert.equal(
          await js("document.querySelector('.flow-grid th input').getAttribute('spellcheck')"),
          'false'
        );
        await settings();
        await js("document.querySelector('[data-section=editors]').click()");
        await check('[data-setting=flowSpellcheck]', true, 'flowSpellcheck');
        await click('.settings button', 'Done');
        await js('document.querySelector(\'[data-row="0"][data-column="1"]\').focus()');
        await key('Enter', [primary]);
        await wait(
          "document.querySelector('.flow-grid textarea')?.getAttribute('spellcheck') === 'true'"
        );
        assert.equal(
          await js("document.querySelector('.flow-grid th input').getAttribute('spellcheck')"),
          'true'
        );
        await settings();
        await js("document.querySelector('[data-section=editors]').click()");
        await js('document.querySelector(\'[data-setting="focusNewFlowRow"]\').click()');
        await js("document.querySelector('[data-section=editors]').click()");
        await check('[data-setting=sourceLineNumbers]', true, 'sourceLineNumbers');
        await check('[data-setting=sourceActiveLine]', true, 'sourceActiveLine');
        await check('[data-setting=sourceLineWrapping]', false, 'sourceLineWrapping');
        await click('.settings button', 'Done');
        await js('document.querySelector(\'[data-row="0"][data-column="0"]\').focus()');
        await key('Enter', [primary]);
        await key('Enter', [primary]);
        await wait("document.querySelectorAll('.flow-grid tbody tr').length === 6");
        assert.equal(
          await js("document.querySelectorAll('.flow-grid tbody tr').length"),
          6,
          'Ctrl+Enter keeps adding rows even when focusNewFlowRow is disabled'
        );
        await settings();
        await click('.settings-sidebar button', 'Keyboard shortcuts');
        await js(
          "document.querySelector('[data-binding=flow-next-cell]').focus(); document.querySelector('[data-binding=flow-next-cell]').click()"
        );
        await key('K', [primary, 'alt']);
        await wait(
          "JSON.parse(localStorage.getItem('tagline-settings')).keybindings['flow-next-cell'] === 'Mod+Alt+K'"
        );
        await click('.settings button', 'Done');
        const nextCellShortcut = process.platform === 'darwin' ? 'Cmd+Alt+K' : 'Ctrl+Alt+K';
        await wait(
          `document.querySelector('.flow-footer').textContent.includes(${JSON.stringify(nextCellShortcut)})`
        );
        await js('document.querySelector(\'[data-row="1"][data-column="0"]\').focus()');
        await key('K', [primary, 'alt']);
        assert.equal(
          await js('document.activeElement.dataset.column'),
          '1',
          'Custom cell navigation shortcuts work'
        );
        await select('[aria-label="Flow mode"]', 'source');
        await wait("!!document.querySelector('.canvas-json-editor .cm-content')");
        assert.equal(
          await js(
            "document.querySelector('.canvas-json-editor .cm-content').getAttribute('spellcheck')"
          ),
          'false'
        );
        await js("document.querySelector('.canvas-json-editor .cm-content').focus()");
        const flowSourceBefore = await js(
          "document.querySelector('.canvas-json-editor .cm-content').textContent"
        );
        await wc.insertText(' ');
        await key('Z', [primary]);
        await wait(
          `document.querySelector('.canvas-json-editor .cm-content').textContent === ${JSON.stringify(flowSourceBefore)}`
        );
        await key('Z', [primary, 'shift']);
        await wait(
          `document.querySelector('.canvas-json-editor .cm-content').textContent !== ${JSON.stringify(flowSourceBefore)}`
        );
        await select('[aria-label="Flow mode"]', 'visual');
        await wait("!!document.querySelector('.flow-grid textarea')");
        // Context menus on cells and sheets, including keyboard dismissal.
        await js(`document.querySelector('.flow-cell-preview').dispatchEvent(new MouseEvent('contextmenu',
          { bubbles: true, clientX: innerWidth - 2, clientY: innerHeight - 2 }))`);
        await wait("!!document.querySelector('[role=menu]')");
        assert.equal(
          await js(
            "!![...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent === 'Copy cells')"
          ),
          true,
          'Copy remains available from the cell context menu'
        );
        const menuBounds = await js(`(() => {
          const rect = document.querySelector('[role=menu]').getBoundingClientRect();
          return { left: rect.left, right: rect.right, width: rect.width, viewport: innerWidth };
        })()`);
        assert.ok(menuBounds.right <= menuBounds.viewport, JSON.stringify(menuBounds));
        const rowCount = await js("document.querySelectorAll('.flow-grid tbody tr').length");
        await click('[role=menuitem]', 'Insert row above');
        await wait(`document.querySelectorAll('.flow-grid tbody tr').length === ${rowCount + 1}`);
        await js(
          `document.querySelector('.flow-sheet-tab').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))`
        );
        await wait(
          "!![...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent.trim() === 'Rename sheet')"
        );
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        await wait("!document.querySelector('[role=menu]')");
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
        await js(
          `document.querySelector('.flow-sheet-tab').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))`
        );
        await click('[role=menuitem]', 'Rename sheet');
        await wait("!!document.querySelector('.flow-sheet-input')");
        await js("document.querySelector('.flow-sheet-input').blur()");
        await select('.flow-add', 'Off-case (Neg)');
        await wait("document.querySelectorAll('.flow-sheet-tab').length === 2");
        await js(`(() => {
          const tabs = document.querySelectorAll('.flow-sheet-tab');
          const transfer = new DataTransfer();
          tabs[0].dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }));
          const rect = tabs[1].getBoundingClientRect();
          tabs[1].dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.right - 1 }));
          tabs[1].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.right - 1 }));
          tabs[0].dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }));
        })()`);
        await wait(
          "document.querySelector('.flow-sheet-select').textContent.trim() === 'Off-case'"
        );
        assert.equal(
          await js(
            "document.querySelector('.flow-sheet-tab.active .flow-sheet-select').textContent.trim()"
          ),
          'Off-case'
        );
        await js("document.querySelector('.flow-sheet-select').focus()");
        await key('Z', [primary]);
        await wait("document.querySelector('.flow-sheet-select').textContent.trim() === 'Case'");
        assert.equal(
          await js(
            "document.querySelector('.flow-sheet-tab.active .flow-sheet-select').textContent.trim()"
          ),
          'Off-case'
        );
        await key('Z', [primary, 'shift']);
        await wait(
          "document.querySelector('.flow-sheet-select').textContent.trim() === 'Off-case'"
        );
        assert.equal(
          await js(
            "document.querySelector('.flow-sheet-tab.active .flow-sheet-select').textContent.trim()"
          ),
          'Off-case'
        );
        await js("document.querySelector('.flow-sheet-select').focus()");
        await key('Right', ['alt', 'shift']);
        await wait("document.querySelector('.flow-sheet-select').textContent.trim() === 'Case'");
        await wait("document.activeElement.textContent.trim() === 'Off-case'");
        assert.equal(await js('document.activeElement.textContent.trim()'), 'Off-case');
        await key('Left', ['alt', 'shift']);
        await wait(
          "document.querySelector('.flow-sheet-select').textContent.trim() === 'Off-case'"
        );
        await wait("document.activeElement.textContent.trim() === 'Off-case'");
        assert.equal(
          await js(
            "document.querySelector('.flow-sheet-tab.active .flow-sheet-select').textContent.trim()"
          ),
          'Off-case'
        );
        await js("document.querySelectorAll('.flow-sheet-select')[1].focus()");
        await key('Left', ['alt', 'shift']);
        await wait("document.querySelector('.flow-sheet-select').textContent.trim() === 'Case'");
        await wait("document.activeElement.textContent.trim() === 'Case'");
        assert.equal(
          await js(
            "document.querySelector('.flow-sheet-tab.active .flow-sheet-select').textContent.trim()"
          ),
          'Off-case'
        );
        await key('Right', ['alt', 'shift']);
        await wait(
          "document.querySelector('.flow-sheet-select').textContent.trim() === 'Off-case'"
        );
        await wait("document.activeElement.textContent.trim() === 'Case'");
        let persistedSheets;
        for (let attempt = 0; attempt < 50; attempt++) {
          persistedSheets = JSON.parse(
            await fs.readFile(path.join(vault, 'Round.flow'), 'utf8')
          ).sheets.map((sheet) => sheet.name);
          if (JSON.stringify(persistedSheets) === JSON.stringify(['Off-case', 'Case'])) {
            break;
          }
          await delay(100);
        }
        assert.deepEqual(
          persistedSheets,
          ['Off-case', 'Case'],
          `save status: ${await js("document.querySelector('.tab.active .tab-save-status')?.className || 'saved'")}`
        );
        assert.equal(await js("document.querySelector('.flow-sheet-close').tagName"), 'BUTTON');
        assert.equal(await js("document.querySelector('.flow-sheet-close').type"), 'button');
        assert.match(
          await js("document.querySelector('.flow-sheet-close').getAttribute('aria-label')"),
          /Delete sheet/
        );
        await js(
          "window.flowSheetCloseClicked = false; const button = document.querySelector('.flow-sheet-close'); button.addEventListener('click', () => { window.flowSheetCloseClicked = true; }); button.focus()"
        );
        assert.equal(
          await js("document.activeElement === document.querySelector('.flow-sheet-close')"),
          true,
          'Flow sheet close control can receive keyboard focus'
        );
        await js("document.querySelector('.flow-sheet-close').click()");
        await wait('window.flowSheetCloseClicked');
        await wait("!!document.querySelector('.confirm-dialog')");
        await click('.confirm-dialog button.danger', 'Delete sheet');
        await wait("document.querySelectorAll('.flow-sheet-tab').length === 1");
        await click('.tree-item', 'Cards');
        await wait("!!document.querySelector('.visual-document')");
        const editorPoint =
          await js(`(() => { const r = document.querySelector('.visual-document').getBoundingClientRect();
          return { x: Math.round(r.x + 40), y: Math.round(r.y + 30) }; })()`);
        wc.sendInputEvent({ type: 'mouseDown', ...editorPoint, button: 'right', clickCount: 1 });
        wc.sendInputEvent({ type: 'mouseUp', ...editorPoint, button: 'right', clickCount: 1 });
        await delay(250);
        await wait("!!document.querySelector('.context-menu')");
        assert.ok(
          await js(`['Undo', 'Redo', 'Paste'].every(label =>
          [...document.querySelectorAll('.context-menu button')].some(button => button.textContent.trim() === label))`),
          'Editable text must expose clipboard and undo commands'
        );
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        await wait("!document.querySelector('.context-menu')");
        await select('[aria-label="Editor mode"]', 'read');
        await select('[aria-label="Editor mode"]', 'visual');
        await wait("!!document.querySelector('.visual-document')");
        assert.ok(
          await js("document.querySelector('.visual-document').textContent.includes('read this')"),
          'switching modes preserves the structured document'
        );
        await select('[aria-label="Editor mode"]', 'edit');
        assert.equal(await js("!!document.querySelector('.cm-gutters .cm-lineNumbers')"), true);
        assert.equal(await js("!!document.querySelector('.cm-activeLine')"), true);
        await js("document.querySelector('.cm-content').focus()");
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers: [primary] });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers: [primary] });
        await wc.insertText(changedSource);
        await select('[aria-label="Editor mode"]', 'visual');
        await wait("!!document.querySelector('.visual-document')");
        assert.ok(
          await js(
            "document.querySelector('.visual-document').textContent.includes('Changed in source')"
          ),
          'valid JSON source edits are reflected in the visual document'
        );
        await click('.note-actions button', 'Export');
        const exporter = await extensionFrame('Save HTML file');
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
        const html = await fs.readFile(path.join(temp, 'note.html'), 'utf8');
        assert.match(html, /<!doctype html>/i);
        assert.match(html, /<title>Cards<\/title>/);
        assert.match(html, /<mark>Changed in source\.<\/mark>/);
        assert.match(html, /<u><strong>Warrant<\/strong><\/u>/);
        assert.doesNotMatch(html, /<script|<img|data-href/);
        await js("document.querySelector('.extension-webview-dialog header button').click()");
        // Real themes all apply through the same token API, and locale changes update live.
        await settings();
        await js("document.querySelector('[data-section=advanced]').click()");
        const cssEditorColors =
          await js(`(() => { const style = getComputedStyle(document.querySelector('.custom-css-editor .cm-content'));
          return { text: style.color, caret: style.caretColor }; })()`);
        assert.notEqual(cssEditorColors.text, 'rgb(0, 0, 0)');
        assert.notEqual(cssEditorColors.caret, 'rgb(0, 0, 0)');
        await js("document.querySelector('[data-section=appearance]').click()");
        for (const id of [
          'light',
          'ext:high-contrast-themes:0',
          'ext:high-contrast-themes:1',
          'dark',
        ]) {
          await select('[data-setting="theme"]', id);
          assert.equal(await js('document.documentElement.dataset.theme'), id);
        }
        await wait("!!document.querySelector('[data-setting=language] option[value=es]')");
        await select('[data-setting="language"]', 'es');
        assert.equal(await js('document.documentElement.lang'), 'es');
        assert.equal(
          await js("document.querySelector('.settings-header h2').textContent"),
          'Apariencia'
        );
        await select('[data-setting="language"]', 'es');
        assert.equal(
          await js("document.querySelector('.settings-header h2').textContent"),
          'Apariencia'
        );
        await js("document.querySelector('[data-section=editors]').click()");
        assert.deepEqual(
          await js(`(() => Object.fromEntries(['visualToolbar', 'sourceLineNumbers', 'sourceLineWrapping',
          'sourceActiveLine', 'sourceAutocomplete'].map(key => [key, document.querySelector('[data-setting=\"' + key + '\"]').checked])))()`),
          {
            visualToolbar: true,
            sourceLineNumbers: true,
            sourceLineWrapping: false,
            sourceActiveLine: true,
            sourceAutocomplete: true,
          }
        );
        assert.equal(
          await js("document.querySelector('[data-setting=visualLineHeight]').value"),
          '1.65'
        );
        await js("document.querySelector('[data-section=appearance]').click()");
        if (process.env.TAGLINE_FEATURE_SCREENSHOT) {
          await select('[data-setting="theme"]', 'ext:high-contrast-themes:1');
          win.show({ focus: false });
          await js(
            'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
          );
          await fs.writeFile(
            process.env.TAGLINE_FEATURE_SCREENSHOT,
            (await wc.capturePage()).toPNG()
          );
        }
        await select('[data-setting="language"]', 'en');
        await click('.theme-actions button', 'Customize current theme');
        await wait("!!document.querySelector('.theme-editor .cm-editor .cm-content')");
        assert.equal(await js("document.querySelectorAll('.theme-editor textarea').length"), 0);
        const jsonEditorColors =
          await js(`(() => { const style = getComputedStyle(document.querySelector('.theme-editor .cm-content'));
          return { text: style.color, caret: style.caretColor }; })()`);
        assert.notEqual(jsonEditorColors.text, 'rgb(0, 0, 0)');
        assert.notEqual(jsonEditorColors.caret, 'rgb(0, 0, 0)');
        await click('.theme-editor .settings-actions button', 'Discard theme edits');
        await js("document.querySelector('[data-section=advanced]').click()");
        assert.equal(
          await js(
            "document.querySelectorAll('.customization-limits .settings-actions button').length"
          ),
          2
        );
        await js("document.querySelector('[data-section=appearance]').click()");
        const injectTheme = async (colors) => {
          await js(`(() => { const data = new DataTransfer(); data.items.add(new File([
            JSON.stringify({ version: 1, name: 'Test custom', mode: 'dark', colors: ${JSON.stringify(colors)} })
          ], 'theme.json', { type: 'application/json' }));
          const input = document.querySelector('input[type=file]'); input.files = data.files;
          input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
          await delay(200);
        };
        await injectTheme({ accent: 'url(https://not-allowed)' });
        assert.match(
          await js("document.querySelector('.settings [role=alert]').textContent"),
          /Invalid color/
        );
        await injectTheme({ accent: '#abcdef' });
        assert.equal(
          await js("document.documentElement.style.getPropertyValue('--accent')"),
          '#abcdef'
        );
        assert.deepEqual(
          await js(`(() => { const settings = JSON.parse(localStorage.getItem('tagline-settings'));
          return { focus: settings.focusNewFlowRow, language: settings.language, theme: settings.theme }; })()`),
          { focus: false, language: 'en', theme: 'custom' }
        );
        await click('.settings button', 'Done');
        // Tab context menus close other tabs without closing the selected one.
        await js(
          "document.querySelector('.tab').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))"
        );
        await click('[role=menuitem]', 'Close other tabs');
        assert.equal(await js("document.querySelectorAll('.tab').length"), 1);
        // The real extension rejects invalid bytes before importing a valid DOCX.
        await js('document.querySelector(\'[data-ribbon-item="import"]\').click()');
        const importer = await extensionFrame('Choose DOCX, PDF or Markdown');
        await importer.executeJavaScript("document.querySelector('#choose').click()");
        await waitFrame(importer, "document.querySelector('#status').textContent.length > 0");
        assert.equal(
          await importer.executeJavaScript("document.querySelector('#preview').disabled"),
          true,
          'Invalid source bytes do not produce an import preview'
        );
        const importSource = docx('<w:p><w:r><w:t>Imported document</w:t></w:r></w:p>');
        await fs.writeFile(original, importSource);
        await importer.executeJavaScript("document.querySelector('#choose').click()");
        await waitFrame(
          importer,
          "document.querySelector('#preview').value.includes('Imported document')"
        );
        assert.match(
          await importer.executeJavaScript("document.querySelector('#preview').value"),
          /Imported document/
        );
        await importer.executeJavaScript("document.querySelector('#save').click()");
        await waitFrame(
          importer,
          "document.querySelector('#status').textContent.includes('Added Source.tagdoc')"
        );
        await js("document.querySelector('.extension-webview-dialog header button').click()");
        const importedPath = path.join(vault, 'Source.tagdoc');
        const imported = JSON.parse(await fs.readFile(importedPath, 'utf8'));
        assert.match(JSON.stringify(imported), /Imported document/);
        assert.deepEqual(await fs.readFile(original), Buffer.from(importSource));
        await js(`(async () => {
          const imported = JSON.parse(await window.api.read('Source.tagdoc'));
          imported.metadata.changed = true;
          await window.api.write('Source.tagdoc', JSON.stringify(imported), 50);
        })()`);
        const revisions = await js("window.api.listHistory('Source.tagdoc')");
        assert.equal(revisions.length, 1);
        assert.match(
          await js(`window.api.readHistory('Source.tagdoc', ${JSON.stringify(revisions[0].id)})`),
          /Imported document/
        );
        await click('.note-actions button', 'History');
        await wait("!!document.querySelector('.history-dialog select')");
        await click('.history-dialog button', 'Close');
        await new Promise((resolve) => {
          wc.once('did-finish-load', resolve);
          wc.reload();
        });
        await wait("!!document.querySelector('.app')");
        await wait("document.querySelector('.pinned-note-open')?.textContent.trim() === 'Cards'");
        assert.equal(await js('document.documentElement.dataset.theme'), 'custom');
        assert.equal(
          await js("document.documentElement.style.getPropertyValue('--accent')"),
          '#abcdef'
        );
        assert.deepEqual(errors, []);
        console.log(
          'PASS: flow focus on/off, cell/sheet/tab menus, editor parse cache/invalidation, native HTML export, four themes, custom theme validation, Spanish UI, DOCX import and revision history.'
        );
      } catch (error) {
        console.error(error);
        console.error('UI:', await js('document.body.innerText.slice(-1600)'));
        console.error('Renderer:', errors);
        process.exitCode = 1;
      } finally {
        await fs.rm(vault, { recursive: true, force: true });
        // Chromium may still own userData; leave only its disposable OS-temp session files.
        app.exit(process.exitCode || 0);
      }
    });
  });
  require('../electron/main.cjs');
})().catch((error) => {
  console.error(error);
  app.exit(1);
});
