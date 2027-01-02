const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepareRelease } = require('../scripts/prepare-release.cjs');
const { EXTENSIONS } = require('../scripts/release-version-utils.cjs');

function makeRoot(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagline-prepare-release-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const {
    devVersion = '0.2.1-dev',
    lockVersion = devVersion,
    kicker = 'In development',
    badge = ' <span class="feature-status">In development</span>',
    sidebar = true,
  } = options;
  const version = devVersion.replace(/-dev$/, '');
  const anchor = `v${version.replace(/\./g, '-')}`;

  fs.mkdirSync(path.join(root, 'website'), { recursive: true });
  for (const extension of [
    'migrator',
    'tagline-spanish',
    'scholarly-search',
    'importer',
    'high-contrast-themes',
  ]) {
    const folder = path.join(root, 'extensions', extension);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ version: devVersion }));
  }
  fs.writeFileSync(
    path.join(root, 'package.json'),
    `${JSON.stringify({ name: 'tagline', version: devVersion }, null, 2)}\n`
  );
  fs.writeFileSync(
    path.join(root, 'package-lock.json'),
    `${JSON.stringify(
      {
        name: 'tagline',
        version: lockVersion,
        lockfileVersion: 3,
        packages: { '': { version: lockVersion } },
      },
      null,
      2
    )}\n`
  );
  const sidebarLink = sidebar
    ? `<a href="#${anchor}">${version} · In development</a>\r\n`
    : `<a href="#${anchor}">${version}</a>\r\n`;
  fs.writeFileSync(
    path.join(root, 'website', 'changelog.html'),
    `<nav>\r\n${sidebarLink}<a href="#v0-2-0">0.2.0</a>\r\n</nav>\r\n` +
      `<section id="${anchor}">\r\n  <p class="article-kicker">${kicker}</p>\r\n` +
      `  <h2>${version}${badge}</h2>\r\n</section>`
  );
  return { root, version, anchor };
}

function readFiles(root) {
  return {
    package: fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
    lock: fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'),
    changelog: fs.readFileSync(path.join(root, 'website', 'changelog.html'), 'utf8'),
  };
}

test('prepareRelease strips -dev from both package files and marks the changelog released', (t) => {
  const { root, version, anchor } = makeRoot(t);
  assert.deepEqual(prepareRelease(root), {
    version: '0.2.1',
    devVersion: '0.2.1-dev',
    check: false,
  });

  const files = readFiles(root);
  assert.equal(JSON.parse(files.package).version, version);
  assert.equal(JSON.parse(files.lock).version, version);
  assert.equal(JSON.parse(files.lock).packages[''].version, version);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(root, 'extensions', 'importer', 'manifest.json'), 'utf8'))
      .version,
    version
  );
  assert.equal(
    JSON.parse(
      fs.readFileSync(
        path.join(root, 'extensions', 'high-contrast-themes', 'manifest.json'),
        'utf8'
      )
    ).version,
    version
  );
  assert.ok(files.package.includes('"version": "0.2.1"\n'));
  assert.ok(files.lock.includes('"version": "0.2.1"\n'));

  assert.ok(files.changelog.includes('<p class="article-kicker">Released</p>'));
  assert.ok(files.changelog.includes(`<h2>${version}</h2>`));
  assert.ok(files.changelog.includes(`<a href="#${anchor}">${version}</a>`));
  assert.ok(!files.changelog.includes('In development'));
  assert.equal(
    (files.changelog.match(/\n/g) || []).length,
    (files.changelog.match(/\r\n/g) || []).length,
    'changelog line endings should stay CRLF'
  );
  assert.ok(!files.changelog.endsWith('\n'), 'changelog should keep its missing trailing newline');
});

test('prepareRelease ignores dependency versions that match the development version', (t) => {
  const { root, version } = makeRoot(t);
  const lockPath = path.join(root, 'package-lock.json');
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.packages['node_modules/example-dep'] = { version: '0.2.1-dev' };
  fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

  prepareRelease(root);

  const updated = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  assert.equal(updated.version, version);
  assert.equal(updated.packages[''].version, version);
  assert.equal(updated.packages['node_modules/example-dep'].version, '0.2.1-dev');
});

test('check mode validates a release without changing files', (t) => {
  const { root } = makeRoot(t);
  const before = readFiles(root);
  assert.equal(prepareRelease(root, { check: true }).check, true);
  assert.deepEqual(readFiles(root), before);
});

test('prepareRelease refuses a version that is not in development', (t) => {
  const { root } = makeRoot(t, { devVersion: '0.2.1' });
  assert.throws(() => prepareRelease(root), /not a development version/);
});

test('prepareRelease refuses mismatched package-lock versions', (t) => {
  const { root } = makeRoot(t, { lockVersion: '0.2.0-dev' });
  assert.throws(() => prepareRelease(root), /package-lock\.json must use 0\.2\.1-dev/);
});

test('prepareRelease refuses a section that is not marked in development', (t) => {
  const { root } = makeRoot(t, { kicker: 'Released' });
  assert.throws(() => prepareRelease(root), /section #v0-2-1 is not marked "In development"/);
});

test('prepareRelease refuses a sidebar link without the in-development status', (t) => {
  const { root } = makeRoot(t, { sidebar: false });
  assert.throws(() => prepareRelease(root), /sidebar link for 0\.2\.1 is not marked/);
});

test('prepareRelease updates all five bundled extension manifests consistently', (t) => {
  const { root, version } = makeRoot(t);
  prepareRelease(root);

  assert.equal(EXTENSIONS.length, 5);
  for (const folder of EXTENSIONS) {
    const manifestPath = path.join(root, 'extensions', folder, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.version, version, `${folder} manifest should use release version`);
  }
});
