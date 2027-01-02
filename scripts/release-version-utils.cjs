const path = require('node:path');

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

function getExtensionManifestPaths(rootDir) {
  return Object.fromEntries(
    EXTENSIONS.map((folder) => [folder, path.join(rootDir, 'extensions', folder, 'manifest.json')])
  );
}

function versionFieldPatternFor(version) {
  return new RegExp(`("version"\\s*:\\s*")${escapeRegExp(version)}(")`, 'g');
}

function assertLockfileRootVersion(lock, expectedVersion, action) {
  if (lock.version !== expectedVersion || lock.packages?.['']?.version !== expectedVersion) {
    throw new Error(
      `package-lock.json must use ${expectedVersion} in both "version" and packages[""].version ${action}.`
    );
  }
}

function assertSingleVersionField(
  text,
  version,
  fileLabel,
  pattern = versionFieldPatternFor(version)
) {
  if (matchCount(text, pattern) !== 1) {
    throw new Error(`Expected exactly one "version": "${version}" field in ${fileLabel}.`);
  }
}

function assertRewrittenVersions(
  updatedPackageText,
  updatedLockText,
  expectedVersion,
  errorMessage
) {
  const updatedPkg = JSON.parse(updatedPackageText);
  const updatedLock = JSON.parse(updatedLockText);
  if (
    updatedPkg.version !== expectedVersion ||
    updatedLock.version !== expectedVersion ||
    updatedLock.packages?.['']?.version !== expectedVersion
  ) {
    throw new Error(errorMessage);
  }
}

module.exports = {
  DEV_SUFFIX,
  STATUS,
  EXTENSIONS,
  escapeRegExp,
  releaseAnchor,
  matchCount,
  getExtensionManifestPaths,
  versionFieldPatternFor,
  assertLockfileRootVersion,
  assertSingleVersionField,
  assertRewrittenVersions,
};
