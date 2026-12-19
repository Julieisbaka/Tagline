module.exports = async function runScenario({
  vault,
  fs,
  path,
  assert,
  delay,
  js,
  wait,
  open,
  click,
}) {
  const { tagdoc, heading } = require('../helpers/tagdoc.cjs');
  await fs.mkdir(path.join(vault, 'Nested'));
  await fs.writeFile(path.join(vault, 'Nested', 'Beta.tagdoc'), tagdoc([heading('Nested Beta')]));
  await click('.sidebar-header [aria-label="Refresh"]');
  for (let i = 0; i < 400; i++) {
    if (
      await js(
        "document.querySelector('.sidebar-header [aria-label=\"Refresh\"]')?.getAttribute('aria-busy') === 'false'"
      )
    ) {
      break;
    }
    await delay(50);
  }
  await click('.tree-item[title="Nested"]');
  await wait('!!document.querySelector(\'.tree-item[title="Nested/Beta.tagdoc"]\')');
  await open('Alpha.tagdoc');
  await wait("!!document.querySelector('.visual-document p')");
  const originalText = await js(`(() => {
    const text = (node) => node.type === 'text' ? node.text : (node.content || []).map(text).join('');
    return text(document.querySelector('.visual-document').editor.getJSON());
  })()`);

  const drop = (from, target) =>
    js(`(() => {
    const source = document.querySelector(${JSON.stringify(from)});
    const destination = document.querySelector(${JSON.stringify(target)});
    if (!source || !destination) throw new Error('Missing drag source or editor');
    const rect = destination.getBoundingClientRect();
    const transfer = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    const options = { bubbles: true, cancelable: true, dataTransfer: transfer,
      clientX: rect.left + 12, clientY: rect.top + Math.min(rect.height / 2, 8) };
    destination.dispatchEvent(new DragEvent('dragover', options));
    destination.dispatchEvent(new DragEvent('drop', options));
    source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }));
  })()`);

  await drop('.tree-item[title="Nested/Beta.tagdoc"]', '.visual-document p');
  await wait(
    '!!document.querySelector(\'.visual-document [data-wiki-link][data-target="Nested/Beta.tagdoc"]\')'
  );
  const beforeFolder = await js(
    "JSON.stringify(document.querySelector('.visual-document').editor.getJSON())"
  );
  await drop('.tree-item[title="Nested"]', '.visual-document p');
  assert.equal(
    await js("JSON.stringify(document.querySelector('.visual-document').editor.getJSON())"),
    beforeFolder,
    'folder drags do not insert links'
  );

  await js(`document.querySelector('.tree-item[title="Beta.tagdoc"]').dispatchEvent(
    new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
  await wait('!!document.querySelector(\'.tab[title="Beta.tagdoc"]\')');
  await click('.tab[title="Alpha.tagdoc"]');
  await wait("!!document.querySelector('.visual-document p')");
  await drop('.tab[title="Beta.tagdoc"]', '.visual-document p');
  await wait(
    '!!document.querySelector(\'.visual-document p [data-wiki-link][data-target="Beta.tagdoc"]\')'
  );
  assert.equal(
    await js(`(() => {
      const text = (node) => node.type === 'text' ? node.text : (node.content || []).map(text).join('');
      return text(document.querySelector('.visual-document').editor.getJSON());
    })()`),
    originalText,
    'the visual drop preserves existing evidence'
  );
  for (let i = 0; i < 80; i++) {
    const text = await fs.readFile(path.join(vault, 'Alpha.tagdoc'), 'utf8');
    const document = JSON.parse(text);
    const nodes = document.content.content.flatMap((node) => node.content || []);
    if (
      nodes.some(
        (node) => node.type === 'wikiLink' && node.attrs.target === 'Nested/Beta.tagdoc'
      ) &&
      nodes.some((node) => node.type === 'wikiLink' && node.attrs.target === 'Beta.tagdoc')
    ) {
      return;
    }
    await delay(50);
  }
  assert.fail('dragged links were not saved in the note');
};
