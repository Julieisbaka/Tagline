// Layout check: status-bar statistics wrap instead of clipping, note actions stay inside the note
// column, and both side panels resize by mouse drag and keyboard with persisted, clamped widths.
if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-layout-',
    rootEnv: 'SHOT_ROOT',
  });
  return;
}
const { app, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'),
  path = require('node:path');
const { tagdoc, heading, paragraph, text } = require('./helpers/tagdoc.cjs');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const root = process.env.SHOT_ROOT,
    profile = path.join(root, 'p'),
    vault = path.join(root, 'v');
  await fs.mkdir(profile, { recursive: true });
  await fs.mkdir(vault);
  await fs.mkdir(path.join(vault, '.tagline'));
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  const cards = Array.from({ length: 60 }, (_, i) => ({
    type: 'card',
    content: [
      heading(`Card ${i}`, 4),
      {
        type: 'citation',
        attrs: { author: 'Smith', year: String(i) },
        content: [text(`Smith ${i}`)],
      },
      paragraph([
        text(`Evidence paragraph ${i} with some highlighted text.`, [{ type: 'highlight' }]),
        text(' More.'),
      ]),
    ],
  }));
  cards.push(
    ...[
      ['Source one', 'Smith', '2020', 'https://example.com/a', 'They is effective.'],
      ['Source two', 'Smith', '2020', 'https://example.com/a', 'Source comparison.'],
      ['Source unavailable', 'Jones', '2021', 'https://example.com/b', 'Unavailable source.'],
    ].map(([title, author, year, url, quote]) => ({
      type: 'card',
      content: [
        heading(title, 4),
        {
          type: 'citation',
          attrs: { author, year, title: 'Study', url },
          content: [text(`${author} ${year} — "Study"`)],
        },
        paragraph([text(quote, [{ type: 'highlight' }])]),
      ],
    }))
  );
  cards.push({
    type: 'card',
    content: [
      heading('Ambiguous citation', 4),
      {
        type: 'citation',
        attrs: { author: 'Smith', year: '2020' },
        content: [text('Smith 2020 — "An uncertain source"')],
      },
      paragraph('Review citation fields.'),
    ],
  });
  const body = tagdoc([heading('Long doc'), ...cards]);
  await fs.writeFile(path.join(vault, 'Doc.tagdoc'), body);
  await fs.writeFile(
    path.join(vault, 'Map.canvas'),
    JSON.stringify(
      {
        nodes: [
          { id: 'claim', type: 'text', x: 80, y: 80, width: 280, height: 180, text: 'Claim' },
          {
            id: 'evidence',
            type: 'text',
            x: 400,
            y: 80,
            width: 280,
            height: 180,
            text: 'Evidence',
          },
        ],
        edges: [],
      },
      null,
      2
    )
  );
  await fs.writeFile(
    path.join(profile, 'config.json'),
    JSON.stringify({ lastVault: vault, modelAutoload: false })
  );
  app.setPath('userData', profile);
  app.on('browser-window-created', (_e, win) => {
    win.setIgnoreMouseEvents(true);
    win.webContents.once('did-finish-load', async () => {
      const js = (c) => win.webContents.executeJavaScript(c);
      const escapeUnsafeJsString = (value) =>
        JSON.stringify(value).replace(/[<>/\u2028\u2029]/g, (ch) => {
          switch (ch) {
            case '<':
              return '\\u003C';
            case '>':
              return '\\u003E';
            case '/':
              return '\\u002F';
            case '\u2028':
              return '\\u2028';
            case '\u2029':
              return '\\u2029';
            default:
              return ch;
          }
        });
      const rect = (s) =>
        js(
          `(() => { const b = document.querySelector(${escapeUnsafeJsString(s)}).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; })()`
        );
      try {
        const sourceRequests = [];
        ipcMain.removeHandler('citation:sourceMetadata');
        ipcMain.handle('citation:sourceMetadata', (_event, url) => {
          sourceRequests.push(url);
          if (url.endsWith('/b')) {
            throw new Error('Metadata unavailable');
          }
          return { author: 'Jane Smith', year: '2022', title: 'Study', publication: '' };
        });
        for (
          let i = 0;
          i < 100 && !(await js("!!document.querySelector('.onboarding-skip')"));
          i++
        ) {
          await delay(50);
        }
        await js("document.querySelector('.onboarding-skip').click()");
        for (
          let i = 0;
          i < 100 && !(await js("!!document.querySelector('.ribbon-settings-button')"));
          i++
        ) {
          await delay(100);
        }
        await js("document.querySelector('.ribbon-settings-button').click()");
        for (let i = 0; i < 100 && !(await js("!!document.querySelector('.settings')")); i++) {
          await delay(50);
        }
        await js('document.querySelector(\'[data-section="workspace"]\').click()');
        await delay(100);
        const defaultItems = await js(
          "JSON.parse(localStorage.getItem('tagline-settings')).ribbonItems"
        );
        assert.deepEqual(defaultItems, [
          'fileExplorer',
          'switcher',
          'search',
          'graph',
          'commands',
          'import',
          'rightPanel',
        ]);
        assert.equal(
          await js(
            'document.querySelector(\'.ribbon-settings input[data-ribbon-item="evidenceCheckup"]\').checked'
          ),
          false,
          'evidence checkup shortcut is off by default'
        );
        await js(
          'document.querySelector(\'.ribbon-settings input[data-ribbon-item="search"]\').click()'
        );
        await delay(100);
        assert.equal(
          await js('document.querySelector(\'.ribbon [data-ribbon-item="search"]\') === null'),
          true,
          'hidden shortcut is removed from the sidebar'
        );
        assert.equal(
          await js("!!document.querySelector('.ribbon-settings-button')"),
          true,
          'settings remains available when shortcuts are hidden'
        );
        await js("document.querySelector('[data-ribbon-reset]').click()");
        await delay(100);
        await js(
          'document.querySelector(\'.ribbon-settings button[data-direction="down"]\').click()'
        );
        await delay(100);
        const reorderedItems = await js(
          "JSON.parse(localStorage.getItem('tagline-settings')).ribbonItems"
        );
        assert.deepEqual(
          reorderedItems.slice(0, 2),
          ['switcher', 'fileExplorer'],
          'shortcut order persists'
        );
        await js(
          'document.querySelector(\'.ribbon-settings input[data-ribbon-item="evidenceCheckup"]\').click()'
        );
        await js('document.querySelector(\'[data-section="general"]\').click()');
        await delay(100);
        await js(`(() => {
          const row = [...document.querySelectorAll('.setting-row')].find(
            (item) => item.textContent.includes('Show timer above other windows')
          );
          row.querySelector('.setting-help-button').click();
        })()`);
        await delay(50);
        const tooltipOverflow = await js(`(() => {
          const row = [...document.querySelectorAll('.setting-row')].find(
            (item) => item.textContent.includes('Show timer above other windows')
          );
          const group = row.closest('.settings-group');
          return {
            overflow: getComputedStyle(group).overflow,
            tooltipVisible: !row.querySelector('.setting-tooltip').hidden,
          };
        })()`);
        assert.equal(tooltipOverflow.overflow, 'visible', 'settings help can escape its group');
        assert.equal(tooltipOverflow.tooltipVisible, true, 'settings help opens from its button');
        await js("document.querySelector('.settings-footer .primary').click()");
        await delay(100);
        assert.equal(
          await js('!!document.querySelector(\'.ribbon [data-ribbon-item="evidenceCheckup"]\')'),
          true,
          'enabled checkup shortcut appears in the sidebar'
        );
        await js(
          'document.querySelector(\'.ribbon [data-ribbon-item="evidenceCheckup"]\').click()'
        );
        for (
          let i = 0;
          i < 100 && !(await js("!!document.querySelector('.evidence-checkup-dialog')"));
          i++
        ) {
          await delay(50);
        }
        for (const [width, height] of [
          [1280, 800],
          [900, 700],
        ]) {
          win.setContentSize(width, height);
          await delay(250);
          const layout = await js(`(() => {
            const dialog = document.querySelector('.evidence-checkup-dialog').getBoundingClientRect();
            const dialogElement = document.querySelector('.evidence-checkup-dialog');
            const label = document.querySelector('.evidence-toggle');
            const input = label.querySelector('input').getBoundingClientRect();
            const text = label.querySelector('span').getBoundingClientRect();
            return {
              top: dialog.top,
              bottom: dialog.bottom,
              height: innerHeight,
              gap: text.left - input.right,
              horizontalOverflow: dialogElement.scrollWidth - dialogElement.clientWidth,
            };
          })()`);
          assert.ok(
            layout.top >= 0 && layout.bottom <= layout.height,
            'checkup dialog stays inside the viewport'
          );
          assert.ok(
            layout.gap >= 0 && layout.gap <= 16,
            'checkbox label is aligned with its control'
          );
          assert.ok(
            layout.horizontalOverflow <= 1,
            'checkup dialog does not overflow horizontally'
          );
        }
        await js(`Array.from(document.querySelectorAll('.evidence-checkup-dialog label')).find(
          label => label.textContent.includes('Flag possible recuts in highlighted English text')
        ).querySelector('input').click()`);
        await js(
          "[...document.querySelectorAll('.evidence-checkup-dialog button')].find(button => button.textContent === 'Scan vault').click()"
        );
        for (
          let i = 0;
          i < 100 &&
          !(await js(
            "document.querySelector('.evidence-checkup-dialog [role=status]')?.textContent.includes('cards scanned')"
          ));
          i++
        ) {
          await delay(50);
        }
        assert.equal(
          await js("!!document.querySelector('.evidence-results')"),
          true,
          'sidebar shortcut opens a working checkup'
        );
        assert.equal(
          await js(
            "document.querySelector('.evidence-results').textContent.includes('Incomplete citation')"
          ),
          true,
          'incomplete citation fields are visible in scan results'
        );
        assert.deepEqual(sourceRequests, [], 'source metadata is not requested by a scan');
        assert.equal(
          await js(
            "document.querySelector('.evidence-results').textContent.includes('They is effective.')"
          ),
          true,
          'recut suggestions show the highlighted excerpt'
        );
        await js(
          "[...document.querySelectorAll('.evidence-checkup-dialog button')].find(button => button.textContent === 'Compare sources').click()"
        );
        for (
          let i = 0;
          i < 100 &&
          !(await js(
            "document.querySelector('.evidence-checkup-dialog').textContent.includes('Source lookups completed')"
          ));
          i++
        ) {
          await delay(50);
        }
        assert.deepEqual(
          sourceRequests.sort(),
          ['https://example.com/a', 'https://example.com/b'],
          'source requests are deduplicated'
        );
        const comparison = await js("document.querySelector('.evidence-results').textContent");
        assert.ok(
          comparison.includes('Possible source mismatch') &&
            comparison.includes('2020') &&
            comparison.includes('2022'),
          'comparison displays both cited and source values'
        );
        assert.ok(
          comparison.includes('Source lookup unavailable') &&
            comparison.includes('Metadata unavailable'),
          'source errors are visible'
        );
        assert.equal(
          await fs.readFile(path.join(vault, 'Doc.tagdoc'), 'utf8'),
          body,
          'comparison does not write comments by default'
        );
        const resultsLayout = await js(`(() => {
          const dialog = document.querySelector('.evidence-checkup-dialog');
          const section = dialog.querySelector('.evidence-results');
          const rows = [...section.querySelectorAll('li')];
          dialog.scrollTop = dialog.scrollHeight;
          const area = section.getBoundingClientRect();
          const last = rows.at(-1).getBoundingClientRect();
          return {
            rows: rows.length, sectionHeight: area.height, lastHeight: last.height,
            lastBottom: last.bottom, sectionBottom: area.bottom, scrolls: dialog.scrollHeight > dialog.clientHeight,
          };
        })()`);
        assert.ok(
          resultsLayout.rows >= 60 && resultsLayout.lastHeight >= 16,
          'issue rows retain readable height'
        );
        assert.ok(
          resultsLayout.sectionHeight >= resultsLayout.rows * 16 &&
            resultsLayout.lastBottom <= resultsLayout.sectionBottom,
          'results are not collapsed or clipped'
        );
        assert.equal(resultsLayout.scrolls, true, 'the dialog scrolls when results overflow');
        await js(
          "[...document.querySelectorAll('.evidence-checkup-dialog button')].find(button => button.textContent === 'Close').click()"
        );
        await js(`document.querySelector('.ribbon [data-ribbon-item="evidenceCheckup"]').dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 100 }))`);
        for (let i = 0; i < 100 && !(await js("!!document.querySelector('.context-menu')")); i++) {
          await delay(50);
        }
        await js(
          "[...document.querySelectorAll('.context-menu button')].find(button => button.textContent === 'Settings').click()"
        );
        for (let i = 0; i < 100 && !(await js("!!document.querySelector('.settings')")); i++) {
          await delay(50);
        }
        assert.equal(
          await js(
            "document.querySelector('[data-section=\"workspace\"]').getAttribute('aria-current')"
          ),
          'page',
          'sidebar context menu opens workspace settings'
        );
        assert.equal(
          await js('document.querySelector(\'[data-settings-panel="workspace"]\').hidden'),
          false,
          'sidebar settings controls are visible'
        );
        await js("document.querySelector('.settings-footer .primary').click()");
        for (
          let i = 0;
          i < 100 && !(await js("document.querySelectorAll('.tree-item').length"));
          i++
        ) {
          await delay(100);
        }
        await js(
          `(() => { const item = document.querySelector('.tree-item[title="Doc.tagdoc"]'); item.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 140, clientY: 160 })); })()`
        );
        await delay(100);
        win.focus();
        for (let i = 0; i < 100 && !(await js('document.hasFocus()')); i++) {
          await delay(50);
        }
        assert.equal(
          await js('document.hasFocus()'),
          true,
          'window is focused before clipboard use'
        );
        await js(
          `(() => [...document.querySelectorAll('.context-menu button')].find((button) => button.textContent.includes('Copy note path')).click())()`
        );
        await delay(100);
        assert.equal(
          await js("JSON.stringify(document.querySelector('.toast')?.textContent)"),
          JSON.stringify('Copied note path'),
          'copy path action reports success'
        );
        await js(`document.querySelector('.tree-item[title="Map.canvas"]').click()`);
        await delay(300);
        assert.equal(
          await js('!!document.querySelector(\'.canvas-toolbar [aria-label="Canvas mode"]\')'),
          false,
          'argument relations are available on the canvas without a separate mode'
        );
        await js(`(() => {
          const relation = [...document.querySelectorAll('.canvas-mode-control select')].find((select) =>
            select.getAttribute('aria-label') === 'Relation');
          relation.value = 'supports';
          relation.dispatchEvent(new Event('change', { bubbles: true }));
          [...document.querySelectorAll('.canvas-toolbar button')].find((button) => button.textContent.includes('Connect nodes')).click();
        })()`);
        await delay(100);
        await js(`document.querySelector('[data-node-id="claim"]').click()`);
        await delay(100);
        await js(`document.querySelector('[data-node-id="evidence"]').click()`);
        let argumentCanvas = JSON.parse(await fs.readFile(path.join(vault, 'Map.canvas'), 'utf8'));
        for (let i = 0; i < 30 && !argumentCanvas.edges.length; i++) {
          await delay(100);
          argumentCanvas = JSON.parse(await fs.readFile(path.join(vault, 'Map.canvas'), 'utf8'));
        }
        assert.deepEqual(
          argumentCanvas.edges[0],
          {
            id: argumentCanvas.edges[0].id,
            fromNode: 'claim',
            toNode: 'evidence',
            fromSide: 'right',
            toSide: 'left',
            toEnd: 'arrow',
            label: 'Supports',
            color: '4',
          },
          'argument relation is saved as a standard Canvas edge'
        );
        assert.equal(
          await js("!!document.querySelector('.canvas-board')"),
          true,
          'argument map is rendered inside the canvas editor'
        );
        await js(`document.querySelector('.tree-item[title="Doc.tagdoc"]').dispatchEvent(
          new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
        await delay(250);
        assert.deepEqual(
          await js("[...document.querySelectorAll('.tab')].map(tab => tab.title)"),
          ['Map.canvas', 'Doc.tagdoc'],
          'Ctrl-click opens a second file tab'
        );
        await js(`(() => {
          const [source, target] = document.querySelectorAll('.tab');
          const transfer = new DataTransfer();
          source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }));
          const rect = target.getBoundingClientRect();
          const options = { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.right - 1 };
          target.dispatchEvent(new DragEvent('dragover', options));
          target.dispatchEvent(new DragEvent('drop', options));
          source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }));
        })()`);
        await delay(150);
        assert.deepEqual(
          await js("[...document.querySelectorAll('.tab')].map(tab => tab.title)"),
          ['Doc.tagdoc', 'Map.canvas'],
          'dropping a tab on the right half moves it after the target'
        );
        assert.deepEqual(
          await js(`JSON.parse(localStorage.getItem(
          Object.keys(localStorage).find(key => key.startsWith('tabs:')))).tabs.map(tab => tab.path)`),
          ['Doc.tagdoc', 'Map.canvas'],
          'tab order persists for the current vault'
        );
        for (const [w, h] of [
          [1280, 800],
          [900, 700],
        ]) {
          win.setContentSize(w, h);
          await delay(800);
          const clipped = await js(
            `(() => { const bar = document.querySelector('.status-bar').getBoundingClientRect(); return [...document.querySelectorAll('.status-bar > span:not(.spacer)')].filter(s => { const r = s.getBoundingClientRect(); return r.right > bar.right + 1 || r.bottom > bar.bottom + 1; }).map(s => s.textContent); })()`
          );
          assert.deepEqual(clipped, [], `status items clipped at ${w}: ${clipped}`);
          const actions = await rect('.note-actions'),
            main = await rect('.main');
          assert.ok(actions.x + actions.w <= main.x + main.w + 1, `note actions overflow at ${w}`);
        }
        win.setContentSize(1280, 800);
        win.show({ focus: false });
        await delay(800);
        await js(`(() => {
          const tab = document.querySelector('.tab[title="Doc.tagdoc"]');
          if (tab) tab.click();
          const mode = document.querySelector('[aria-label="Editor mode"]');
          if (mode.value === 'read') {
            mode.value = 'edit';
            mode.dispatchEvent(new Event('change', { bubbles: true }));
          }
          [...document.querySelectorAll('.note-actions button')]
            .find(button => button.textContent === 'Split view').click();
        })()`);
        await delay(400);
        const noteBefore = await rect('.note-edit-pane');
        const noteHandle = await rect('.note-splitter');
        const nx = Math.round(noteHandle.x + noteHandle.w / 2),
          ny = Math.round(noteHandle.y + noteHandle.h / 2);
        win.webContents.sendInputEvent({ type: 'mouseMove', x: nx, y: ny });
        await delay(50);
        win.webContents.sendInputEvent({
          type: 'mouseDown',
          x: nx,
          y: ny,
          button: 'left',
          clickCount: 1,
        });
        await delay(50);
        for (let dx = 20; dx <= 80; dx += 20) {
          win.webContents.sendInputEvent({
            type: 'mouseMove',
            x: nx + dx,
            y: ny,
            button: 'left',
            modifiers: ['leftButtonDown'],
          });
          await delay(30);
        }
        win.webContents.sendInputEvent({
          type: 'mouseUp',
          x: nx + 80,
          y: ny,
          button: 'left',
          clickCount: 1,
        });
        await delay(300);
        const noteAfter = await rect('.note-edit-pane');
        assert.ok(
          Math.abs(noteAfter.w - noteBefore.w - 80) <= 2,
          'split divider resizes the editor'
        );
        await js("document.querySelector('.note-splitter').focus()");
        const splitBeforeKey = await js(
          "Number(document.querySelector('.note-splitter').getAttribute('aria-valuenow'))"
        );
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Left' });
        await delay(100);
        assert.equal(
          await js(
            "Number(document.querySelector('.note-splitter').getAttribute('aria-valuenow'))"
          ),
          splitBeforeKey - 2,
          'ArrowLeft shrinks the editor'
        );
        await js(`(() => {
          window.tabWrites = 0;
          const setItem = Storage.prototype.setItem;
          Storage.prototype.setItem = function(key, value) {
            if (key.startsWith('tabs:')) window.tabWrites++;
            return setItem.call(this, key, value);
          };
          const pane = document.querySelector('.note-preview-pane');
          for (const top of [40, 80, 120]) {
            pane.scrollTop = top;
            pane.dispatchEvent(new Event('scroll'));
          }
        })()`);
        await delay(100);
        assert.equal(await js('window.tabWrites'), 0, 'scroll events do not persist immediately');
        await delay(300);
        assert.equal(await js('window.tabWrites'), 1, 'scroll position is persisted once on idle');
        await js(`(() => {
          const pane = document.querySelector('.note-preview-pane');
          pane.scrollTop = 180;
          pane.dispatchEvent(new Event('scroll'));
        })()`);
        await js('document.querySelector(\'.tab[title="Map.canvas"]\').click()');
        await delay(100);
        await js('document.querySelector(\'.tab[title="Doc.tagdoc"]\').click()');
        await delay(250);
        assert.equal(
          await js("document.querySelector('.note-splitter').getAttribute('aria-valuenow')"),
          String(splitBeforeKey - 2),
          'split divider position is restored per tab'
        );
        assert.equal(
          await js("Math.round(document.querySelector('.note-preview-pane').scrollTop)"),
          180,
          'pending split preview scroll is restored after an immediate tab switch'
        );
        await js("document.querySelector('.note-splitter').focus()");
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
        await delay(100);
        assert.equal(
          await js(
            "Number(document.querySelector('.note-splitter').getAttribute('aria-valuenow'))"
          ),
          50,
          'Enter resets the split'
        );
        // Real mouse drag of the left splitter by +120px.
        const before = (await rect('.sidebar')).w;
        const s = await rect('.panel-splitter-left');
        const x = Math.round(s.x + s.w / 2),
          y = Math.round(s.y + 300);
        win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
        await delay(50);
        win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
        await delay(50);
        for (let dx = 20; dx <= 120; dx += 20) {
          win.webContents.sendInputEvent({
            type: 'mouseMove',
            x: x + dx,
            y,
            button: 'left',
            modifiers: ['leftButtonDown'],
          });
          await delay(30);
        }
        const draggedSidebarWidth = await rect('.sidebar');
        await js("window.dispatchEvent(new CustomEvent('app-error', { detail: '' }))");
        await delay(100);
        const sidebarAfterRender = await rect('.sidebar');
        assert.equal(
          Math.round(sidebarAfterRender.w),
          Math.round(draggedSidebarWidth.w),
          'sidebar width survives a React rerender during drag'
        );
        win.webContents.sendInputEvent({
          type: 'mouseUp',
          x: x + 120,
          y,
          button: 'left',
          clickCount: 1,
        });
        await delay(400);
        const after = (await rect('.sidebar')).w;
        assert.ok(Math.abs(after - before - 120) <= 2, `sidebar drag ${before} -> ${after}`);
        const saved = await js("JSON.parse(localStorage.getItem('tagline-settings')).sidebarWidth");
        assert.equal(saved, Math.round(after), 'sidebar width persisted');
        // Right splitter: drag left by 100 grows the right panel.
        const rb = (await rect('.right-panel')).w,
          r = await rect('.panel-splitter-right');
        const rx = Math.round(r.x + r.w / 2);
        win.webContents.sendInputEvent({ type: 'mouseMove', x: rx, y });
        await delay(50);
        win.webContents.sendInputEvent({
          type: 'mouseDown',
          x: rx,
          y,
          button: 'left',
          clickCount: 1,
        });
        await delay(50);
        for (let dx = 20; dx <= 100; dx += 20) {
          win.webContents.sendInputEvent({
            type: 'mouseMove',
            x: rx - dx,
            y,
            button: 'left',
            modifiers: ['leftButtonDown'],
          });
          await delay(30);
        }
        const draggedRightWidth = await rect('.right-panel');
        await js("window.dispatchEvent(new CustomEvent('app-error', { detail: '' }))");
        await delay(100);
        const rightPanelAfterRender = await rect('.right-panel');
        assert.equal(
          Math.round(rightPanelAfterRender.w),
          Math.round(draggedRightWidth.w),
          'right panel width survives a React rerender during drag'
        );
        win.webContents.sendInputEvent({
          type: 'mouseUp',
          x: rx - 100,
          y,
          button: 'left',
          clickCount: 1,
        });
        await delay(400);
        const ra = (await rect('.right-panel')).w;
        assert.ok(Math.abs(ra - rb - 100) <= 2, `right drag ${rb} -> ${ra}`);
        // Clamping keeps the note column usable.
        await js("document.querySelector('.panel-splitter-right').focus()");
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'End' });
        await delay(300);
        assert.ok((await rect('.main')).w >= 318, 'main keeps minimum width');
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
        await delay(300);
        assert.equal(Math.round((await rect('.right-panel')).w), 300, 'Enter resets right panel');
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Left' });
        await delay(300);
        assert.equal(
          Math.round((await rect('.right-panel')).w),
          316,
          'ArrowLeft grows right panel'
        );
        assert.equal(await js("document.body.classList.contains('resizing-panels')"), false);
        await js(`(() => {
          const settings = JSON.parse(localStorage.getItem('tagline-settings'));
          settings.sidebarWidth = 10000;
          settings.rightPanelWidth = 10000;
          localStorage.setItem('tagline-settings', JSON.stringify(settings));
        })()`);
        let releasePreview;
        win.webContents.session.webRequest.onBeforeRequest(
          { urls: ['file://*/*'] },
          (details, callback) => {
            if (/\/Preview-[^/]+\.js$/.test(details.url)) {
              releasePreview = callback;
            } else {
              callback({});
            }
          }
        );
        const reloadComplete = new Promise((resolve) =>
          win.webContents.once('did-finish-load', resolve)
        );
        win.webContents.reload();
        await reloadComplete;
        for (let i = 0; i < 100 && !releasePreview; i++) {
          await delay(50);
        }
        assert.ok(releasePreview, 'the deferred preview request is intercepted');
        assert.equal(
          await js('!!document.querySelector(\'.note-preview-pane [role="status"]\')'),
          true,
          'the split pane shows a placeholder while the preview loads'
        );
        releasePreview({});
        win.webContents.session.webRequest.onBeforeRequest(null);
        await delay(500);
        const normalizedWidths = await js(`(() => {
          const settings = JSON.parse(localStorage.getItem('tagline-settings'));
          return {
            sidebar: settings.sidebarWidth,
            right: settings.rightPanelWidth,
            renderedSidebar: Math.round(document.querySelector('.sidebar').getBoundingClientRect().width),
            renderedRight: Math.round(document.querySelector('.right-panel').getBoundingClientRect().width),
          };
        })()`);
        assert.equal(
          normalizedWidths.sidebar,
          normalizedWidths.renderedSidebar,
          'sidebar width is normalized during vault initialization'
        );
        assert.equal(
          normalizedWidths.right,
          normalizedWidths.renderedRight,
          'right panel width is normalized during vault initialization'
        );
        for (
          let i = 0;
          i < 100 && !(await js("!!document.querySelector('.note-preview-pane .preview')"));
          i++
        ) {
          await delay(50);
        }
        assert.equal(
          await js("Math.round(document.querySelector('.note-preview-pane').scrollTop)"),
          180,
          'saved split preview scroll is restored after the preview loads on startup'
        );
        await js(`(() => {
          const pane = document.querySelector('.note-preview-pane');
          pane.scrollTop = 260;
          pane.dispatchEvent(new Event('scroll'));
          [...document.querySelectorAll('.note-actions button')]
            .find(button => button.textContent === 'Split view').click();
        })()`);
        await delay(100);
        await js(` [...document.querySelectorAll('.note-actions button')]
          .find(button => button.textContent === 'Split view').click()`);
        await delay(100);
        assert.equal(
          await js("Math.round(document.querySelector('.note-preview-pane').scrollTop)"),
          260,
          'pending scroll is restored after hiding and reopening the split'
        );
        await js(`(() => {
          const pane = document.querySelector('.note-preview-pane');
          pane.scrollTop = 300;
          pane.dispatchEvent(new Event('scroll'));
          document.querySelector('.tab[title="Doc.tagdoc"] .tab-close').click();
        })()`);
        await delay(400);
        assert.deepEqual(
          await js(`JSON.parse(localStorage.getItem(
            Object.keys(localStorage).find(key => key.startsWith('tabs:')))).tabs.map(tab => tab.path)`),
          ['Map.canvas'],
          'flushing a closed tab does not reopen it'
        );
        await js(`document.querySelector('.tree-item[title="Doc.tagdoc"]').dispatchEvent(
          new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
        await delay(250);
        assert.deepEqual(
          await js("[...document.querySelectorAll('.tab')].map(tab => tab.title)"),
          ['Map.canvas', 'Doc.tagdoc'],
          'a closed tab with pending preview scroll can be reopened'
        );
        assert.equal(
          await js("!!document.querySelector('.note-actions')"),
          true,
          'the reopened note becomes active'
        );
        console.log('PASS layout');
        app.exit(0);
      } catch (e) {
        console.error('FAIL', e.message);
        app.exit(1);
      }
    });
  });
  require('../electron/main.cjs');
})();
