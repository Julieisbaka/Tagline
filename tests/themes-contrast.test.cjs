const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const Ajv = require('ajv');

const root = path.join(__dirname, '..');
const importThemes = () => import('../src/lib/ui/themes.js');
const readTheme = (name) => {
  const directory = name.startsWith('high-contrast-')
    ? path.join(root, 'extensions', 'high-contrast-themes', 'themes')
    : path.join(root, 'src', 'themes');
  return fs.readFile(path.join(directory, `${name}.json`), 'utf8').then(JSON.parse);
};

test('built-in themes validate against the schema including pairings', async () => {
  const schema = JSON.parse(
    await fs.readFile(path.join(root, 'schemas', 'theme.schema.json'), 'utf8')
  );
  // The theme schema references the extension manifest's settingBase definition.
  const manifestSchema = JSON.parse(
    await fs.readFile(path.join(root, 'schemas', 'extension-manifest.schema.json'), 'utf8')
  );
  const validate = new Ajv({ allErrors: true, strict: false })
    .addSchema(manifestSchema, 'extension-manifest.schema.json')
    .compile(schema);
  for (const name of ['dark', 'light', 'high-contrast-dark', 'high-contrast-light']) {
    const theme = await readTheme(name);
    assert.equal(validate(theme), true, `${name}: ${JSON.stringify(validate.errors)}`);
    assert.ok(theme.pairings.length > 0, `${name} ships canonical pairings`);
    assert.equal(
      new Set(theme.pairings.map((pairing) => pairing.id)).size,
      theme.pairings.length,
      `${name} pairing ids are unique`
    );
  }
});

test('new component and state tokens resolve from the mode base', async () => {
  const { validateTheme, COLOR_TOKENS } = await importThemes();
  assert.ok(COLOR_TOKENS.includes('button-primary-bg'));
  assert.ok(COLOR_TOKENS.includes('link'));
  const theme = validateTheme({ version: 1, name: 'O', mode: 'dark', colors: {} });
  // Unspecified tokens inherit the dark base and include every new token.
  assert.equal(typeof theme.colors['button-bg'], 'string');
  assert.equal(typeof theme.colors['focus-ring'], 'string');
  assert.deepEqual(theme.pairings, []);
});

test('validateTheme accepts and normalizes pairings and rejects malformed ones', async () => {
  const { validateTheme } = await importThemes();
  const value = {
    version: 1,
    name: 'O',
    mode: 'dark',
    colors: {},
    pairings: [
      { id: 'body', fg: 'text', bg: 'bg', minRatio: 4.5 },
      { id: 'link', fg: 'link', bg: 'bg' },
    ],
  };
  assert.deepEqual(validateTheme(value).pairings, [
    { id: 'body', fg: 'text', bg: 'bg', minRatio: 4.5 },
    { id: 'link', fg: 'link', bg: 'bg' },
  ]);
  const broken = [
    [{ id: 'a', fg: 'text', bg: 'no-such-token' }],
    [
      { id: 'a', fg: 'text', bg: 'bg' },
      { id: 'a', fg: 'text', bg: 'bg' },
    ],
    [{ id: 'A', fg: 'text', bg: 'bg' }],
    [{ id: 'a', fg: 'text', bg: 'bg', minRatio: 0 }],
    [{ id: 'a', fg: 'text', bg: 'bg', minRatio: 22 }],
    [{ id: 'a', fg: 'text', bg: 'bg', minRatio: 'high' }],
    [{ fg: 'text', bg: 'bg' }],
    [{ id: 'a', fg: 'text', bg: 'bg', extra: true }],
    'nope',
  ];
  for (const pairings of broken) {
    assert.throws(
      () => validateTheme({ ...value, pairings }),
      /pairing/i,
      JSON.stringify(pairings)
    );
  }
});

test('checkThemeContrast measures WCAG ratios with translucent compositing', async () => {
  const { CANONICAL_PAIRINGS, checkThemeContrast, validateTheme } = await importThemes();
  assert.equal(CANONICAL_PAIRINGS.length, 14);
  const black = validateTheme({
    version: 1,
    name: 'X',
    mode: 'dark',
    colors: { bg: '#000000' },
    pairings: [{ id: 'inverse', fg: 'text', bg: 'bg', minRatio: 1 }],
  });
  black.colors.text = '#ffffff';
  const results = checkThemeContrast(black);
  assert.equal(results.length, 1 + CANONICAL_PAIRINGS.length);
  assert.equal(results[0].id, 'inverse');
  assert.equal(results[0].ratio, 21);
  assert.ok(results[0].pass);
  // Canonical pairings are checked even when a theme omits them from its own pairings array.
  const withoutPairings = validateTheme({
    version: 1,
    name: 'Minimal',
    mode: 'dark',
    colors: {},
  });
  const minimalResults = checkThemeContrast(withoutPairings);
  assert.equal(minimalResults.length, CANONICAL_PAIRINGS.length);
  for (const canonical of CANONICAL_PAIRINGS) {
    const match = minimalResults.find((result) => result.id === canonical.id);
    assert.ok(match, `missing canonical pairing ${canonical.id}`);
    assert.equal(match.minRatio, canonical.minRatio);
    assert.ok(match.pass, `${match.id}: ${match.ratio} < ${match.minRatio}`);
  }
  // Built-in dark/light and high-contrast themes pass all declared and canonical pairings.
  for (const name of ['dark', 'light', 'high-contrast-dark', 'high-contrast-light']) {
    const theme = await readTheme(name);
    const checked = checkThemeContrast(theme);
    for (const canonical of CANONICAL_PAIRINGS) {
      const match = checked.find((result) => result.id === canonical.id);
      assert.ok(match, `${name} missing canonical pairing ${canonical.id}`);
      assert.ok(
        match.minRatio >= canonical.minRatio,
        `${name} ${match.id}: minRatio ${match.minRatio} < ${canonical.minRatio}`
      );
    }
    for (const result of checked) {
      assert.ok(result.pass, `${name} ${result.id}: ${result.ratio} < ${result.minRatio}`);
    }
  }
  // Built-in dark and light themes declare 4.5:1 minimums for normal button/accent text.
  for (const name of ['dark', 'light']) {
    const theme = await readTheme(name);
    for (const id of ['primary-button', 'accent-control']) {
      const pairing = theme.pairings.find((item) => item.id === id);
      assert.ok(pairing, `${name} declares ${id}`);
      assert.equal(pairing.minRatio, 4.5, `${name} ${id} requires 4.5:1`);
    }
  }
  // Declaring minRatio: 3 on normal button text cannot bypass the canonical 4.5:1 requirement.
  const weakButtonTheme = validateTheme({
    version: 1,
    name: 'Weak Button',
    mode: 'dark',
    colors: {
      accent: '#8b6cff',
      'accent-text': '#ffffff',
      'button-primary-bg': '#8b6cff',
      'button-primary-text': '#ffffff',
    },
    pairings: [
      { id: 'primary-button', fg: 'button-primary-text', bg: 'button-primary-bg', minRatio: 3 },
      { id: 'accent-control', fg: 'accent-text', bg: 'accent', minRatio: 3 },
    ],
  });
  const weakResults = checkThemeContrast(weakButtonTheme);
  for (const id of ['primary-button', 'accent-control']) {
    const match = weakResults.find((result) => result.id === id);
    assert.ok(match, `missing ${id}`);
    assert.equal(match.minRatio, 4.5);
    assert.equal(match.pass, false, `${id} with 3.69:1 ratio must fail even with minRatio: 3`);
  }
  // A translucent token composites over bg before measuring.
  const translucent = validateTheme({
    version: 1,
    name: 'T',
    mode: 'dark',
    colors: { selection: '#8b6cff59' },
    pairings: [{ id: 'selection', fg: 'selection-text', bg: 'selection', minRatio: 3 }],
  });
  const [selection] = checkThemeContrast(translucent);
  assert.ok(selection.ratio >= 3 && selection.ratio <= 21, `ratio ${selection.ratio}`);
  assert.ok(selection.pass);
  assert.throws(
    () => checkThemeContrast({ colors: {}, pairings: [{ id: 'a', fg: 'bg', bg: 'bg' }] }),
    /pairing|color/i
  );
});

test('the themes helper exposes contrast checking to extensions', async () => {
  const { extensionHelper } = await import('../src/lib/extensions/extensionCapabilities.js');
  const dark = await readTheme('dark');
  const results = extensionHelper('helpers.themes.contrast', [dark]);
  assert.ok(results.length > 0);
  assert.ok(results.every((result) => typeof result.ratio === 'number'));
  assert.throws(
    () => extensionHelper('helpers.themes.contrast', [{ colors: {} }]),
    /theme|pairing/i
  );
});
