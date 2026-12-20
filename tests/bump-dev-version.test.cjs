const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { bumpDevVersion } = require('../scripts/bump-dev-version.cjs');
const { prepareRelease } = require('../scripts/prepare-release.cjs');
const { reviewTokenFor } = require('../scripts/update-core-registry.cjs');

const EXTENSIONS = [
  { folder: 'migrator', id: 'migrator', placeholder: 'a'.repeat(64) },
  { folder: 'scholarly-search', id: 'scholarly-search', placeholder: 'b'.repeat(64) },
  { folder: 'tagline-spanish', id: 'tagline-spanish', placeholder: 'c'.repeat(64) },
  { folder: 'importer', id: 'importer', placeholder: 'd'.repeat(64) },
  {
    folder: 'high-contrast-themes',
    id: 'high-contrast-themes',
    placeholder: 'e'.repeat(64),
  },
];

function makeRoot(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagline-bump-dev-version-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const {
    version = '0.2.1',
    lockVersion = version,
    manifestVersions = {},
    kicker = 'Released',
    extraDevSection = false,
  } = options;
  const [major, minor, patch] = version.split('.').map(Number);
  const nextVersion = `${major}.${minor}.${patch + 1}`;
  const devVersion = `${nextVersion}-dev`;
  const anchor = `v${nextVersion.replace(/\./g, '-')}`;
  const currentAnchor = `v${version.replace(/\./g, '-')}`;

  fs.mkdirSync(path.join(root, 'website'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'package.json'),
    `${JSON.stringify({ name: 'tagline', version }, null, 2)}\n`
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
  for (const { folder, id } of EXTENSIONS) {
    const dir = path.join(root, 'extensions', folder);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      `${JSON.stringify(
        {
          manifestVersion: 1,
          id,
          name: id,
          version: manifestVersions[folder] || version,
        },
        null,
        2
      )}\n`
    );
  }
  fs.writeFileSync(
    path.join(root, 'extensions', 'core-registry.json'),
    `${JSON.stringify(
      {
        plugins: EXTENSIONS.map(({ folder, id, placeholder }) => ({
          id,
          folder,
          reviewToken: placeholder,
        })),
      },
      null,
      2
    )}\n`
  );
  const devSection =
    `<section id="${anchor}">\r\n  <p class="article-kicker">In development</p>\r\n` +
    `  <h2>${nextVersion} <span class="feature-status">In development</span></h2>\r\n</section>\r\n`;
  fs.writeFileSync(
    path.join(root, 'website', 'changelog.html'),
    `<nav aria-label="Changelog versions">\r\n` +
      `  <a href="#${extraDevSection ? anchor : currentAnchor}">${extraDevSection ? nextVersion : version}</a>\r\n` +
      `  <a href="#${currentAnchor}">${version}</a>\r\n</nav>\r\n` +
      `<article class="docs-article">\r\n${extraDevSection ? devSection : ''}` +
      `  <section id="${currentAnchor}">\r\n    <p class="article-kicker">${kicker}</p>\r\n` +
      `    <h2>${version}</h2>\r\n  </section>\r\n</article>`
  );
  return { root, version, nextVersion, devVersion, anchor, currentAnchor };
}

function readFiles(root) {
  return {
    package: fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
    lock: fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'),
    changelog: fs.readFileSync(path.join(root, 'website', 'changelog.html'), 'utf8'),
    registry: fs.readFileSync(path.join(root, 'extensions', 'core-registry.json'), 'utf8'),
    manifests: Object.fromEntries(
      EXTENSIONS.map(({ folder }) => [
        folder,
        fs.readFileSync(path.join(root, 'extensions', folder, 'manifest.json'), 'utf8'),
      ])
    ),
  };
}

test('bumpDevVersion starts the next development version and refreshes review tokens', (t) => {
  const { root, nextVersion, devVersion, anchor, currentAnchor } = makeRoot(t);
  assert.deepEqual(bumpDevVersion(root), {
    version: '0.2.1',
    devVersion: '0.2.2-dev',
    check: false,
  });

  const files = readFiles(root);
  assert.equal(JSON.parse(files.package).version, devVersion);
  assert.equal(JSON.parse(files.lock).version, devVersion);
  assert.equal(JSON.parse(files.lock).packages[''].version, devVersion);
  for (const { folder } of EXTENSIONS) {
    assert.equal(JSON.parse(files.manifests[folder]).version, devVersion);
  }

  const registry = JSON.parse(files.registry);
  for (const { folder, id, placeholder } of EXTENSIONS) {
    const plugin = registry.plugins.find((item) => item.id === id);
    assert.notEqual(plugin.reviewToken, placeholder, `${id} reviewToken should be refreshed`);
    assert.equal(
      plugin.reviewToken,
      reviewTokenFor(folder, root, JSON.parse(files.manifests[folder]))
    );
  }

  assert.ok(files.changelog.includes(`<a href="#${anchor}">${nextVersion} · In development</a>`));
  assert.ok(files.changelog.includes(`<section id="${anchor}">`));
  assert.ok(files.changelog.includes('<p class="article-kicker">In development</p>'));
  assert.ok(
    files.changelog.includes(
      `<h2>${nextVersion} <span class="feature-status">In development</span></h2>`
    )
  );
  assert.ok(
    files.changelog.includes(
      `<p>Work on ${nextVersion} is in progress. Release notes will be added here as changes land.</p>`
    )
  );
  assert.ok(!files.changelog.includes('-dev'), 'only package versions should use the suffix');
  assert.ok(
    files.changelog.indexOf(`<section id="${anchor}">`) <
      files.changelog.indexOf(`<section id="${currentAnchor}">`),
    'the new section should be above the released one'
  );
  assert.equal(
    (files.changelog.match(/\n/g) || []).length,
    (files.changelog.match(/\r\n/g) || []).length,
    'changelog line endings should stay CRLF'
  );
});

test('the changelog created by bumpDevVersion can be prepared for release', (t) => {
  const { root, nextVersion, anchor } = makeRoot(t);
  bumpDevVersion(root);

  assert.equal(prepareRelease(root).version, nextVersion);

  const files = readFiles(root);
  assert.equal(JSON.parse(files.package).version, nextVersion);
  assert.equal(JSON.parse(files.lock).version, nextVersion);
  assert.ok(files.changelog.includes(`<a href="#${anchor}">${nextVersion}</a>`));
  assert.ok(files.changelog.includes(`<h2>${nextVersion}</h2>`));
  assert.ok(!files.changelog.includes('In development'));
});

for (const { indent, eol, label } of [
  { indent: '            ', eol: '\r\n', label: 'spaces and CRLF' },
  { indent: '\t\t', eol: '\n', label: 'tabs and LF' },
]) {
  test(`bumpDevVersion preserves changelog indentation with ${label}`, (t) => {
    const { root, nextVersion, anchor, currentAnchor } = makeRoot(t);
    const changelogPath = path.join(root, 'website', 'changelog.html');
    const original = readFiles(root)
      .changelog.replace(/^  (?=<(?:a|section)\b)/gm, indent)
      .replace(/\r\n/g, eol);
    fs.writeFileSync(changelogPath, original);

    bumpDevVersion(root);

    const updated = readFiles(root).changelog;
    const originalNav = original.match(/<nav\b[\s\S]*?<\/nav>/)[0];
    assert.equal(
      updated.match(/<nav\b[\s\S]*?<\/nav>/)[0],
      originalNav.replace(
        `<nav aria-label="Changelog versions">${eol}`,
        `<nav aria-label="Changelog versions">${eol}${indent}<a href="#${anchor}">${nextVersion} · In development</a>${eol}`
      )
    );
    assert.ok(updated.includes(`${eol}${indent}<section id="${anchor}">`));
    assert.ok(
      updated.includes(`${indent}</section>${eol}${indent}<section id="${currentAnchor}">`),
      'the existing article section should keep its indentation'
    );
  });
}

test('bumpDevVersion ignores dependency versions that match the project version', (t) => {
  const { root, devVersion } = makeRoot(t);
  const lockPath = path.join(root, 'package-lock.json');
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.packages['node_modules/example-dep'] = {
    version: '0.2.1',
    resolved: 'https://registry.npmjs.org/example-dep/-/example-dep-0.2.1.tgz',
  };
  fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

  bumpDevVersion(root);

  const updated = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  assert.equal(updated.version, devVersion);
  assert.equal(updated.packages[''].version, devVersion);
  assert.equal(updated.packages['node_modules/example-dep'].version, '0.2.1');
});

test('check mode validates a development bump without changing files', (t) => {
  const { root, devVersion } = makeRoot(t);
  const before = readFiles(root);
  assert.equal(bumpDevVersion(root, { check: true }).check, true);
  assert.equal(bumpDevVersion(root, { check: true }).devVersion, devVersion);
  assert.deepEqual(readFiles(root), before);
});

test('bumpDevVersion refuses a version that is already in development', (t) => {
  const { root } = makeRoot(t, { version: '0.2.1-dev' });
  assert.throws(() => bumpDevVersion(root), /not a released version/);
});

test('bumpDevVersion refuses mismatched package-lock versions', (t) => {
  const { root } = makeRoot(t, { lockVersion: '0.2.0' });
  assert.throws(() => bumpDevVersion(root), /package-lock\.json must use 0\.2\.1/);
});

test('bumpDevVersion refuses a manifest that is not on the released version', (t) => {
  const { root } = makeRoot(t, { manifestVersions: { migrator: '0.2.0' } });
  assert.throws(() => bumpDevVersion(root), /migrator\/manifest\.json must use version 0\.2\.1/);
});

test('bumpDevVersion refuses a changelog section that is not released', (t) => {
  const { root } = makeRoot(t, { kicker: 'In development' });
  assert.throws(() => bumpDevVersion(root), /section #v0-2-1 is not marked "Released"/);
});

test('bumpDevVersion refuses to duplicate an existing in-development section', (t) => {
  const { root } = makeRoot(t, { extraDevSection: true });
  assert.throws(() => bumpDevVersion(root), /already has a section or sidebar link for 0\.2\.2/);
});
