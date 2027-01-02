const fs = require('node:fs');
const path = require('node:path');
const { replaceRootVersions } = require('./lockfile-version.cjs');
const {
  DEV_SUFFIX,
  STATUS,
  EXTENSIONS,
  escapeRegExp,
  releaseAnchor,
  getExtensionManifestPaths,
  versionFieldPatternFor,
  assertLockfileRootVersion,
  assertSingleVersionField,
  assertRewrittenVersions,
} = require('./release-version-utils.cjs');

function prepareRelease(rootDir, { check = false } = {}) {
  const packagePath = path.join(rootDir, 'package.json');
  const lockPath = path.join(rootDir, 'package-lock.json');
  const changelogPath = path.join(rootDir, 'website', 'changelog.html');
  const manifestPaths = getExtensionManifestPaths(rootDir);

  const packageText = fs.readFileSync(packagePath, 'utf8');
  const lockText = fs.readFileSync(lockPath, 'utf8');
  const changelogText = fs.readFileSync(changelogPath, 'utf8');
  const manifestTexts = Object.fromEntries(
    EXTENSIONS.map((folder) => [folder, fs.readFileSync(manifestPaths[folder], 'utf8')])
  );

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
  assertLockfileRootVersion(lock, devVersion, 'before preparing a release');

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

  const versionFieldPattern = versionFieldPatternFor(devVersion);
  assertSingleVersionField(packageText, devVersion, 'package.json', versionFieldPattern);

  const replaceVersion = (text) => text.replace(versionFieldPattern, `$1${version}$2`);
  const updatedPackageText = replaceVersion(packageText);
  const updatedLockText = replaceRootVersions(lockText, devVersion, version);
  const updatedSection = section
    .replace(kickerPattern, '$1Released$2')
    .replace(/\s*<span class="feature-status">In development<\/span>/g, '');
  const updatedChangelogText = changelogText
    .replace(section, () => updatedSection)
    .replace(sidebarPattern, `$1${version}$2`);
  const updatedManifestTexts = Object.fromEntries(
    EXTENSIONS.map((folder) => [folder, replaceVersion(manifestTexts[folder])])
  );

  assertRewrittenVersions(
    updatedPackageText,
    updatedLockText,
    version,
    'Version rewrite did not produce the expected release versions.'
  );
  if (updatedChangelogText === changelogText) {
    throw new Error('Changelog rewrite did not change the in-development section.');
  }

  if (!check) {
    for (const folder of EXTENSIONS) {
      fs.writeFileSync(manifestPaths[folder], updatedManifestTexts[folder], 'utf8');
    }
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
