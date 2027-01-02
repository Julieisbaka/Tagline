module.exports = async function runScenario({
  win,
  wc,
  assert,
  delay,
  js,
  wait,
  click,
  button,
  open,
  point,
  press,
  context,
  saved,
}) {
  win.show({ focus: false });
  await wait(
    "!!document.querySelector('.onboarding-dialog') && document.querySelectorAll('.tree-item').length === 8"
  );
  assert.equal(
    await js("document.querySelector('.onboarding-dialog').getAttribute('aria-modal')"),
    'true'
  );
  assert.equal(
    await js(
      "JSON.parse(localStorage.getItem('tagline-settings')).internalFlags.hasSeenOnboarding"
    ),
    false
  );
  wc.enableDeviceEmulation({
    screenPosition: 'desktop',
    viewSize: { width: 640, height: 360 },
    deviceScaleFactor: 1,
  });
  await wait('window.innerWidth === 640 && window.innerHeight === 360');
  await js(
    "document.querySelector('.onboarding-footer .primary').scrollIntoView({ block: 'center' })"
  );
  assert.equal(
    await js(`(() => {
      const rect = document.querySelector('.onboarding-footer .primary').getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight;
    })()`),
    true,
    'onboarding controls are reachable in a short window'
  );
  wc.enableDeviceEmulation({
    screenPosition: 'desktop',
    viewSize: { width: 380, height: 600 },
    deviceScaleFactor: 1,
  });
  await wait('window.innerWidth === 380 && window.innerHeight === 600');
  await js(
    "document.querySelector('.onboarding-footer .primary').scrollIntoView({ block: 'center' })"
  );
  assert.equal(
    await js(`(() => {
      const dialog = document.querySelector('.onboarding-dialog').getBoundingClientRect();
      const button = document.querySelector('.onboarding-footer .primary').getBoundingClientRect();
      return dialog.left >= 0 && dialog.right <= innerWidth &&
        button.top >= 0 && button.bottom <= innerHeight;
    })()`),
    true,
    'onboarding controls are reachable on a narrow window'
  );
  wc.disableDeviceEmulation();
  for (let step = 1; step <= 3; step++) {
    await wait(
      `document.querySelector('.onboarding-progress')?.textContent.includes('Step ${step} of')`
    );
    await button('.onboarding-dialog .primary', step === 3 ? 'Get started' : 'Next');
  }
  await wait("!document.querySelector('.onboarding-dialog')");
  assert.equal(
    await js(
      "JSON.parse(localStorage.getItem('tagline-settings')).internalFlags.hasSeenOnboarding"
    ),
    true
  );
  await wait("document.querySelectorAll('.tree-item').length === 8");
  await open('Round.flow');
  await wait("!!document.querySelector('.flow-add-row')");
  await js("document.querySelector('.flow-grid textarea').focus()");
  assert.equal(
    await js("getComputedStyle(document.querySelector('.flow-grid textarea')).borderRadius"),
    '0px'
  );
  const rowHeights = () =>
    js(
      "[...document.querySelectorAll('.flow-grid tbody tr:first-child textarea')].map(el => el.offsetHeight)"
    );
  const columnWidths = await js(
    "[...document.querySelectorAll('.flow-grid thead th')].map(el => el.offsetWidth)"
  );
  const shortHeights = await rowHeights();
  await js(
    "window.__taglineTestShortHeights = [...document.querySelectorAll('.flow-grid tbody tr:first-child textarea')].map(el => el.offsetHeight)"
  );
  const setFirstCell = (value) => {
    let valueExpression;
    if (value === '') {
      valueExpression = "''";
    } else if (value === Array(12).fill('A long argument').join('\n')) {
      valueExpression = "Array(12).fill('A long argument').join('\\n')";
    } else if (value === 'wrapped argument '.repeat(25)) {
      valueExpression = "'wrapped argument '.repeat(25)";
    } else {
      throw new Error('Unsupported test cell value');
    }
    return js(`(() => {
      const cell = document.querySelector('.flow-grid textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(cell, ${valueExpression});
      cell.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  };
  await setFirstCell(Array(12).fill('A long argument').join('\n'));
  await wait("document.querySelector('.flow-grid textarea').offsetHeight > 200");
  const tallHeights = await rowHeights();
  assert.equal(new Set(tallHeights).size, 1, 'empty cells fill the tallest cell in their row');
  assert.deepEqual(
    await js("[...document.querySelectorAll('.flow-grid thead th')].map(el => el.offsetWidth)"),
    columnWidths,
    'row growth preserves fixed column widths'
  );
  await setFirstCell('');
  await wait(
    "[...document.querySelectorAll('.flow-grid tbody tr:first-child textarea')].every((el, index) => el.offsetHeight === window.__taglineTestShortHeights[index])"
  );
  assert.deepEqual(await rowHeights(), shortHeights, 'all cells shrink after removing long text');
  await setFirstCell('wrapped argument '.repeat(25));
  await wait(`document.querySelector('.flow-grid textarea').offsetHeight > ${shortHeights[0]}`);
  const wideHeight = (await rowHeights())[0];
  await js("document.querySelector('.flow-grid-wrap').style.width = '360px'");
  await wait(`document.querySelector('.flow-grid textarea').offsetHeight > ${wideHeight}`);
  assert.equal(
    new Set(await rowHeights()).size,
    1,
    'resizing remeasures wrapping for the whole row'
  );
  await js("document.querySelector('.flow-grid-wrap').style.width = ''");
  await wait(`document.querySelector('.flow-grid textarea').offsetHeight === ${wideHeight}`);
  await setFirstCell('');
  await wait(
    "[...document.querySelectorAll('.flow-grid tbody tr:first-child textarea')].every((el, index) => el.offsetHeight === window.__taglineTestShortHeights[index])"
  );
  await delay(200);
  await js("document.querySelector('.flow-grid textarea')?.blur()");
  await wait("!document.querySelector('.flow-grid textarea')");
  assert.equal(
    await js(`(() => {
      const cell = document.querySelector('.flow-cell-preview');
      cell.focus();
      return !cell.hasAttribute('title') && !cell.hasAttribute('data-edit-hint') &&
        ['none', 'normal'].includes(getComputedStyle(cell, '::after').content) &&
        cell.getAttribute('aria-keyshortcuts') === 'Enter F2';
    })()`),
    true,
    'cell previews have no hover hint and retain keyboard shortcut metadata'
  );
  await js("document.querySelector('.flow-add-row').scrollIntoView({ block: 'center' })");
  await wait(`(() => {
    const r = document.querySelector('.flow-add-row').getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  })()`);
  for (const [fx, fy] of [
    [0.5, 0.001],
    [0.001, 0.5],
    [0.999, 0.5],
  ]) {
    const count = await js("document.querySelectorAll('.flow-grid tbody tr').length");
    const hit = await point('.flow-add-row', fx, fy);
    // Electron takes integer coordinates; rounding can put an edge click outside.
    const pixel = await js(`(() => {
      const box = document.querySelector('.flow-add-row').getBoundingClientRect();
      return {
        x: Math.min(Math.ceil(box.right) - 6, Math.max(Math.ceil(box.left) + 5, ${hit.x})),
        y: Math.min(Math.ceil(box.bottom) - 6, Math.max(Math.ceil(box.top) + 5, ${hit.y}))
      };
    })()`);
    await press(pixel);
    assert.equal(
      await js("document.querySelectorAll('.flow-grid tbody tr').length"),
      count + 1,
      'full add-row button must activate'
    );
  }
  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    cell.focus();
    const data = new DataTransfer(); data.setData('text/plain', 'claim\\tanswer\\nimpact\\tresponse');
    cell.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  })()`);
  await wait(
    'document.querySelector(\'.flow-cell-preview[data-row="1"][data-column="1"]\')?.textContent.trim() === \'response\''
  );
  assert.equal(await js("document.querySelectorAll('.flow-grid .cell-selected').length"), 4);
  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    const data = new DataTransfer();
    cell.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }));
    window.copiedCells = data.getData('text/plain');
  })()`);
  assert.equal(await js('window.copiedCells'), 'claim\tanswer\nimpact\tresponse');
  await js(
    `document.querySelector('.flow-grid textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`
  );
  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    cell.focus();
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
  })()`);
  await wait("document.querySelectorAll('.flow-grid .cell-selected').length === 2");
  await js(
    `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }))`
  );
  await wait("document.querySelectorAll('.flow-grid .cell-selected').length === 4");
  await context('.flow-grid td.cell-selected');
  assert.equal(
    await js("document.querySelector('.context-menu').parentElement === document.body"),
    true
  );
  await js('window.focus()');
  await button('.context-menu button', 'Cut cells');
  const expectedCut = 'claim\tanswer\nimpact\tresponse';
  let actualCut = '';
  for (let i = 0; i < 400; i++) {
    actualCut = (await require('electron').clipboard.readText()).replace(/\r\n/g, '\n');
    const cleared = await js(`(() => [...document.querySelectorAll('.flow-grid tbody tr')]
      .slice(0, 2).every(row => [...row.querySelectorAll('td')].slice(0, 2).every(td => {
        const value = td.querySelector('textarea')?.value ?? td.querySelector('.flow-cell-preview')?.textContent.trim();
        return !value || value === '…';
      })) )()`);
    if (actualCut === expectedCut && cleared) {
      break;
    }
    await delay(50);
  }
  assert.equal(actualCut, expectedCut);
  assert.equal(
    await js(`(() => [...document.querySelectorAll('.flow-grid tbody tr')]
      .slice(0, 2).every(row => [...row.querySelectorAll('td')].slice(0, 2).every(td => {
        const value = td.querySelector('textarea')?.value ?? td.querySelector('.flow-cell-preview')?.textContent.trim();
        return !value || value === '…';
      })) )()`),
    true,
    'Cut cells clears the selected range'
  );
  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(cell, 'normal text');
    cell.dispatchEvent(new Event('input', { bubbles: true }));
    cell.focus(); cell.setSelectionRange(0,6);
  })()`);
  await context('.flow-grid textarea');
  await wait(
    "[...document.querySelectorAll('.context-menu button')].some(el => el.textContent === 'Copy')"
  );
  await button('.context-menu button', 'Copy');
  await delay(100);
  assert.equal(await require('electron').clipboard.readText(), 'normal');
  await require('electron').clipboard.writeText('edited');
  await context('.flow-grid textarea');
  await button('.context-menu button', 'Paste');
  await wait("document.querySelector('.flow-grid textarea').value === 'edited text'");
  await js("document.querySelector('.flow-grid textarea').setSelectionRange(0,1)");
  await context('.flow-grid textarea');
  await button('.context-menu button', 'Undo');
  await wait("document.querySelector('.flow-grid textarea').value === 'normal text'");
  await context('.flow-grid textarea');
  await button('.context-menu button', 'Redo');
  await wait("document.querySelector('.flow-grid textarea').value === 'edited text'");
  await js(
    `document.querySelector('.flow-grid textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`
  );
  await js(
    "window.confirm = () => { throw new Error('Native confirmations must not be used'); }; true"
  );
  await click('.flow-grid th button[title="Remove column"]');
  await wait("!!document.querySelector('.confirm-dialog')");
  await button('.confirm-dialog button', 'Cancel');
  assert.equal(await js("document.querySelectorAll('.flow-grid thead input').length"), 2);
  await click('.flow-grid th button[title="Remove column"]');
  await wait("!!document.querySelector('.confirm-dialog')");
  await button('.confirm-dialog button.danger', 'Delete column');
  await wait("document.querySelectorAll('.flow-grid thead input').length === 1");
  await button('.note-actions button', 'History');
  await wait("!!document.querySelector('.history-json-preview .cm-content span')");
  assert.equal(
    await js("document.querySelector('.history-json-preview .cm-content').isContentEditable"),
    false
  );
  await button('.history-dialog button', 'Close');
  await click('.ribbon-settings-button');
  await wait("!!document.querySelector('.settings')");
  await js(`document.querySelector('.settings-search input').focus()`);
  await context('.settings-search input');
  await wait("document.querySelector('.context-menu').contains(document.activeElement)");
  await js(
    "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))"
  );
  await wait("!document.querySelector('.context-menu')");
  assert.ok(
    await js("!!document.querySelector('.settings')"),
    'Escape closes the text menu, not its parent dialog'
  );
  assert.ok(
    await js("document.activeElement.matches('.settings-search input')"),
    'a nested menu returns focus to its input'
  );
  await click('[data-section="editors"]');
  assert.equal(await saved('separateNegativeBlock'), false);
  await click('[data-setting="separateNegativeBlock"]');
  await wait('document.querySelector(\'[data-setting="separateNegativeBlock"]\').checked');
  await button('.settings button', 'Done');
  await click('.sidebar-header [aria-label="New flow"]');
  await wait("document.querySelectorAll('.flow-grid thead input').length === 8");
  assert.deepEqual(
    await js("[...document.querySelectorAll('.flow-grid thead input')].map(el => el.value)"),
    ['1AC', '1NC', '2AC', '2NC', '1NR', '1AR', '2NR', '2AR']
  );
  await open('Round.flow');
  await wait("document.querySelectorAll('.flow-grid thead input').length === 1");
  await click('.ribbon-settings-button');
  await wait("!!document.querySelector('.settings')");
  await click('[data-section="editors"]');
  await click('[data-setting="separateNegativeBlock"]');
  await button('.settings button', 'Done');
};
