if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-canvas-ui-',
    rootEnv: 'TAGLINE_CANVAS_ROOT',
  });
  return;
}

const { app, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const { tagdoc, heading, paragraph, text } = require('./helpers/tagdoc.cjs');

(async () => {
  const root = process.env.TAGLINE_CANVAS_ROOT;
  if (!root) {
    throw new Error('Run through npm run test:smoke -- canvas.');
  }
  const vault = path.join(root, 'vault');
  const profile = path.join(root, 'profile');
  await fs.mkdir(vault);
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.mkdir(profile);
  const original = {
    nodes: [
      { id: 'group', type: 'group', x: 0, y: 0, width: 600, height: 400, label: 'Case' },
      {
        id: 'claim',
        type: 'text',
        x: 40,
        y: 80,
        width: 200,
        height: 160,
        text: 'Original claim',
        color: '1',
      },
      { id: 'file', type: 'file', x: 300, y: 80, width: 200, height: 160, file: '' },
      { id: 'outside', type: 'text', x: 700, y: 80, width: 200, height: 160, text: 'Outside' },
    ],
    edges: [{ id: 'edge', fromNode: 'claim', toNode: 'file' }],
  };
  await fs.writeFile(path.join(vault, 'Map.canvas'), JSON.stringify(original));
  await fs.writeFile(
    path.join(vault, 'Sections.canvas'),
    JSON.stringify({
      nodes: [
        {
          id: 'quote',
          type: 'file',
          x: 0,
          y: 0,
          width: 200,
          height: 160,
          file: 'Climate.tagdoc',
          subpath: '#Quote',
        },
        {
          id: 'list',
          type: 'file',
          x: 220,
          y: 0,
          width: 200,
          height: 160,
          file: 'Climate.tagdoc',
          subpath: '#List',
        },
        {
          id: 'missing',
          type: 'file',
          x: 440,
          y: 0,
          width: 200,
          height: 160,
          file: 'Climate.tagdoc',
          subpath: '#Missing',
        },
        {
          id: 'structured',
          type: 'file',
          x: 660,
          y: 0,
          width: 200,
          height: 160,
          file: 'Climate.tagdoc',
          subpath: '#Evidence',
        },
      ],
      edges: [],
    })
  );
  await fs.writeFile(
    path.join(vault, 'Climate.tagdoc'),
    tagdoc([
      heading('Before'),
      heading('Quote', 2),
      paragraph('Quote body'),
      heading('List', 2),
      paragraph('List body'),
      heading('End', 2),
      paragraph('End body'),
      heading('Quote', 2),
      paragraph('Later duplicate'),
      {
        type: 'card',
        content: [
          heading('Evidence', 2),
          paragraph([text('Structured evidence', [{ type: 'bold' }])]),
        ],
      },
    ])
  );
  await fs.writeFile(
    path.join(profile, 'config.json'),
    JSON.stringify({ lastVault: vault, modelAutoload: false })
  );
  app.setPath('userData', profile);
  const realHandle = ipcMain.handle.bind(ipcMain);
  let reloadDelay = 0,
    refreshCalls = 0;
  ipcMain.handle = (channel, handler) =>
    realHandle(
      channel,
      channel === 'fs:snapshot'
        ? async (...args) => {
            refreshCalls++;
            await delay(reloadDelay);
            return handler(...args);
          }
        : handler
    );
  app.on('before-quit', (event) => event.preventDefault());
  app.on('browser-window-created', (_event, win) => {
    win.setIgnoreMouseEvents(true);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const wc = win.webContents;
      const js = (code) => wc.executeJavaScript(code);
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
      const wait = require('./helpers/wait.cjs').rendererWait(js, { timeout: 5000 });
      const click = (selector, text) =>
        js(`[...document.querySelectorAll(${escapeUnsafeJsString(selector)})]
        .find(el => el.textContent.trim() === ${escapeUnsafeJsString(text)}).click()`);
      const select = async (selector, value) => {
        await js(`(() => { const el = document.querySelector(${escapeUnsafeJsString(selector)});
          el.value = ${escapeUnsafeJsString(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await delay(100);
      };
      const input = (selector, text) =>
        js(`(() => { const el = document.querySelector(${escapeUnsafeJsString(selector)});
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${escapeUnsafeJsString(text)});
        el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      const settings = async () => {
        await js("document.querySelector('.ribbon-settings-button').click()");
        await wait("!!document.querySelector('.settings')");
      };
      const drag = async (id, dx, dy) => {
        win.show({ focus: false });
        const point =
          await js(`(() => { const rect = document.querySelector('[data-node-id="${id}"] header').getBoundingClientRect();
          return { x: Math.round(rect.left + 30), y: Math.round(rect.top + 10) }; })()`);
        wc.sendInputEvent({ type: 'mouseMove', ...point });
        wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
        await delay(100);
        wc.sendInputEvent({ type: 'mouseMove', x: point.x + dx, y: point.y + dy, button: 'left' });
        await delay(100);
        wc.sendInputEvent({
          type: 'mouseUp',
          x: point.x + dx,
          y: point.y + dy,
          button: 'left',
          clickCount: 1,
        });
        await delay(100);
      };
      try {
        win.show({ focus: false });
        await wait("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await wait("document.querySelectorAll('.tree-item').length === 3");
        await click('.tree-item', 'Sections');
        await wait(
          "document.querySelector('[data-node-id=\"list\"] .canvas-node-preview')?.textContent.includes('List body')"
        );
        const previews = await js(`['quote', 'list', 'missing'].map(id =>
          document.querySelector('[data-node-id="' + id + '"] .canvas-node-preview').textContent)`);
        assert.match(previews[0], /Quote body/);
        assert.doesNotMatch(previews[0], /Before|List body|Later duplicate/);
        assert.match(previews[1], /List body/);
        assert.doesNotMatch(previews[1], /Quote body|End body|Later duplicate/);
        assert.match(previews[2], /Before/);
        assert.match(previews[2], /Later duplicate/);
        assert.equal(
          await js(
            'document.querySelector(\'[data-node-id="structured"] .canvas-node-preview strong\')?.textContent'
          ),
          'Structured evidence'
        );
        assert.doesNotMatch(
          await js(
            'document.querySelector(\'[data-node-id="structured"] .canvas-node-preview\').textContent'
          ),
          /Before|After/
        );
        const refresh = async (duration) => {
          reloadDelay = duration;
          const calls = refreshCalls;
          await js(`(() => { const button = document.querySelector('.sidebar-header [aria-label="Refresh"]');
            window.refreshAnimation = null;
            const icon = button.querySelector('svg');
            const animate = icon.animate.bind(icon);
            icon.animate = (...args) => {
              const animation = animate(...args);
              const updateTiming = animation.effect.updateTiming.bind(animation.effect);
              animation.effect.updateTiming = timing => {
                const elapsed = Number(animation.currentTime);
                updateTiming(timing);
                window.refreshAnimation = { elapsed, iterations: animation.effect.getTiming().iterations };
              };
              return animation;
            };
            button.click(); button.click();
            icon.animate = animate; })()`);
          await wait(
            "document.querySelector('.sidebar-header [aria-label=\"Refresh\"]').getAttribute('aria-busy') === 'true'"
          );
          const timing = await js(`(() => {
            const button = document.querySelector('.sidebar-header [aria-label="Refresh"]');
            const animation = button.querySelector('svg').getAnimations()[0];
            return { duration: animation.effect.getTiming().duration, disabled: button.disabled };
          })()`);
          assert.equal(timing.duration, 600);
          assert.equal(timing.disabled, true);
          await wait('window.refreshAnimation !== null');
          const { elapsed, iterations } = await js('window.refreshAnimation');
          assert.equal(
            iterations,
            Math.max(1, Math.ceil(elapsed / 600)),
            'animation finishes at the next complete revolution'
          );
          await wait(
            "document.querySelector('.sidebar-header [aria-label=\"Refresh\"]').getAttribute('aria-busy') === 'false'"
          );
          assert.equal(refreshCalls - calls, 1, 'repeat clicks do not start concurrent refreshes');
        };
        await refresh(0);
        await refresh(750);
        reloadDelay = 0;
        wc.debugger.attach('1.3');
        await wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        });
        reloadDelay = 100;
        await js('document.querySelector(\'.sidebar-header [aria-label="Refresh"]\').click()');
        assert.equal(
          await js(
            'document.querySelector(\'.sidebar-header [aria-label="Refresh"] svg\').getAnimations().length'
          ),
          0
        );
        await wait(
          "document.querySelector('.sidebar-header [aria-label=\"Refresh\"]').getAttribute('aria-busy') === 'false'"
        );
        await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
        wc.debugger.detach();
        reloadDelay = 0;
        await settings('history');
        await select('[data-setting="canvasHistoryMode"]', 'data');
        await click('.settings button', 'Done');
        await click('.tree-item', 'Map');
        await wait("document.querySelectorAll('.canvas-node').length === 4");
        assert.equal(
          await js("getComputedStyle(document.querySelector('.canvas-groups')).zIndex"),
          '0'
        );
        assert.equal(
          await js("getComputedStyle(document.querySelector('.canvas-nodes')).zIndex"),
          '2'
        );
        await drag('group', 50, 30);
        await delay(450);
        let saved = JSON.parse(await fs.readFile(path.join(vault, 'Map.canvas'), 'utf8'));
        assert.deepEqual(
          saved.nodes.map(({ x, y }) => [x, y]),
          [
            [50, 30],
            [90, 110],
            [350, 110],
            [700, 80],
          ]
        );
        assert.deepEqual(
          await js("window.api.listHistory('Map.canvas')"),
          [],
          'moving groups creates no Data revision'
        );
        await js('document.querySelector(\'[data-node-id="claim"]\').click()');
        assert.deepEqual(
          await js(
            '[...document.querySelectorAll(\'.canvas-inspector select[aria-label="Node color"] option\')].map(el => el.textContent)'
          ),
          ['Default', 'Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Purple']
        );
        await input('[aria-label="File path"]', 'clim');
        await wait("document.querySelector('datalist option')?.value === 'Climate.tagdoc'");
        await js('document.querySelector(\'[data-node-id="claim"]\').click()');
        await click('[data-node-id="claim"] button', 'Edit text');
        await input('[aria-label="Canvas text"]', 'New claim');
        await click('.note-actions button', 'History');
        await wait(
          "document.querySelector('.history-json-preview .cm-content')?.textContent.includes('Original claim')"
        );
        const snapshot = JSON.parse(
          await js("document.querySelector('.history-json-preview .cm-content').textContent")
        );
        assert.equal(snapshot.nodes.find((node) => node.id === 'claim').x, 90);
        await click('.history-dialog button', 'Close');
        await drag('group', 25, 20);
        await click('.note-actions button', 'History');
        await wait(
          "document.querySelector('.history-json-preview .cm-content')?.textContent.includes('Original claim')"
        );
        assert.equal(
          JSON.parse(
            await js("document.querySelector('.history-json-preview .cm-content').textContent")
          ).nodes.find((node) => node.id === 'claim').x,
          115
        );
        await click('.history-dialog button', 'Restore this version');
        await wait("!!document.querySelector('.confirm-dialog')");
        await click('.confirm-dialog button', 'Confirm');
        await wait("!document.querySelector('.history-dialog')");
        await wait(
          "document.querySelector('[data-node-id=\"claim\"]').textContent.includes('Original claim')"
        );
        await select('.note-actions select', 'source');
        await wait("!!document.querySelector('.canvas-json-editor .cm-content')");
        for (const theme of [
          'dark',
          'light',
          'ext:high-contrast-themes:0',
          'ext:high-contrast-themes:1',
        ]) {
          await settings();
          await select('[data-setting="theme"]', theme);
          await click('.settings button', 'Done');
          await delay(250);
          const colors =
            await js(`(() => { const root = document.querySelector('.canvas-json-editor');
            return { bg: getComputedStyle(root.querySelector('.cm-editor')).backgroundColor,
              colors: [...new Set([...root.querySelectorAll('.cm-content, .cm-line span')].map(el => getComputedStyle(el).color))] }; })()`);
          const luminance = (color) => {
            const [r, g, b] = color
              .match(/[0-9.]+/g)
              .slice(0, 3)
              .map(Number)
              .map((value) => {
                const v = value / 255;
                return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
              });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const bg = luminance(colors.bg);
          for (const color of colors.colors) {
            const fg = luminance(color);
            const ratio = (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
            assert.ok(
              ratio >= 4.5,
              `${theme} JSON text ${color} contrast ${ratio.toFixed(2)} on ${colors.bg}`
            );
          }
        }
        await select('.note-actions select', 'visual');
        await wait('!!document.querySelector(\'[data-node-id="claim"]\')');
        await js(`(() => { const node = document.querySelector('[data-node-id="claim"]'); node.focus();
          node.dispatchEvent(new KeyboardEvent('keydown',{key:'ContextMenu',bubbles:true})); })()`);
        await wait("!!document.querySelector('.context-menu')");
        assert.ok(
          await js("document.querySelector('.context-menu').contains(document.activeElement)")
        );
        await click('.context-menu button', 'Duplicate node');
        await wait("document.querySelectorAll('.canvas-node').length === 5");
        const copyId = await js("document.querySelector('.canvas-node.selected').dataset.nodeId");
        await js(
          `document.querySelector('[data-node-id="${copyId}"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:500,clientY:300}))`
        );
        await click('.context-menu button', 'Delete node');
        await wait("document.querySelectorAll('.canvas-node').length === 4");
        await js(
          `document.querySelector('[data-edge-id="edge"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`
        );
        assert.ok(
          await js(
            "document.querySelector('[data-edge-id=\"edge\"]').classList.contains('selected')"
          ),
          'Enter selects the edge'
        );
        await js(
          `document.querySelector('[data-edge-id="edge"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ContextMenu',bubbles:true}))`
        );
        await click('.context-menu button', 'Reverse connection');
        await delay(450);
        const edge = JSON.parse(await fs.readFile(path.join(vault, 'Map.canvas'), 'utf8')).edges[0];
        assert.equal(edge.fromNode, 'file');
        assert.equal(edge.fromEnd, 'arrow');
        assert.equal(edge.toEnd, 'none');
        const expected = await js(`(() => {
          const board = document.querySelector('.canvas-board'), rect = board.getBoundingClientRect();
          const wrap = board.parentElement.getBoundingClientRect();
          const x = wrap.left + 100, y = wrap.top + 100;
          const event = new MouseEvent('contextmenu',{bubbles:true,clientX:x,clientY:y});
          board.dispatchEvent(event);
          return { x: Math.round(event.clientX - rect.left), y: Math.round(event.clientY - rect.top) };
        })()`);
        await click('.context-menu button', 'Add link');
        await wait("document.querySelectorAll('.canvas-node').length === 5");
        const linkId = await js("document.querySelector('.canvas-node.selected').dataset.nodeId");
        await wait(
          `window.api.read('Map.canvas').then(text => JSON.parse(text).nodes.some(node => node.id === ${escapeUnsafeJsString(linkId)}))`
        );
        const link = JSON.parse(await fs.readFile(path.join(vault, 'Map.canvas'), 'utf8')).nodes.at(
          -1
        );
        assert.equal(link.id, linkId);
        assert.equal(link.x, expected.x);
        assert.equal(link.y, expected.y);
        await js(
          `document.querySelector('[data-node-id="${link.id}"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:500,clientY:300}))`
        );
        await click('.context-menu button', 'Open JSON source');
        await wait("!!document.querySelector('.canvas-json-editor')");
        await select('.note-actions select', 'visual');
        await wait('!!document.querySelector(\'[data-node-id="claim"]\')');
        await js('document.querySelector(\'[data-node-id="claim"]\').click()');
        await click('[data-node-id="claim"] button', 'Edit text');
        await input('[aria-label="Canvas text"]', 'Saved during immediate close');
        const closed = new Promise((resolve) => win.once('closed', resolve));
        win.close();
        await Promise.race([
          closed,
          delay(5000).then(() => {
            throw new Error('Close/save handshake did not complete');
          }),
        ]);
        saved = JSON.parse(await fs.readFile(path.join(vault, 'Map.canvas'), 'utf8'));
        assert.equal(
          saved.nodes.find((node) => node.id === 'claim').text,
          'Saved during immediate close'
        );
        console.log(
          'Canvas UI, Data history, filename suggestions, theme contrast and immediate-close saves passed'
        );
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
