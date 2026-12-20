module.exports = async function runScenario({
  assert,
  js,
  wait,
  open,
  point,
  press,
  delay,
  context,
  button,
}) {
  await open('Sizing.flow');
  await wait("!!document.querySelector('.flow-grid textarea')");
  const firstRow = '.flow-grid tbody tr:first-child';
  const blankCell = `${firstRow} [data-column="1"]`;
  const height = () =>
    js(`document.querySelector(${JSON.stringify(firstRow)}).getBoundingClientRect().height`);
  const initialHeight = await height();
  await press(await point(blankCell));
  await wait(`document.querySelector(${JSON.stringify(blankCell)}).tagName === 'TEXTAREA'`);
  await delay(200);
  assert.ok(Math.abs((await height()) - initialHeight) < 3, 'blank lines must not expand the row');
  assert.equal(
    await js(`JSON.stringify(document.querySelector(${JSON.stringify(blankCell)}).value)`),
    JSON.stringify('\n'.repeat(40))
  );
  assert.equal(
    await js(`getComputedStyle(document.querySelector(${JSON.stringify(blankCell)})).outlineStyle`),
    'none'
  );
  assert.notEqual(
    await js(
      `getComputedStyle(document.querySelector(${JSON.stringify(blankCell)}).closest('td')).boxShadow`
    ),
    'none'
  );

  const longCell = '.flow-grid tbody tr:nth-child(2) [data-column="0"]';
  await press(await point(longCell));
  await wait(`document.querySelector(${JSON.stringify(longCell)}).tagName === 'TEXTAREA'`);
  const metrics = await js(
    `(() => { const el = document.querySelector(${JSON.stringify(longCell)}); return { height: el.getBoundingClientRect().height, scrollHeight: el.scrollHeight, value: el.value }; })()`
  );
  assert.ok(metrics.height <= 321, 'long cells must remain bounded');
  assert.ok(metrics.scrollHeight > metrics.height, 'long text must remain scrollable');
  assert.equal(metrics.value, 'long\n'.repeat(80));

  const scrollMetrics = () =>
    js(`(() => {
      const wrap = document.querySelector('.flow-grid-wrap');
      const cell = document.querySelector(${JSON.stringify(longCell)});
      const rows = [...document.querySelectorAll('.flow-grid tbody tr')].slice(0, 3).map((row) =>
        [...row.querySelectorAll('textarea, .flow-cell-preview')].map((el) => ({
          h: Math.round(el.getBoundingClientRect().height),
          inline: el.style.height,
          len: (el.value ?? el.textContent ?? '').length,
        }))
      );
      return { top: wrap.scrollTop, height: wrap.scrollHeight, view: wrap.clientHeight, cell: cell.getBoundingClientRect().height, inline: cell.style.height, rows };
    })()`);
  const scrollTop = () => js("document.querySelector('.flow-grid-wrap').scrollTop");
  await js("document.querySelector('.flow-grid-wrap').scrollTop = 99999");
  await delay(100);
  const bottom = await scrollTop();
  const before = await scrollMetrics();
  assert.ok(bottom > 0, 'the long flow should be scrollable');
  await js(`(() => {
    const el = document.querySelector(${JSON.stringify(longCell)});
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, el.value + 'x');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await delay(250);
  const afterBottom = await scrollTop();
  const after = await scrollMetrics();
  const distanceFromBottom = (metrics) =>
    Math.max(0, metrics.height - metrics.top - metrics.view);
  assert.ok(
    distanceFromBottom(before) < 3,
    `before remeasurement, the grid must be at the bottom before=${JSON.stringify(before)} after=${JSON.stringify(after)}`
  );
  assert.ok(
    distanceFromBottom(after) < 3,
    `remeasuring cells must not leave the bottom (${bottom} -> ${afterBottom}) before=${JSON.stringify(before)} after=${JSON.stringify(after)}`
  );
  await js("document.querySelector('.flow-grid-wrap').scrollTop = 0");
  await delay(100);
  await js(`(() => {
    const el = document.querySelector(${JSON.stringify(longCell)});
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, el.value + 'y');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await delay(250);
  assert.equal(await scrollTop(), 0, 'remeasuring cells must not shift the scroll at the top');

  await context(longCell);
  assert.ok(
    await js(
      "[...document.querySelectorAll('.context-menu button')].some(el => el.textContent.trim() === 'Link card here')"
    ),
    'flow actions must own the textarea context menu'
  );
  await button('.context-menu button', 'Link card here');
  await wait("!!document.querySelector('.flow-card-picker')");
  assert.equal(await js("document.querySelectorAll('.context-menu').length"), 0);
  await button('.flow-card-picker button', 'Cancel');
  await wait("!document.querySelector('.flow-card-picker')");
};
