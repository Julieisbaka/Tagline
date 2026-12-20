// Starts the next development version after a release:
//   X.Y.Z -> X.Y.(Z+1)-dev in package.json, package-lock.json and the bundled
//   extension manifests; refresh their review tokens; and add an "In development"
//   changelog section plus sidebar link using X.Y.(Z+1) without the -dev suffix.
// Usage: node scripts/bump-dev-version.cjs [--check]
const fs = require('node:fs');
const path = require('node:path');
const { reviewTokenFor } = require('./update-core-registry.cjs');
const { replaceRootVersions } = require('./lockfile-version.cjs');

const DEV_SUFFIX = '-dev';
const STATUS = 'In development';
const EXTENSIONS = [
  'migrator',
  'scholarly-search',
  'tagline-spanish',
  'importer',
  'high-contrast-themes',
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function releaseAnchor(version) {
  return `v${version.replace(/\./g, '-')}`;
}

function matchCount(text, pattern) {
  return [...text.matchAll(pattern)].length;
}

function bumpDevVersion(rootDir, { check = false } = {}) {
  const packagePath = path.join(rootDir, 'package.json');
  const lockPath = path.join(rootDir, 'package-lock.json');
  const changelogPath = path.join(rootDir, 'website', 'changelog.html');
  const registryPath = path.join(rootDir, 'extensions', 'core-registry.json');
  const manifestPaths = Object.fromEntries(
    EXTENSIONS.map((folder) => [folder, path.join(rootDir, 'extensions', folder, 'manifest.json')])
  );

  const packageText = fs.readFileSync(packagePath, 'utf8');
  const lockText = fs.readFileSync(lockPath, 'utf8');
  const changelogText = fs.readFileSync(changelogPath, 'utf8');
  const registryText = fs.readFileSync(registryPath, 'utf8');
  const manifestTexts = Object.fromEntries(
    EXTENSIONS.map((folder) => [folder, fs.readFileSync(manifestPaths[folder], 'utf8')])
  );

  const pkg = JSON.parse(packageText);
  const lock = JSON.parse(lockText);
  const registry = JSON.parse(registryText);

  const version = pkg.version;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(
      `package.json version ${JSON.stringify(version)} is not a released version (expected X.Y.Z).`
    );
  }
  const [major, minor, patch] = version.split('.').map(Number);
  const nextVersion = `${major}.${minor}.${patch + 1}`;
  const devVersion = `${nextVersion}${DEV_SUFFIX}`;
  const anchor = releaseAnchor(nextVersion);

  if (lock.version !== version || lock.packages?.['']?.version !== version) {
    throw new Error(
      `package-lock.json must use ${version} in both "version" and packages[""].version before starting ${devVersion}.`
    );
  }

  const versionFieldPattern = new RegExp(`("version"\\s*:\\s*")${escapeRegExp(version)}(")`, 'g');
  if (matchCount(packageText, versionFieldPattern) !== 1) {
    throw new Error(`Expected exactly one "version": "${version}" field in package.json.`);
  }
  for (const folder of EXTENSIONS) {
    if (JSON.parse(manifestTexts[folder]).version !== version) {
      throw new Error(`extensions/${folder}/manifest.json must use version ${version}.`);
    }
    if (matchCount(manifestTexts[folder], versionFieldPattern) !== 1) {
      throw new Error(
        `Expected exactly one "version": "${version}" field in extensions/${folder}/manifest.json.`
      );
    }
  }

  const currentAnchor = releaseAnchor(version);
  const currentSectionPattern = new RegExp(
    `<section id="${escapeRegExp(currentAnchor)}">[\\s\\S]*?<\\/section>`,
    'g'
  );
  const currentSections = [...changelogText.matchAll(currentSectionPattern)];
  if (currentSections.length !== 1) {
    throw new Error(
      `Expected exactly one changelog section for ${version} (#${currentAnchor}), found ${currentSections.length}.`
    );
  }
  if (!/<p class="article-kicker">Released<\/p>/.test(currentSections[0][0])) {
    throw new Error(`Changelog section #${currentAnchor} is not marked "Released".`);
  }
  if (
    changelogText.includes(`<section id="${anchor}">`) ||
    changelogText.includes(`<a href="#${anchor}">`)
  ) {
    throw new Error(`Changelog already has a section or sidebar link for ${nextVersion}.`);
  }

  const navPattern = /(<nav aria-label="Changelog versions">)(\r?\n)([ \t]*)/;
  const articlePattern = /(<article class="docs-article">)(\r?\n)([ \t]*)/;
  const navMatch = navPattern.exec(changelogText);
  const articleMatch = articlePattern.exec(changelogText);
  if (!navMatch) {
    throw new Error('Could not find the changelog version navigation.');
  }
  if (!articleMatch) {
    throw new Error('Could not find the changelog article.');
  }

  const eol = changelogText.includes('\r\n') ? '\r\n' : '\n';
  const sidebarLink = `<a href="#${anchor}">${nextVersion} · ${STATUS}</a>`;
  const section = [
    `<section id="${anchor}">`,
    `  <p class="article-kicker">${STATUS}</p>`,
    `  <h2>${nextVersion} <span class="feature-status">${STATUS}</span></h2>`,
    `  <p>Work on ${nextVersion} is in progress. Release notes will be added here as changes land.</p>`,
    '</section>',
  ]
    .map((line) => `${articleMatch[3]}${line}`)
    .join(eol);

  const replaceVersion = (text) => text.replace(versionFieldPattern, `$1${devVersion}$2`);
  const updatedPackageText = replaceVersion(packageText);
  const updatedLockText = replaceRootVersions(lockText, version, devVersion);
  const updatedManifestTexts = Object.fromEntries(
    EXTENSIONS.map((folder) => [folder, replaceVersion(manifestTexts[folder])])
  );

  const updatedChangelogText = changelogText
    .replace(navPattern, `$1$2${navMatch[3]}${sidebarLink}$2`)
    .replace(articlePattern, `$1$2${section}$2`);

  if (!Array.isArray(registry.plugins)) {
    throw new Error('extensions/core-registry.json must contain a plugins array.');
  }
  let updatedRegistryText = registryText;
  for (const plugin of registry.plugins) {
    if (typeof plugin.folder !== 'string' || typeof plugin.reviewToken !== 'string') {
      throw new Error('Every core registry plugin needs a folder and a reviewToken.');
    }
    if (updatedManifestTexts[plugin.folder] === undefined) {
      throw new Error(
        `Unknown extension folder ${JSON.stringify(plugin.folder)} in core registry.`
      );
    }
    const manifestValue = JSON.parse(updatedManifestTexts[plugin.folder]);
    const token = reviewTokenFor(plugin.folder, rootDir, manifestValue);
    const tokenPattern = new RegExp(
      `("reviewToken"\\s*:\\s*")${escapeRegExp(plugin.reviewToken)}(")`,
      'g'
    );
    if (matchCount(updatedRegistryText, tokenPattern) !== 1) {
      throw new Error(`Could not update the reviewToken for ${plugin.id}.`);
    }
    updatedRegistryText = updatedRegistryText.replace(tokenPattern, `$1${token}$2`);
  }

  const updatedPkg = JSON.parse(updatedPackageText);
  const updatedLock = JSON.parse(updatedLockText);
  if (
    updatedPkg.version !== devVersion ||
    updatedLock.version !== devVersion ||
    updatedLock.packages?.['']?.version !== devVersion
  ) {
    throw new Error('Version rewrite did not produce the expected development versions.');
  }
  if (updatedChangelogText === changelogText || updatedRegistryText === registryText) {
    throw new Error('Changelog or registry rewrite did not change the expected content.');
  }

  if (!check) {
    for (const folder of EXTENSIONS) {
      fs.writeFileSync(manifestPaths[folder], updatedManifestTexts[folder], 'utf8');
    }
    fs.writeFileSync(packagePath, updatedPackageText, 'utf8');
    fs.writeFileSync(lockPath, updatedLockText, 'utf8');
    fs.writeFileSync(registryPath, updatedRegistryText, 'utf8');
    fs.writeFileSync(changelogPath, updatedChangelogText, 'utf8');
  }
  return { version, devVersion, check };
}

if (require.main === module) {
  try {
    const check = process.argv.includes('--check');
    const { devVersion } = bumpDevVersion(path.resolve(__dirname, '..'), { check });
    console.log(
      check
        ? `Development version ${devVersion} can be started; no files were changed.`
        : `Started ${devVersion}: updated package files, extension manifests, review tokens and changelog.`
    );
  } catch (error) {
    console.error(`Could not start the development version: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { bumpDevVersion };
