const path = require('node:path');

async function buildExtensions() {
  const { build } = await import('vite');
  await build({
    configFile: false,
    publicDir: false,
    build: {
      outDir: path.join(__dirname, '..', 'extensions', 'migrator'),
      emptyOutDir: false,
      lib: {
        entry: path.join(__dirname, '..', 'extensions', 'migrator', 'main.js'),
        formats: ['es'],
        fileName: () => 'bundle.js',
      },
      target: 'es2022',
      minify: true,
    },
  });
}

if (require.main === module) {
  buildExtensions().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { buildExtensions };
