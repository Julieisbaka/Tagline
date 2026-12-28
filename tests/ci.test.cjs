const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const yaml = require('js-yaml');

test('smoke jobs install Electron before configuring its sandbox', () => {
  const workflow = yaml.load(
    fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8')
  );
  const steps = workflow.jobs.smoke.steps;
  const installIndex = steps.findIndex((step) => step.name === 'Install Electron binary');
  const sandboxIndex = steps.findIndex((step) => step.name === 'Configure Electron sandbox');
  assert.ok(installIndex >= 0 && installIndex < sandboxIndex);
  assert.equal(steps[installIndex].run, 'npx --no install-electron');
  assert.equal(steps[installIndex].if, undefined);
  assert.match(steps[sandboxIndex].run, /node_modules\/electron\/dist\/chrome-sandbox/);
});

function loadWorkflow() {
  return yaml.load(
    fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8')
  );
}

test('CI shares the renderer through cache instead of publishing a renderer-dist artifact', () => {
  const workflow = loadWorkflow();
  for (const [name, job] of Object.entries(workflow.jobs)) {
    for (const step of job.steps) {
      assert.notEqual(step.with?.name, 'renderer-dist', `${name} must not publish renderer-dist`);
      assert.notEqual(step.name, 'Share renderer build');
    }
  }
  const prepareCache = workflow.jobs.prepare.steps.find(
    (step) => step.name === 'Cache renderer build'
  );
  assert.equal(prepareCache.uses, 'actions/cache@v4');
  const smokeCache = workflow.jobs.smoke.steps.find(
    (step) => step.name === 'Restore renderer build'
  );
  assert.equal(smokeCache.uses, 'actions/cache@v4');
  assert.equal(smokeCache.with.key, prepareCache.with.key);
  assert.equal(smokeCache.with.path, 'dist');
  const smokeBuild = workflow.jobs.smoke.steps.find(
    (step) => step.name === 'Build renderer on cache miss'
  );
  assert.equal(smokeBuild.if, "steps.renderer.outputs.cache-hit != 'true'");
  assert.equal(smokeBuild.run, 'npm run build');
});

test('failed smoke shards are combined into a single downloadable artifact', () => {
  const workflow = loadWorkflow();
  const collector = workflow.jobs['collect-failures'];
  assert.ok(collector, 'collect-failures job must exist');
  assert.equal(collector.needs, 'smoke');
  assert.equal(collector.if, 'failure()');
  assert.equal(collector.permissions.actions, 'write');
  const download = collector.steps.find((step) => step.name === 'Download failure logs');
  assert.equal(download.uses, 'actions/download-artifact@v4');
  assert.equal(download.with.pattern, 'smoke-log-*');
  const upload = collector.steps.find((step) => step.name === 'Upload combined failure log');
  assert.equal(upload.uses, 'actions/upload-artifact@v4');
  assert.equal(upload.with.name, 'smoke-failures');
  assert.equal(upload.with.path, 'failures');
  const cleanup = collector.steps.find((step) => step.name === 'Remove per-shard failure logs');
  assert.equal(cleanup.uses, 'actions/github-script@v7');
  assert.match(cleanup.with.script, /deleteArtifact/);
  assert.ok(cleanup.with.script.includes('smoke-log-\\d+$'));
  const shardUpload = workflow.jobs.smoke.steps.find((step) => step.name === 'Upload failure log');
  assert.equal(shardUpload.with.name, 'smoke-log-${{ matrix.shard }}');
});

test('ESLint enforces error severities and lint scripts cover Electron ESM and Vite config', async () => {
  const rootDir = path.join(__dirname, '..');
  const eslintConfigUrl = pathToFileURL(path.join(rootDir, 'eslint.config.js')).href;
  const { default: eslintConfig } = await import(eslintConfigUrl);
  const mainConfig = eslintConfig.find((entry) => entry.rules);
  assert.ok(mainConfig, 'eslint.config.js must define a rules entry');

  const expectedErrorRules = ['curly', 'eqeqeq', 'no-unused-vars', 'react-hooks/exhaustive-deps'];
  for (const ruleName of expectedErrorRules) {
    const ruleValue = mainConfig.rules[ruleName];
    const severity = Array.isArray(ruleValue) ? ruleValue[0] : ruleValue;
    assert.equal(severity, 'error', `${ruleName} must be configured at error severity`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.lint, /--max-warnings=0/, 'lint script must include --max-warnings=0');
  for (const scriptName of ['lint', 'lint:fix']) {
    const script = pkg.scripts[scriptName];
    assert.ok(
      script.includes('electron/**/*.{cjs,mjs}'),
      `${scriptName} must include electron/**/*.{cjs,mjs}`
    );
    assert.ok(script.includes('vite.config.mjs'), `${scriptName} must include vite.config.mjs`);
  }
});

test('ESLint exits non-zero on a sample rule violation', () => {
  const rootDir = path.join(__dirname, '..');
  const eslintBin = path.join(rootDir, 'node_modules', 'eslint', 'bin', 'eslint.js');
  const result = spawnSync(
    process.execPath,
    [eslintBin, '--stdin', '--stdin-filename', 'src/lint-probe.js'],
    {
      cwd: rootDir,
      input: 'const unused = 1 == 2;\n',
      encoding: 'utf8',
    }
  );
  assert.equal(result.error, undefined, 'eslint process must launch cleanly');
  assert.notEqual(result.status, 0, 'eslint must exit non-zero on rule violations');
  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /no-unused-vars/, 'eslint output should report no-unused-vars');
  assert.match(output, /eqeqeq/, 'eslint output should report eqeqeq');
});
