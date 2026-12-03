const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const suites = require('./smoke-suites.json');
const [name] = process.argv.slice(2);

function run(executable, args) {
  const result = spawnSync(executable, args, { cwd: root, env: process.env, stdio: 'inherit' });
  if (result.error) {
    console.error(`Could not start ${executable}: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

function main() {
  const suite = Object.hasOwn(suites, name) ? suites[name] : null;
  if (!suite) {
    console.error(
      `Usage: npm run test:smoke -- <suite>\nSuites: ${Object.keys(suites).join(', ')}`
    );
    process.exitCode = 2;
    return;
  }

  if (suite.build !== false && process.env.TAGLINE_TEST_DIST_READY !== '1') {
    const npmCli = process.env.npm_execpath;
    if (!npmCli) {
      console.error('Run smoke suites through npm so the renderer build can use npm_execpath.');
      process.exitCode = 1;
      return;
    }
    const buildStatus = run(process.execPath, [npmCli, 'run', 'build']);
    if (buildStatus !== 0) {
      process.exitCode = buildStatus;
      return;
    }
  }

  const executable = suite.runtime === 'electron' ? require('electron') : process.execPath;
  process.exitCode = run(executable, [path.resolve(root, suite.file)]);
}

main();
