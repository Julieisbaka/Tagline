const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('translations have matching keys and preserve every interpolation', () => {
  const { parseDocument } = require('yaml');
  for (const file of [path.join(__dirname, '../extensions/tagline-spanish/es.json')]) {
    const source = fs.readFileSync(file, 'utf8');
    JSON.parse(source);
    const document = parseDocument(source, { uniqueKeys: true });
    assert.deepEqual(
      document.errors.map((error) => error.message),
      [],
      `${path.basename(file)} must not contain duplicate keys`
    );
  }
  const es = require('../extensions/tagline-spanish/es.json');
  assert.ok(Object.keys(es).length > 0);
  for (const catalog of [es]) {
    for (const [key, translation] of Object.entries(catalog)) {
      assert.ok(typeof translation === 'string');
      assert.deepEqual(
        (key.match(/\{\w+\}/g) || []).sort(),
        (translation.match(/\{\w+\}/g) || []).sort(),
        key
      );
    }
  }
});

const luminance = (hex) => {
  const rgb = hex
    .slice(1)
    .match(/../g)
    .map((n) => {
      const v = parseInt(n, 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
};
const contrast = (a, b) => {
  const l = [luminance(a), luminance(b)].sort((a, b) => b - a);
  return (l[0] + 0.05) / (l[1] + 0.05);
};

test('all themes share tokens; high contrast text meets 7:1 on major surfaces', () => {
  const themes = [
    ...fs
      .readdirSync(path.join(__dirname, '../src/themes'))
      .map((file) =>
        JSON.parse(fs.readFileSync(path.join(__dirname, '../src/themes', file), 'utf8'))
      ),
    ...fs
      .readdirSync(path.join(__dirname, '../extensions/high-contrast-themes/themes'))
      .map((file) =>
        JSON.parse(
          fs.readFileSync(
            path.join(__dirname, '../extensions/high-contrast-themes/themes', file),
            'utf8'
          )
        )
      ),
  ];
  for (const theme of themes) {
    assert.equal(theme.version, 1);
    assert.deepEqual(Object.keys(theme.colors).sort(), Object.keys(themes[0].colors).sort());
    assert.ok(
      contrast(theme.colors['text-strong'], theme.colors['bg-hover']) >= 4.5,
      `${theme.id}: selected widget text/background`
    );
    if (theme.metadata?.accessibility?.contrast !== 'high') {
      continue;
    }
    for (const color of [
      'text',
      'text-muted',
      'text-faint',
      'accent',
      'aff',
      'neg',
      'warning',
      'h1',
      'h2',
      'h3',
      'h4',
    ]) {
      for (const bg of ['bg', 'bg-secondary', 'bg-elevated', 'bg-hover']) {
        assert.ok(
          contrast(theme.colors[color], theme.colors[bg]) >= 7,
          `${theme.id}: ${color}/${bg}`
        );
      }
    }
    assert.ok(contrast(theme.colors['accent-text'], theme.colors.accent) >= 7);
    assert.ok(contrast(theme.colors['highlight-text'], theme.colors['highlight-bg']) >= 7);
  }
});

test('theme variables expose CSS values and reject malformed or network-loading overrides', async () => {
  const { validateTheme } = await import('../src/lib/ui/themes.js');
  const value = {
    version: 1,
    name: 'Custom',
    mode: 'dark',
    colors: {},
    variables: {
      'font-ui': '"Example", sans-serif',
      'editor-font-size': '20px',
      'future-token': 'calc(100% - 20px)',
      accent: 'var(--text)',
    },
  };
  assert.deepEqual(validateTheme(value).variables, value.variables);
  assert.deepEqual(validateTheme({ ...value, variables: undefined }).variables, {});
  for (const variables of [
    [],
    null,
    { '--font-ui': 'serif' },
    { a: 1 },
    { a: 'url(https://example.com)' },
    { a: '\\75rl(https://attacker.example/pixel)' },
    { a: '@\\69mport "https://attacker.example/theme.css"' },
    { a: 'red/*comment*/; color: blue' },
    { a: 'red; color: blue' },
    { a: '' },
    Object.fromEntries(Array.from({ length: 513 }, (_, i) => [`var-${i}`, '1'])),
  ]) {
    assert.throws(() => validateTheme({ ...value, variables }), /variable/i);
  }
});

test('embedded browser accepts web URLs without enabling local or privileged schemes', () => {
  const { webUrl } = require('../electron/browser.cjs');
  assert.equal(webUrl('https://example.com/a?q=1'), 'https://example.com/a?q=1');
  for (const url of [
    'file:///C:/secret',
    'javascript:alert(1)',
    'data:text/html,test',
    'https://user:pass@example.com',
    '',
    null,
    'https://example.com/' + 'a'.repeat(8192),
  ]) {
    assert.throws(() => webUrl(url));
  }
});

test('embedded browser presents a standard Chrome user agent and builds archive links', () => {
  const { browserUserAgent, archiveUrl } = require('../electron/browser.cjs');
  const agent =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) tagline/0.1.0 ' +
    'Chrome/140.0.0.0 Electron/45.0.0 Safari/537.36';
  assert.equal(
    browserUserAgent(agent),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
  );
  assert.equal(
    archiveUrl('https://example.com/a?b=1'),
    'https://web.archive.org/web/https://example.com/a?b=1'
  );
  assert.throws(() => archiveUrl('file:///C:/secret'));
});

test('embedded browser can identify common ad hosts without blocking the main page', () => {
  const { isBlockedAdUrl } = require('../electron/browser.cjs');
  assert.equal(isBlockedAdUrl('https://doubleclick.net/pagead.js'), true);
  assert.equal(isBlockedAdUrl('https://cdn.example.com/ads/banner.js'), true);
  assert.equal(isBlockedAdUrl('https://example.com/news'), false);
  assert.equal(isBlockedAdUrl('javascript:alert(1)'), false);
  assert.equal(isBlockedAdUrl('not a url'), false);
});
