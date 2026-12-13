const path = require('node:path');

function safeRelativePath(value) {
  if (
    typeof value !== 'string' ||
    !value ||
    path.posix.isAbsolute(value) ||
    path.win32.isAbsolute(value) ||
    /^[a-z]:/i.test(value)
  ) {
    throw new Error('Expected a relative file path inside the extension folder.');
  }
  const normalized = value.replace(/\\/g, '/');
  if (normalized.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`Invalid extension file path: ${value}`);
  }
  return normalized;
}

module.exports = { safeRelativePath };
