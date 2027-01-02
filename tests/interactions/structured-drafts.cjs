module.exports = async function runScenario({
  assert,
  js,
  wait,
  open,
  click,
  context,
  button,
  delay,
  fs,
  path,
  vault,
}) {
  await open('Drafts.flow');
  await wait("!!document.querySelector('.flow-grid th input')");
  await js(`document.querySelector('.flow-sheet-select').dispatchEvent(
    new MouseEvent('dblclick', { bubbles: true }))`);
  await wait("!!document.querySelector('.flow-sheet-input')");
  await js(`(() => {
    const column = document.querySelector('.flow-grid th input');
    const rename = document.querySelector('.flow-sheet-input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(column, 'Rename draft');
    column.dispatchEvent(new Event('input', { bubbles: true }));
    rename.value = 'Renamed';
    column.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    rename.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  })()`);
  await wait("document.querySelector('.flow-sheet-select')?.textContent === 'Renamed'");
  assert.equal(await js("document.querySelector('.flow-grid th input').value"), 'Rename draft');
  await js(`document.querySelector('.flow-grid th input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-sheet-select')?.textContent === 'Case'");
  assert.equal(await js("document.querySelector('.flow-grid th input').value"), 'Rename draft');
  await js(`document.querySelector('.flow-grid th input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-grid th input').value === '1AC'");
  await js(`document.querySelector('.flow-grid th input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-grid th input').value === 'Rename draft'");
  await js(`document.querySelector('.flow-grid th input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-sheet-select')?.textContent === 'Renamed'");
  assert.equal(await js("document.querySelector('.flow-grid th input').value"), 'Rename draft');
  await js(`document.querySelector('.flow-grid th input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-sheet-select')?.textContent === 'Case'");
  await js(`document.querySelector('.flow-grid th input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-grid th input').value === '1AC'");
  await click('.flow-grid [data-row="0"][data-column="0"]');
  await wait("!!document.querySelector('.flow-grid textarea')");
  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    cell.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(cell, 'Cell before rename');
    cell.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.flow-sheet-select').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  })()`);
  await wait("!!document.querySelector('.flow-sheet-input')");
  await js(`(() => {
    const input = document.querySelector('.flow-sheet-input');
    input.value = 'Cell sheet';
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  })()`);
  await wait("document.querySelector('.flow-sheet-select')?.textContent === 'Cell sheet'");
  await wait(
    'document.querySelector(\'.flow-grid [data-row="0"][data-column="0"]\').textContent.includes(\'Cell before rename\')'
  );
  await js(`document.querySelector('.flow-grid th input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-sheet-select')?.textContent === 'Case'");
  await wait(
    'document.querySelector(\'.flow-grid [data-row="0"][data-column="0"]\').textContent.includes(\'Cell before rename\')'
  );
  await click('.flow-grid [data-row="0"][data-column="0"]');
  await wait("document.querySelector('.flow-grid textarea')?.value === 'Cell before rename'");
  await js(`document.querySelector('.flow-grid textarea').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-grid textarea')?.value === ''");
  await js(`(() => {
    const input = document.querySelector('.flow-grid th input');
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'Edited'); input.dispatchEvent(new Event('input', { bubbles: true }));
    setter.call(input, 'Edited column'); input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
  })()`);
  await wait("document.querySelector('.flow-grid th input').value === '1AC'");
  await js(`document.querySelector('.flow-grid th input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-grid th input').value === 'Edited column'");

  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    cell.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(cell, 'First draft');
    cell.dispatchEvent(new Event('input', { bubbles: true }));
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
  })()`);
  await wait("document.querySelectorAll('.flow-grid tbody tr').length === 2");
  assert.ok(
    await js(
      "document.querySelector('.flow-grid tbody tr:first-child').textContent.includes('First draft')"
    )
  );
  await js(`(() => {
    const input = document.querySelector('.flow-grid th input');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Column draft');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const button = document.querySelector('.flow-grid th[ class="flow-actions"] button');
    button.focus(); button.click();
  })()`);
  await wait("document.querySelectorAll('.flow-grid th input').length === 2");
  assert.equal(await js("document.querySelector('.flow-grid th input').value"), 'Column draft');
  await click('.flow-grid tbody tr:nth-child(2) [data-column="0"]');
  await wait("!!document.querySelector('.flow-grid tbody tr:nth-child(2) textarea')");
  await js(`(() => {
    const cell = document.querySelector('.flow-grid tbody tr:nth-child(2) textarea');
    cell.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(cell, 'Kept row');
    cell.dispatchEvent(new Event('input', { bubbles: true }));
    const button = document.querySelector('.flow-grid tbody tr:first-child [title="Remove row"]');
    button.focus(); button.click();
  })()`);
  await wait("document.querySelectorAll('.flow-grid tbody tr').length === 1");
  assert.equal(await js("document.querySelector('.flow-grid textarea').value"), 'Kept row');
  await js(`(() => {
    const input = document.querySelectorAll('.flow-grid th input')[1];
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Kept column');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const button = document.querySelector('.flow-grid th [title="Remove column"]');
    button.focus(); button.click();
  })()`);
  await wait("!!document.querySelector('.confirm-dialog')");
  await button('.confirm-dialog button.danger', 'Delete column');
  await wait("document.querySelectorAll('.flow-grid th input').length === 1");
  assert.equal(await js("document.querySelector('.flow-grid th input').value"), 'Kept column');

  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    cell.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(cell, 'Copy draft');
    cell.dispatchEvent(new Event('input', { bubbles: true }));
    const data = new DataTransfer();
    cell.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }));
    window.draftClipboard = data.getData('text/plain');
  })()`);
  assert.equal(await js('window.draftClipboard'), 'Copy draft');
  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(cell, 'Cut draft');
    cell.dispatchEvent(new Event('input', { bubbles: true }));
    const data = new DataTransfer();
    cell.dispatchEvent(new ClipboardEvent('cut', { bubbles: true, cancelable: true, clipboardData: data }));
    window.draftClipboard = data.getData('text/plain');
  })()`);
  assert.equal(await js('window.draftClipboard'), 'Cut draft');
  await wait("document.querySelector('.flow-grid textarea').value === ''");
  await js(`document.querySelector('.flow-grid textarea').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-grid textarea').value === 'Cut draft'");

  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(cell, 'Before paste');
    cell.dispatchEvent(new Event('input', { bubbles: true }));
    const data = new DataTransfer();
    data.setData('text/plain', 'Cut draft\\tPasted');
    cell.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  })()`);
  await wait("document.querySelectorAll('.flow-grid th input').length === 2");
  assert.equal(await js("document.querySelector('.flow-grid textarea').value"), 'Cut draft');
  assert.equal(
    await js(
      'document.querySelector(\'.flow-grid [data-row="0"][data-column="1"]\').textContent.trim()'
    ),
    'Pasted'
  );
  await js(`document.querySelector('.flow-grid textarea').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-grid textarea').value === 'Before paste'");
  await wait("document.querySelectorAll('.flow-grid th input').length === 1");

  await js(`document.querySelector('.flow-grid textarea').dispatchEvent(
    new PointerEvent('pointerdown', { button: 0, bubbles: true }))`);
  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(cell, 'Before clear');
    cell.dispatchEvent(new Event('input', { bubbles: true }));
    window.dispatchEvent(new CustomEvent('workspace-action', { detail: 'flow-clear-selection' }));
  })()`);
  await wait("document.querySelector('.flow-grid textarea').value === ''");
  await js(`document.querySelector('.flow-grid textarea').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await wait("document.querySelector('.flow-grid textarea').value === 'Before clear'");

  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    const data = new DataTransfer();
    data.setData('text/plain', 'Before clear\\tSecond');
    cell.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  })()`);
  await wait("document.querySelectorAll('.flow-grid th input').length === 2");
  await js(`(() => {
    const cell = document.querySelector('.flow-grid textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(cell, 'Keep this draft');
    cell.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await context('.flow-grid [data-row="0"][data-column="1"]');
  await button('.context-menu button', 'Clear cell');
  await wait(
    'document.querySelector(\'.flow-grid [data-row="0"][data-column="1"]\')?.value === \'\''
  );
  assert.equal(
    await js(
      'document.querySelector(\'.flow-grid [data-row="0"][data-column="0"]\').textContent.trim()'
    ),
    'Keep this draft'
  );

  await open('Drafts.canvas');
  await wait('!!document.querySelector(\'[data-node-id="group"] [aria-label="Group label"]\')');
  await js(`(() => {
    const input = document.querySelector('[data-node-id="group"] input');
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'Edited'); input.dispatchEvent(new Event('input', { bubbles: true }));
    setter.call(input, 'Edited group'); input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
  })()`);
  await wait("document.querySelector('[data-node-id=\"group\"] input').value === 'Original'");
  await js(`document.querySelector('[data-node-id="group"] input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true }))`);
  await wait("document.querySelector('[data-node-id=\"group\"] input').value === 'Edited group'");

  await js(`(() => {
    const input = document.querySelector('[data-node-id="group"] input');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Before add');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const button = [...document.querySelectorAll('.canvas-toolbar button')]
      .find((item) => item.textContent === 'Add text');
    button.focus(); button.click();
  })()`);
  await wait("document.querySelectorAll('.canvas-node').length === 4");
  assert.equal(
    await js('document.querySelector(\'[data-node-id="group"] input\').value'),
    'Before add'
  );
  await js("window.dispatchEvent(new CustomEvent('workspace-action', { detail: 'canvas-undo' }))");
  await wait("document.querySelectorAll('.canvas-node').length === 3");
  assert.equal(
    await js('document.querySelector(\'[data-node-id="group"] input\').value'),
    'Before add'
  );
  await js("window.dispatchEvent(new CustomEvent('workspace-action', { detail: 'canvas-undo' }))");
  await wait("document.querySelector('[data-node-id=\"group\"] input').value === 'Edited group'");

  await js(`(() => {
    const input = document.querySelector('[data-node-id="file"] input');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Alpha.tagdoc');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait('!document.querySelector(\'[data-node-id="file"] .canvas-open-file\').disabled');
  await js(`(() => {
    const button = document.querySelector('[data-node-id="file"] .canvas-open-file');
    button.focus(); button.click();
  })()`);
  await wait("document.querySelector('.tab.active').title === 'Alpha.tagdoc'");
  await open('Drafts.canvas');
  await js(`(() => {
    const input = document.querySelector('[data-node-id="file"] [aria-label="File subpath"]');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '#Claim');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await js(`(() => {
    const button = document.querySelector('[data-node-id="file"] .canvas-open-file');
    button.focus(); button.click();
  })()`);
  await wait("document.querySelector('.tab.active').title === 'Alpha.tagdoc'");
  await wait(
    "document.querySelector('.visual-document')?.editor?.state.selection.$from.parent.textContent === 'Claim'"
  );
  await open('Drafts.canvas');
  await js(`(() => {
    const input = document.querySelector('[data-node-id="file"] input');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Beta.tagdoc');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(
    "document.querySelector('[data-node-id=\"file\"] .canvas-open-file').textContent === 'Beta.tagdoc'"
  );
  await js(`(() => {
    const button = document.querySelector('[data-node-id="file"] .canvas-open-file');
    button.focus(); button.click();
  })()`);
  await wait("document.querySelector('.tab.active').title === 'Beta.tagdoc'");
  await open('Drafts.canvas');
  await js(`(() => {
    const input = document.querySelector('[data-node-id="link"] input');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '[[Alpha#Claim|Current]]');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(
    "document.querySelector('[data-node-id=\"link\"] .canvas-open-file').textContent === 'Current'"
  );
  await js(`(() => {
    const button = document.querySelector('[data-node-id="link"] .canvas-open-file');
    button.focus(); button.click();
  })()`);
  await wait("document.querySelector('.tab.active').title === 'Alpha.tagdoc'");
  await open('Drafts.canvas');
  await js(`(() => {
    const input = document.querySelector('[data-node-id="link"] input');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'https://example.com/new');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(
    "document.querySelector('[data-node-id=\"link\"] .canvas-open-file').textContent === 'https://example.com/new'"
  );
  assert.equal(
    await js('document.querySelector(\'[data-node-id="link"] .canvas-open-file\').disabled'),
    false
  );

  await open('Drafts.tagdoc');
  await wait('!!document.querySelector(\'[aria-label="Value for title"]\')');
  await wait('!!document.querySelector(\'[aria-label="JSON value for details"]\')');
  await js(`(() => {
    const input = document.querySelector('[aria-label="JSON value for details"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '{"reviewed": true, "sources": [1, null, 3]}');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await button('.note-property:has([aria-label="JSON value for details"]) button', 'Apply');
  await delay(800);
  assert.deepEqual(
    JSON.parse(await fs.readFile(path.join(vault, 'Drafts.tagdoc'), 'utf8')).metadata.details,
    { reviewed: true, sources: [1, null, 3] }
  );
  await js(`(() => {
    const input = document.querySelector('[aria-label="JSON value for details"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '{"reviewed":');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await button('.note-property:has([aria-label="JSON value for details"]) button', 'Apply');
  await wait(
    '!!document.querySelector(\'.note-property:has([aria-label="JSON value for details"]) [role="alert"]\')'
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(path.join(vault, 'Drafts.tagdoc'), 'utf8')).metadata.details,
    { reviewed: true, sources: [1, null, 3] }
  );
  await button('.note-property:has([aria-label="JSON value for details"]) button', 'Cancel');
  await js(`(() => {
    const input = document.querySelector('[aria-label="JSON value for tags"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '["policy"]');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await button('.note-property:has([aria-label="JSON value for tags"]) button', 'Apply');
  await wait('!!document.querySelector(\'[aria-label="Remove tag policy"]\')');
  await js(`(() => {
    const input = document.querySelector('[aria-label="Value for title"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Cancelled');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await button('.note-property button', 'Cancel');
  assert.equal(
    await js('document.querySelector(\'[aria-label="Value for title"]\').value'),
    'Before'
  );
  await js(`(() => {
    const input = document.querySelector('[aria-label="Value for title"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'After');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await button('.note-property button', 'Apply');
  await wait("document.querySelector('[aria-label=\"Value for title\"]').value === 'After'");
  assert.ok(await js("document.querySelector('.visual-document').textContent.includes('Body')"));
  await js(`(() => {
    const input = document.querySelector('[aria-label="Value for title"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Pending');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await open('Drafts.flow');
  await open('Drafts.tagdoc');
  await wait("document.querySelector('[aria-label=\"Value for title\"]')?.value === 'Pending'");
  await delay(800);
  await js(`(() => {
    const input = document.querySelector('[aria-label="Value for title"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Unload draft');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(
    await js("!window.dispatchEvent(new Event('beforeunload', { cancelable: true }))"),
    true
  );
  await delay(800);
  assert.equal(
    JSON.parse(await fs.readFile(path.join(vault, 'Drafts.tagdoc'), 'utf8')).metadata.title,
    'Unload draft'
  );
  await js(`(() => {
    const input = document.querySelector('[aria-label="Value for count"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(
    await js("!window.dispatchEvent(new Event('beforeunload', { cancelable: true }))"),
    true
  );
  await js(`document.querySelector('[aria-label="Value for count"]').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true }))`);
  assert.equal(await js('document.querySelector(\'[aria-label="Editor mode"]\').value'), 'visual');
  await wait('!!document.querySelector(\'.note-property-number [role="alert"]\')');
  await click('.tree-item[title="Drafts.flow"]');
  await delay(100);
  assert.equal(await js("document.querySelector('.tab.active').title"), 'Drafts.tagdoc');
  await wait('!!document.querySelector(\'.note-property-number [role="alert"]\')');
  await click('.note-property-number button:last-of-type');
  await js(`(() => {
    const input = document.querySelector('.note-property-add input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'temporary');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await click('.note-property-add button');
  await wait('!!document.querySelector(\'[aria-label="Value for temporary"]\')');
  await js(`(() => {
    const input = document.querySelector('[aria-label="Value for temporary"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'draft');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await button('.note-property:has([aria-label="Value for temporary"]) button', 'Cancel');
  await click('[aria-label="Remove property temporary"]');
  await wait('!document.querySelector(\'[aria-label="Value for temporary"]\')');
  await delay(100);
  assert.equal(await js('!!document.querySelector(\'[aria-label="Value for temporary"]\')'), false);
  await open('Alpha.tagdoc');
  await delay(500);
  for (const name of ['Drafts.tagdoc', 'Drafts.canvas', 'Drafts.flow']) {
    await fs.unlink(path.join(vault, name));
  }
  await click('.sidebar-header [aria-label="Refresh"]');
  await wait('!document.querySelector(\'.tree-item[title="Drafts.tagdoc"]\')');
};
