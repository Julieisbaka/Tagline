// Recomputes reviewToken values in extensions/core-registry.json from each bundled manifest.
// Usage: node scripts/update-core-registry.cjs          (rewrites the file)
//        node scripts/update-core-registry.cjs --check  (exits 1 if any token is stale)
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { validateManifest, reviewSignature } = require('../electron/extensions/manifest.cjs');

const root = path.join(__dirname, '..');
const registryFile = path.join(root, 'extensions', 'core-registry.json');

// rootDir and manifestValue are optional so callers can compute the token for a
// different checkout or for a manifest that has not been written to disk yet.
function reviewTokenFor(folder, rootDir = root, manifestValue) {
  const dir = path.join(rootDir, 'extensions', folder);
  const raw =
    manifestValue === undefined
      ? JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
      : manifestValue;
  const manifest = validateManifest(raw, dir);
  return createHash('sha256').update(reviewSignature(manifest)).digest('hex');
}

function main(argv) {
  const check = argv.includes('--check');
  const registry = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
  let stale = 0;
  for (const plugin of registry.plugins) {
    const token = reviewTokenFor(plugin.folder);
    if (plugin.reviewToken !== token) {
      stale += 1;
      console.log(`${check ? '✖' : '↻'} ${plugin.id}: ${plugin.reviewToken} -> ${token}`);
      plugin.reviewToken = token;
    } else {
      console.log(`✔ ${plugin.id}`);
    }
  }
  if (check) {
    if (stale) {
      console.error(
        `${stale} reviewToken value(s) out of date. Run: node scripts/update-core-registry.cjs`
      );
      return 1;
    }
    return 0;
  }
  if (stale) {
    fs.writeFileSync(registryFile, `${JSON.stringify(registry, null, 2)}\n`);
  }
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { registryFile, reviewTokenFor };
