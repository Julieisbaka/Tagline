const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MANIFEST = path.join('.tagline', 'vault.json');
// Append one step for every persisted format change. Never edit released steps.
// A step marked `adopt` only records metadata (it never rewrites user documents),
// so it is applied in place, without the wizard and without copying the vault.
// Steps without `adopt` transform data and always run through the wizard.
const migrations = [
  {
    version: 1,
    title: 'Enable vault format tracking',
    description:
      'Record the vault format so future upgrades can migrate all vault data safely. Existing documents stay unchanged.',
    adopt: true,
    async up() {},
    async validate() {},
  },
  {
    version: 2,
    title: 'Adopt the legacy inline-tag format version',
    description:
      'Reserve the version previously used by the bundled inline-tag migrator. Documents stay unchanged.',
    adopt: true,
    async up() {},
    async validate() {},
  },
  {
    version: 3,
    title: 'Separate document formats from vault format tracking',
    description:
      'Track the vault container format only. Document conversions are optional extension operations and do not change this version.',
    adopt: true,
    async up() {},
    async validate() {},
  },
  {
    version: 4,
    title: 'Adopt the legacy extension migration version',
    description:
      'Preserve compatibility with vaults upgraded by the earlier Migrator extension. Documents stay unchanged.',
    adopt: true,
    async up() {},
    async validate() {},
  },
];
const active = new Set();
const staging = new Set();
const vaultKey = (root) => {
  const resolved = path.resolve(root);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};
function assertVaultAvailable(root) {
  if (staging.has(vaultKey(root))) {
    throw new Error('A staged vault operation is in progress. Retry when it finishes.');
  }
}
const journalPath = (root) => `${root}.tagline-migration.json`;

async function exists(file) {
  try {
    await fs.lstat(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function regularPath(file, directory = false) {
  const stat = await fs.lstat(file);
  if (directory ? !stat.isDirectory() : !stat.isFile()) {
    throw new Error(`Migration requires a regular ${directory ? 'directory' : 'file'}: ${file}`);
  }
}

async function assertTree(root) {
  await regularPath(root, true);
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) {
      await assertTree(file);
    } else {
      await regularPath(file);
    }
  }
}

async function readManifest(root) {
  if (await exists(path.join(root, '.tagline'))) {
    await regularPath(path.join(root, '.tagline'), true);
  }
  const file = path.join(root, MANIFEST);
  if (!(await exists(file))) {
    return { version: 0 };
  }
  await regularPath(file);
  const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
  if (!manifest || !Number.isSafeInteger(manifest.version) || manifest.version < 0) {
    throw new Error(
      'Invalid vault format version. Restore vault.json from a backup before opening.'
    );
  }
  return manifest;
}

function migrationPlan(version, steps = migrations) {
  let transforming = false;
  for (const [index, step] of steps.entries()) {
    if (
      step.version !== index + 1 ||
      typeof step.up !== 'function' ||
      typeof step.validate !== 'function'
    ) {
      throw new Error(
        'Vault migration registry must contain consecutive versions with upgrade and validation functions.'
      );
    }
    if (step.adopt) {
      if (transforming) {
        throw new Error(
          'Vault migration registry must list adopt steps before any step that transforms data.'
        );
      }
    } else {
      transforming = true;
    }
  }
  if (!Number.isSafeInteger(version) || version < 0) {
    throw new Error('Invalid vault format version.');
  }
  if (version > steps.length) {
    throw new Error('This vault uses a newer format. Update Tagline before opening it.');
  }
  return steps.filter((step) => step.version > version);
}

async function writeManifest(root, manifest) {
  const directory = path.join(root, '.tagline');
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(root, MANIFEST);
  const temporary = path.join(directory, `.vault-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    const handle = await fs.open(temporary, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  // Persist the rename itself where the platform supports syncing a directory.
  try {
    const handle = await fs.open(directory, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Windows cannot fsync a directory; the manifest file itself was synced above.
  }
}

function backupPath(root, id, attempt = 0) {
  return attempt ? `${root}.tagline-backup-${id}-${attempt}` : `${root}.tagline-backup-${id}`;
}
function stagePath(root, id, attempt = 0) {
  return attempt ? `${root}.tagline-stage-${id}-${attempt}` : `${root}.tagline-stage-${id}`;
}
async function uniqueMigrationPaths(root) {
  for (;;) {
    const id = randomUUID();
    let attempt = 0;
    for (;;) {
      const stage = stagePath(root, id, attempt);
      const backup = backupPath(root, id, attempt);
      if (!(await exists(stage)) && !(await exists(backup)) && !(await exists(journalPath(root)))) {
        return { id, stage, backup, journal: journalPath(root) };
      }
      attempt += 1;
      if (attempt > 1000) {
        break;
      }
    }
  }
}

async function listMigrationArtifacts(root) {
  const parent = path.dirname(root);
  const base = path.basename(root);
  let entries = [];
  try {
    entries = await fs.readdir(parent, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const artifacts = [];
  for (const entry of entries) {
    const name = entry.name;
    const full = path.join(parent, name);
    if (name === `${base}.tagline-migration.json` && entry.isFile()) {
      artifacts.push({ path: full, kind: 'journal' });
    } else if (name.startsWith(`${base}.tagline-backup-`) && entry.isDirectory()) {
      artifacts.push({ path: full, kind: 'backup' });
    } else if (name.startsWith(`${base}.tagline-stage-`) && entry.isDirectory()) {
      artifacts.push({ path: full, kind: 'stage' });
    }
  }
  return artifacts;
}

async function cleanupMigrationArtifacts(root, { removeBackups = true, removeStages = true } = {}) {
  root = path.resolve(root);
  const journal = journalPath(root);
  let active = null;
  if (await exists(journal)) {
    try {
      const parsed = JSON.parse(await fs.readFile(journal, 'utf8'));
      if (parsed && typeof parsed.id === 'string') {
        active = parsed;
      }
    } catch {
      active = null;
    }
  }
  const keep = new Set();
  if (active) {
    keep.add(path.resolve(journal));
    if (active.backup) {
      keep.add(path.resolve(active.backup));
    }
    if (active.stage) {
      keep.add(path.resolve(active.stage));
    }
    // legacy record without explicit paths
    keep.add(path.resolve(`${root}.tagline-backup-${active.id}`));
    keep.add(path.resolve(`${root}.tagline-stage-${active.id}`));
  }
  const removed = [];
  for (const item of await listMigrationArtifacts(root)) {
    const resolved = path.resolve(item.path);
    if (keep.has(resolved)) {
      continue;
    }
    if (item.kind === 'backup' && !removeBackups) {
      continue;
    }
    if (item.kind === 'stage' && !removeStages) {
      continue;
    }
    if (item.kind === 'journal' && active) {
      continue;
    }
    await fs.rm(item.path, { recursive: item.kind !== 'journal', force: true });
    removed.push(item.path);
  }
  return removed;
}

// A process can stop between the two directory renames. Restore the original
// before any caller creates a missing vault directory or exposes it to writers.
async function recoverMigration(root) {
  const journal = journalPath(root);
  if (!(await exists(journal))) {
    return;
  }
  await regularPath(journal);
  let record;
  try {
    record = JSON.parse(await fs.readFile(journal, 'utf8'));
  } catch {
    // Keep the unreadable journal for inspection instead of blocking the vault forever.
    await fs.rename(journal, `${journal}.corrupt-${randomUUID()}`).catch(() => {});
    record = null;
  }
  let backup = null;
  if (record !== null) {
    const { id, backup: recordedBackup } = record || {};
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) {
      throw new Error(`Invalid migration recovery record: ${journal}`);
    }
    backup =
      typeof recordedBackup === 'string' && recordedBackup
        ? recordedBackup
        : `${root}.tagline-backup-${id}`;
  }
  if (!(await exists(root))) {
    if (!backup || !(await exists(backup))) {
      // The journal is unusable: restore the most recent backup beside the vault.
      const backups = [];
      for (const item of await listMigrationArtifacts(root)) {
        if (item.kind !== 'backup') {
          continue;
        }
        const stat = await fs.stat(item.path).catch(() => null);
        if (stat?.isDirectory()) {
          backups.push({ path: item.path, mtime: stat.mtimeMs });
        }
      }
      backups.sort((left, right) => right.mtime - left.mtime);
      backup = backups[0]?.path || null;
    }
    if (!backup) {
      throw new Error(
        `The vault folder is missing and no migration backup was found next to it: ${root}`
      );
    }
    await regularPath(backup, true);
    await fs.rename(backup, root);
  }
  // Keep interrupted staging folders for inspection rather than deleting data.
  await fs.unlink(journal).catch((error) => {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  });
}

async function migrateVault(root, steps = migrations) {
  const manifest = await readManifest(root);
  const plan = migrationPlan(manifest.version, steps);
  if (!plan.length) {
    return null;
  }
  return stageVault(root, async (stage, backup) => {
    const reports = [];
    for (const step of plan) {
      const result = await step.up(stage, { backup });
      if (result?.report) {
        reports.push(result);
      }
      await assertTree(stage);
      await step.validate(stage);
      await writeManifest(stage, { ...(await readManifest(stage)), version: step.version });
    }
    return { version: steps.length, reports };
  });
}

async function stageVault(root, operation, beforeCommit = async () => {}) {
  root = path.resolve(root);
  assertVaultAvailable(root);
  const key = vaultKey(root);
  staging.add(key);
  try {
    await recoverMigration(root);
    await assertTree(root);
    const { id, stage, backup, journal } = await uniqueMigrationPaths(root);
    const record = await fs.open(journal, 'wx');
    let result;
    let moved = false;
    try {
      try {
        await record.writeFile(JSON.stringify({ id, backup, stage }));
        await record.sync();
      } finally {
        await record.close();
      }
      await fs.cp(root, stage, {
        recursive: true,
        preserveTimestamps: true,
        errorOnExist: true,
        force: false,
        verbatimSymlinks: true,
      });
      result = await operation(stage, backup);
      await assertTree(stage);
      await beforeCommit();
      await fs.rename(root, backup);
      moved = true;
      await fs.rename(stage, root);
    } catch (error) {
      if (moved) {
        try {
          await fs.rename(backup, root);
        } catch (restoreError) {
          throw new Error(
            `Migration failed: ${error.message}. Automatic recovery failed: ${restoreError.message}. Original vault is at ${backup}. Reopen to retry recovery.`,
            { cause: error }
          );
        }
      }
      await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
      await fs.unlink(journal).catch(() => {});
      throw new Error(`Vault upgrade failed; original data is unchanged. ${error.message}`, {
        cause: error,
      });
    }
    // Once committed, cleanup failure must not report a failed migration.
    await fs.unlink(journal).catch(() => {});
    return { ...result, backup };
  } finally {
    staging.delete(key);
  }
}

// Metadata-only steps record the vault format without touching user documents,
// so they are adopted in place: no prompt, no copy, no backup.
async function adoptSteps(root, steps) {
  await assertTree(root);
  for (const step of steps) {
    await step.up(root);
    await assertTree(root);
    await step.validate(root);
    await writeManifest(root, { ...(await readManifest(root)), version: step.version });
  }
}

async function prepareVault(root, { showMessageBox, steps = migrations } = {}) {
  root = path.resolve(root);
  assertVaultAvailable(root);
  const key = process.platform === 'win32' ? root.toLowerCase() : root;
  if (active.has(key)) {
    throw new Error('A vault upgrade is already in progress.');
  }
  active.add(key);
  try {
    await recoverMigration(root);
    await fs.mkdir(root, { recursive: true });
    const manifest = await readManifest(root);
    const fromVersion = manifest.version;
    if (fromVersion > steps.length && showMessageBox) {
      migrationPlan(steps.length, steps);
      const { response } = await showMessageBox({
        type: 'warning',
        title: 'Unsupported vault format',
        message: 'This vault uses a newer format. Update Tagline or load it anyway.',
        detail: 'Tagline will load what it understands and ignore unsupported features.',
        buttons: ['Cancel', 'Load anyway'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return response === 1;
    }
    const plan = migrationPlan(fromVersion, steps);
    if (!plan.length) {
      return true;
    }
    if (!(await fs.readdir(root)).length) {
      await writeManifest(root, { version: steps.length });
      return true;
    }
    const adopting = plan.filter((step) => step.adopt);
    if (adopting.length) {
      await adoptSteps(root, adopting);
    }
    const remaining = migrationPlan((await readManifest(root)).version, steps);
    if (!remaining.length) {
      return true;
    }
    if (!showMessageBox) {
      throw new Error(
        'This vault needs an upgrade. Open it in Tagline to run the migration wizard.'
      );
    }
    const { response } = await showMessageBox({
      type: 'question',
      title: 'Vault migration wizard',
      message: `Upgrade ${path.basename(root)} from format ${fromVersion} to ${steps.length}?`,
      detail:
        remaining
          .map((step) => `${step.version}. ${step.title}\n${step.description}`)
          .join('\n\n') +
        '\n\nAll required upgrades run in order on a separate copy. The original vault is retained as a backup beside this folder. Close other apps editing this vault and pause cloud sync before continuing. Cancel leaves this vault unopened and your documents unchanged.',
      buttons: ['Back up and upgrade', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) {
      return false;
    }
    const result = await migrateVault(root, steps);
    await showMessageBox({
      type: 'info',
      title: 'Vault upgrade complete',
      message: 'Your vault is ready to open.',
      detail: `Format ${result?.version ?? steps.length}. Original backup: ${result?.backup ?? 'No changes were needed.'}\n${(result?.reports || []).map((item) => `${item.summary}\nConversion report: ${path.join(root, item.report)}`).join('\n')}\nTo restore, close Tagline and replace the upgraded folder with the backup. Keep the backup until you have checked your data.`,
      buttons: ['Open vault'],
    });
    return true;
  } finally {
    active.delete(key);
  }
}

module.exports = {
  migrations,
  migrationPlan,
  readManifest,
  migrateVault,
  recoverMigration,
  prepareVault,
  journalPath,
  listMigrationArtifacts,
  cleanupMigrationArtifacts,
  stageVault,
  assertVaultAvailable,
};
