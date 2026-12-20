const fs = require('node:fs');
const path = require('node:path');
const { replaceRootVersions } = require('./lockfile-version.cjs');

const DEV_SUFFIX = '-dev';
const STATUS = 'In development';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function releaseAnchor(version) {
  return `v${version.replace(/\./g, '-')}`;
}

function matchCount(text, pattern) {
  return [...text.matchAll(pattern)].length;
}

function prepareRelease(rootDir, { check = false } = {}) {
  const packagePath = path.join(rootDir, 'package.json');
  const lockPath = path.join(rootDir, 'package-lock.json');
  const changelogPath = path.join(rootDir, 'website', 'changelog.html');
  const migratorpath = path.join(rootDir, 'extensions', 'migrator', 'manifest.json');
  const spanishpath = path.join(rootDir, 'extensions', 'tagline-spanish', 'manifest.json');
  const searchpath = path.join(rootDir, 'extensions', 'scholarly-search', 'manifest.json');
  const importerPath = path.join(rootDir, 'extensions', 'importer', 'manifest.json');
  const highContrastPath = path.join(
    rootDir,
    'extensions',
    'high-contrast-themes',
    'manifest.json'
  );

  const packageText = fs.readFileSync(packagePath, 'utf8');
  const lockText = fs.readFileSync(lockPath, 'utf8');
  const changelogText = fs.readFileSync(changelogPath, 'utf8');
  const migratorText = fs.readFileSync(migratorpath, 'utf8');
  const spanishText = fs.readFileSync(spanishpath, 'utf8');
  const searchText = fs.readFileSync(searchpath, 'utf8');
  const importerText = fs.readFileSync(importerPath, 'utf8');
  const highContrastText = fs.readFileSync(highContrastPath, 'utf8');

  const pkg = JSON.parse(packageText);
  const lock = JSON.parse(lockText);

  const devVersion = pkg.version;
  if (typeof devVersion !== 'string' || !devVersion.endsWith(DEV_SUFFIX)) {
    throw new Error(
      `package.json version ${JSON.stringify(devVersion)} is not a development version (expected X.Y.Z${DEV_SUFFIX}).`
    );
  }
  const version = devVersion.slice(0, -DEV_SUFFIX.length);
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Unsupported development version ${JSON.stringify(devVersion)}.`);
  }
  if (lock.version !== devVersion || lock.packages?.['']?.version !== devVersion) {
    throw new Error(
      `package-lock.json must use ${devVersion} in both "version" and packages[""].version before preparing a release.`
    );
  }

  const anchor = releaseAnchor(version);
  const sectionPattern = new RegExp(
    `<section id="${escapeRegExp(anchor)}">[\\s\\S]*?<\\/section>`,
    'g'
  );
  const sections = [...changelogText.matchAll(sectionPattern)];
  if (sections.length !== 1) {
    throw new Error(
      `Expected exactly one changelog section for ${version} (#${anchor}), found ${sections.length}.`
    );
  }
  const section = sections[0][0];

  const kickerPattern = /(<p class="article-kicker">)In development(<\/p>)/;
  if (!kickerPattern.test(section)) {
    throw new Error(`Changelog section #${anchor} is not marked "${STATUS}".`);
  }
  const sidebarPattern = new RegExp(
    `(<a href="#${escapeRegExp(anchor)}">)${escapeRegExp(version)} · ${STATUS}(<\\/a>)`
  );
  if (!sidebarPattern.test(changelogText)) {
    throw new Error(`Changelog sidebar link for ${version} is not marked "${STATUS}".`);
  }

  const versionFieldPattern = new RegExp(
    `("version"\\s*:\\s*")${escapeRegExp(devVersion)}(")`,
    'g'
  );
  if (matchCount(packageText, versionFieldPattern) !== 1) {
    throw new Error(`Expected exactly one "version": "${devVersion}" field in package.json.`);
  }

  const replaceVersion = (text) => text.replace(versionFieldPattern, `$1${version}$2`);
  const updatedPackageText = replaceVersion(packageText);
  const updatedLockText = replaceRootVersions(lockText, devVersion, version);
  const updatedSection = section
    .replace(kickerPattern, '$1Released$2')
    .replace(/\s*<span class="feature-status">In development<\/span>/g, '');
  const updatedChangelogText = changelogText
    .replace(section, () => updatedSection)
    .replace(sidebarPattern, `$1${version}$2`);
  const updatedMigratorText = migratorText.replace(versionFieldPattern, `$1${version}$2`);
  const updatedSpanishText = spanishText.replace(versionFieldPattern, `$1${version}$2`);
  const updatedSearchText = searchText.replace(versionFieldPattern, `$1${version}$2`);
  const updatedImporterText = replaceVersion(importerText);
  const updatedHighContrastText = replaceVersion(highContrastText);

  const updatedPkg = JSON.parse(updatedPackageText);
  const updatedLock = JSON.parse(updatedLockText);
  if (
    updatedPkg.version !== version ||
    updatedLock.version !== version ||
    updatedLock.packages?.['']?.version !== version
  ) {
    throw new Error('Version rewrite did not produce the expected release versions.');
  }
  if (updatedChangelogText === changelogText) {
    throw new Error('Changelog rewrite did not change the in-development section.');
  }

  if (!check) {
    fs.writeFileSync(migratorpath, updatedMigratorText, 'utf8');
    fs.writeFileSync(spanishpath, updatedSpanishText, 'utf8');
    fs.writeFileSync(searchpath, updatedSearchText, 'utf8');
    fs.writeFileSync(importerPath, updatedImporterText, 'utf8');
    fs.writeFileSync(highContrastPath, updatedHighContrastText, 'utf8');
    fs.writeFileSync(packagePath, updatedPackageText, 'utf8');
    fs.writeFileSync(lockPath, updatedLockText, 'utf8');
    fs.writeFileSync(changelogPath, updatedChangelogText, 'utf8');
  }
  return { version, devVersion, check };
}

if (require.main === module) {
  try {
    const check = process.argv.includes('--check');
    const { version } = prepareRelease(path.resolve(__dirname, '..'), { check });
    console.log(
      check
        ? `Release ${version} can be prepared; no files were changed.`
        : `Prepared release ${version}: updated package files and changelog.`
    );
  } catch (error) {
    console.error(`Could not prepare release: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { prepareRelease };
