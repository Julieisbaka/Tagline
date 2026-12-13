const path = require('node:path');

async function buildExtensions() {
  const { build } = await import('vite');
  for (const folder of ['migrator', 'imported']) {
    await build({
      configFile: false,
      publicDir: false,
      define: { 'import.meta.url': 'globalThis.location.href' },
      build: {
        outDir: path.join(__dirname, '..', 'extensions', folder),
        emptyOutDir: false,
        lib: {
          entry: path.join(__dirname, '..', 'extensions', folder, 'main.js'),
          formats: ['es'],
          fileName: () => 'bundle.js',
        },
        target: 'es2022',
        minify: true,
      },
    });
  }
}

if (require.main === module) {
  buildExtensions().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { buildExtensions };
