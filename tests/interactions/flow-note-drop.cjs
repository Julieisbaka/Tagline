module.exports = async function runScenario({ vault, fs, path, assert, delay, js, wait, open }) {
  await open('Round.flow');
  await wait("!!document.querySelector('.flow-grid textarea')");
  const drop = (from, target) =>
    js(`(() => {
    const source = document.querySelector(${JSON.stringify(from)});
    const destination = document.querySelector(${JSON.stringify(target)});
    if (!source || !destination) throw new Error('Missing drag source or cell');
    const rect = destination.getBoundingClientRect();
    const transfer = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    const options = { bubbles: true, cancelable: true, dataTransfer: transfer,
      clientX: rect.left + 8, clientY: rect.top + 8 };
    destination.dispatchEvent(new DragEvent('dragover', options));
    destination.dispatchEvent(new DragEvent('drop', options));
    source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }));
  })()`);
  const cell = '.flow-grid tbody tr:first-child td:first-child';

  await drop('.tree-item[title="Beta.tagdoc"]', cell);
  await wait(
    "[...document.querySelectorAll('.flow-grid textarea')].some((item) => item.value.includes('[[Beta.tagdoc|Beta]]'))"
  );
  assert.equal(
    await js(
      "document.activeElement?.matches('.flow-grid textarea') && document.activeElement.dataset.row === '0' && document.activeElement.dataset.column === '0'"
    ),
    true,
    'the drop target stays focused and editable'
  );

  const beforeFolder = await js(
    "[...document.querySelectorAll('.flow-grid textarea')].map((item) => item.value).join('\\n')"
  );
  await drop('.tree-item[title="Nested"]', cell);
  assert.equal(
    await js(
      "[...document.querySelectorAll('.flow-grid textarea')].map((item) => item.value).join('\\n')"
    ),
    beforeFolder,
    'folder drags do not insert links'
  );

  for (let i = 0; i < 80; i++) {
    const flow = JSON.parse(await fs.readFile(path.join(vault, 'Round.flow'), 'utf8'));
    if (
      flow.sheets.some((sheet) =>
        sheet.rows.some((row) => row.some((value) => value.includes('[[Beta.tagdoc|Beta]]')))
      )
    ) {
      return;
    }
    if (i === 79) {
      assert.fail('Dragged note link was not saved in the flow');
    }
    await delay(50);
  }
};
