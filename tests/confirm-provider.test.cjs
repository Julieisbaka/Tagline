const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, files);
    } else if (/\.(js|jsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

test('normalizeConfirmRequest supports string and options object inputs', async () => {
  const { normalizeConfirmRequest } = await import('../src/components/dialogs/confirmContext.js');

  assert.deepEqual(normalizeConfirmRequest('Proceed with action?'), {
    message: 'Proceed with action?',
    title: null,
    confirmLabel: null,
    cancelLabel: null,
    tone: 'default',
  });

  assert.deepEqual(
    normalizeConfirmRequest({
      title: 'Delete sheet',
      message: 'Delete sheet "Off-case"?',
      confirmLabel: 'Delete sheet',
      cancelLabel: 'Keep sheet',
      tone: 'danger',
    }),
    {
      message: 'Delete sheet "Off-case"?',
      title: 'Delete sheet',
      confirmLabel: 'Delete sheet',
      cancelLabel: 'Keep sheet',
      tone: 'danger',
    }
  );

  assert.deepEqual(
    normalizeConfirmRequest({
      message: 'Open external link?',
      tone: 'unknown',
    }),
    {
      message: 'Open external link?',
      title: null,
      confirmLabel: null,
      cancelLabel: null,
      tone: 'default',
    }
  );

  assert.deepEqual(normalizeConfirmRequest(null), {
    message: '',
    title: null,
    confirmLabel: null,
    cancelLabel: null,
    tone: 'default',
  });
});

test('renderer source files do not invoke native window.confirm', () => {
  const srcFiles = walk(path.join(ROOT, 'src'));
  const offenders = srcFiles.filter((file) =>
    /\bwindow\.confirm\s*\(/.test(fs.readFileSync(file, 'utf8'))
  );
  assert.deepEqual(offenders, [], 'window.confirm must not be called in src/');
});
