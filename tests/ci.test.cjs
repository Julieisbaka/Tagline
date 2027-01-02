const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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

test('smoke jobs cache Electron downloads before installing Electron', () => {
  const workflow = loadWorkflow();
  const steps = workflow.jobs.smoke.steps;
  const cacheIndex = steps.findIndex((step) => step.name === 'Cache Electron downloads');
  const installIndex = steps.findIndex((step) => step.name === 'Install Electron binary');
  assert.ok(cacheIndex >= 0 && cacheIndex < installIndex);
  const cacheStep = steps[cacheIndex];
  assert.equal(cacheStep.uses, 'actions/cache@v4');
  assert.equal(cacheStep.with.path, '~/.cache/electron');
  assert.equal(
    cacheStep.with.key,
    "electron-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('package-lock.json') }}"
  );
  assert.equal(
    cacheStep.with['restore-keys'].trim(),
    'electron-${{ runner.os }}-${{ runner.arch }}-'
  );
});

test('prepare and smoke share the extension bundle cache and skip rebuilding on cache hit', () => {
  const workflow = loadWorkflow();
  const prepareSteps = workflow.jobs.prepare.steps;
  const smokeSteps = workflow.jobs.smoke.steps;

  const prepareCacheIndex = prepareSteps.findIndex(
    (step) => step.name === 'Cache extension bundles'
  );
  const prepareRendererBuildIndex = prepareSteps.findIndex(
    (step) => step.name === 'Build renderer'
  );
  const prepareExtBuildIndex = prepareSteps.findIndex((step) => step.name === 'Build extensions');
  assert.ok(prepareCacheIndex >= 0 && prepareCacheIndex < prepareRendererBuildIndex);
  assert.ok(prepareExtBuildIndex > prepareRendererBuildIndex);

  const smokeCacheIndex = smokeSteps.findIndex((step) => step.name === 'Restore extension bundles');
  const smokeRendererBuildIndex = smokeSteps.findIndex(
    (step) => step.name === 'Build renderer on cache miss'
  );
  const smokeExtBuildIndex = smokeSteps.findIndex((step) => step.name === 'Build extensions');
  assert.ok(smokeCacheIndex >= 0 && smokeCacheIndex < smokeRendererBuildIndex);
  assert.ok(smokeExtBuildIndex > smokeRendererBuildIndex);

  const prepareCache = prepareSteps[prepareCacheIndex];
  const smokeCache = smokeSteps[smokeCacheIndex];
  assert.equal(prepareCache.uses, 'actions/cache@v4');
  assert.equal(smokeCache.uses, 'actions/cache@v4');
  assert.equal(smokeCache.with.key, prepareCache.with.key);
  assert.equal(smokeCache.with.path, prepareCache.with.path);

  const cachedPaths = prepareCache.with.path
    .trim()
    .split('\n')
    .map((line) => line.trim());
  assert.deepEqual(cachedPaths, ['extensions/migrator/bundle.js', 'extensions/importer/bundle.js']);
  assert.equal(
    prepareCache.with.key,
    "extensions-${{ runner.os }}-${{ runner.arch }}-node24-${{ hashFiles('package.json', 'package-lock.json', 'scripts/build-extensions.cjs', 'extensions/migrator/**', 'extensions/importer/**') }}"
  );

  const prepareExtBuild = prepareSteps[prepareExtBuildIndex];
  assert.equal(
    prepareExtBuild.if,
    "steps.extensions.outputs.cache-hit != 'true' && steps.renderer.outputs.cache-hit == 'true'"
  );
  assert.equal(prepareExtBuild.run, 'node scripts/build-extensions.cjs');

  const smokeExtBuild = smokeSteps[smokeExtBuildIndex];
  assert.equal(
    smokeExtBuild.if,
    "steps.extensions.outputs.cache-hit != 'true' && steps.renderer.outputs.cache-hit == 'true'"
  );
  assert.equal(smokeExtBuild.run, 'node scripts/build-extensions.cjs');
});

test('ci-gate aggregates required CI jobs for branch protection', () => {
  const workflow = loadWorkflow();

  assert.equal(workflow.on.push.paths, undefined, 'push trigger must not use paths filters');
  assert.equal(
    workflow.on.push['paths-ignore'],
    undefined,
    'push trigger must not use paths-ignore filters'
  );
  assert.equal(
    workflow.on.pull_request.paths,
    undefined,
    'pull_request trigger must not use paths filters'
  );
  assert.equal(
    workflow.on.pull_request['paths-ignore'],
    undefined,
    'pull_request trigger must not use paths-ignore filters'
  );

  const gate = workflow.jobs['ci-gate'];
  assert.ok(gate, 'ci-gate job must exist');
  assert.deepEqual(gate.needs, ['prepare', 'lint-and-test', 'smoke']);
  assert.equal(gate.if, 'always()');
  assert.equal(gate['runs-on'], 'ubuntu-latest');
  assert.deepEqual(gate.permissions, { contents: 'read' });

  for (const step of gate.steps) {
    assert.ok(
      !step.uses?.startsWith('actions/checkout'),
      'ci-gate must not check out the repository'
    );
    assert.ok(!step.uses?.startsWith('actions/setup-node'), 'ci-gate must not set up Node.js');
  }

  const verifyStep = gate.steps.find((step) => step.name === 'Verify required CI jobs succeeded');
  assert.ok(verifyStep, 'ci-gate must include a verification step');
  assert.equal(verifyStep.env.PREPARE_RESULT, '${{ needs.prepare.result }}');
  assert.equal(verifyStep.env.LINT_AND_TEST_RESULT, '${{ needs.lint-and-test.result }}');
  assert.equal(verifyStep.env.SMOKE_RESULT, '${{ needs.smoke.result }}');
  assert.match(verifyStep.run, /"\$PREPARE_RESULT"\s*!=\s*"success"/);
  assert.match(verifyStep.run, /"\$LINT_AND_TEST_RESULT"\s*!=\s*"success"/);
  assert.match(verifyStep.run, /"\$SMOKE_RESULT"\s*!=\s*"success"/);
  assert.match(verifyStep.run, /exit 1/);
});
