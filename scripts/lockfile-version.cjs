// package-lock.json records every dependency's version, and a dependency may
// coincidentally share the project version (for example a package published as
// 0.4.0), so the project's two root-level version fields are matched
// structurally instead of by counting occurrences across the whole file.
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const NAME_FIELD = '(?:[ \\t]*"name"[ \\t]*:[ \\t]*"[^"]*",\\r?\\n)?';
const VERSION_FIELD = '[ \\t]*"version"[ \\t]*:[ \\t]*"';

function rootVersionPatterns(version) {
  const value = escapeRegExp(version);
  return [
    // The top-level "version" field, which can only start a line at column 0.
    new RegExp(`^(\\{[ \\t]*\\r?\\n${NAME_FIELD}${VERSION_FIELD})${value}(")`, 'gm'),
    // The packages[""].version field.
    new RegExp(
      `^([ \\t]*""[ \\t]*:[ \\t]*\\{[ \\t]*\\r?\\n${NAME_FIELD}${VERSION_FIELD})${value}(")`,
      'gm'
    ),
  ];
}

function replaceRootVersions(lockText, fromVersion, toVersion) {
  let text = lockText;
  for (const pattern of rootVersionPatterns(fromVersion)) {
    if ([...text.matchAll(pattern)].length !== 1) {
      throw new Error(
        `Expected the project version ${fromVersion} once in the root of package-lock.json.`
      );
    }
    text = text.replace(pattern, `$1${toVersion}$2`);
  }
  return text;
}

module.exports = { replaceRootVersions };
