const { test } = require('node:test');
const assert = require('node:assert/strict');

test('shared UI kit renders safe labels, control associations and validated progress in React', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createUiKit } = await import('../src/lib/ui/uiKit.js');
  let id = 0;
  const kit = createUiKit(
    (tag, props, children) => createElement(tag, props, ...children),
    (error) => {
      throw error;
    },
    () => `field-${++id}`
  );
  const html = renderToStaticMarkup(
    kit.group({
      label: 'Research',
      children: [
        kit.field({
          label: '<b>Title</b>',
          name: 'title',
          value: 'Draft',
          required: true,
          description: 'Choose a title',
        }),
        kit.toggle({ label: 'Enabled', checked: true }),
        kit.progress({ label: 'Importing', value: 30 }),
        kit.button({ label: 'Remove', variant: 'danger' }),
      ],
    })
  );
  assert.match(html, /&lt;b&gt;Title&lt;\/b&gt;/);
  assert.match(html, /for="field-1"/);
  assert.match(html, /aria-describedby="field-1-description"/);
  assert.match(html, /type="checkbox"[^>]*checked/);
  assert.match(html, /aria-label="Importing"/);
  assert.throws(() => kit.progress({ label: 'Import', value: 101 }), /progress/);
  assert.throws(() => kit.button({ label: 'Bad', variant: 'unknown' }), /variant/);
});
