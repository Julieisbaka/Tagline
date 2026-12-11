const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('migrator detects inline tags outside code and headings', async () => {
  const { migrationInlineTags, migrationReadTags } =
    await import('../extensions/migrator/migrations.js');
  const content = `# Note
Some #alpha and #Beta text.

\`inline #ignored\`

\`\`\`md
#ignored
\`\`\`

## Heading #ignored

(another #gamma)`;
  assert.deepEqual(migrationInlineTags(content), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(migrationReadTags('---\ntags:\n  - alpha\n  - "#Existing"\n---\n# Note\n'), [
    'alpha',
    'existing',
  ]);
});

test('migrator moves inline tags into frontmatter and validates the result', async (t) => {
  const { migrateInlineTags, validateInlineTags, migrationSteps } =
    await import('../extensions/migrator/migrations.js');
  const { migrations, migrationPlan } = require('../electron/vaultMigrations.cjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-migrator-tags-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const nested = path.join(root, 'Nested');
  await fs.mkdir(nested);
  await fs.writeFile(path.join(nested, 'Card.md'), '# Card\nA #topic and #Another.\n');
  await fs.writeFile(
    path.join(root, 'WithFrontmatter.md'),
    '---\ntitle: Existing\ntags:\n  - kept\n---\n# Note\nA #newtag.\n'
  );
  await fs.writeFile(path.join(root, 'Image.png'), '\u0000');

  const [step] = migrationSteps();
  assert.equal(step.version, 4);
  assert.doesNotThrow(() => migrationPlan(0, [...migrations, step]));
  assert.equal(typeof step.up, 'function');
  assert.equal(typeof step.validate, 'function');

  await migrateInlineTags(root);
  await validateInlineTags(root);

  const migrated = await fs.readFile(path.join(nested, 'Card.md'), 'utf8');
  assert.match(migrated, /^---\ntags:/);
  assert.match(migrated, /- topic/);
  assert.match(migrated, /- another/);
  const withFrontmatter = await fs.readFile(path.join(root, 'WithFrontmatter.md'), 'utf8');
  assert.match(withFrontmatter, /title: Existing/);
  assert.match(withFrontmatter, /- kept/);
  assert.match(withFrontmatter, /- newtag/);
  assert.equal(await fs.readFile(path.join(root, 'Image.png'), 'utf8'), '\u0000');
});
