const { test } = require('node:test');
const assert = require('node:assert/strict');

test('citation validation accepts supported years and public URLs without formatting text', async () => {
  const { validateCitation } = await import('../src/lib/evidence/citation.js');
  assert.equal(
    validateCitation({
      author: 'Plato',
      year: '399 BCE',
      title: 'Apology',
      url: 'https://example.com/source',
    }),
    undefined
  );
  assert.throws(() => validateCitation({ author: '', year: '24' }), /author and a year/);
  assert.throws(() => validateCitation({ author: 'Smith', year: '20245' }), /author and a year/);
  assert.throws(
    () => validateCitation({ author: 'Smith', year: '2024', url: 'file:///bad' }),
    /HTTP or HTTPS/
  );
});

test('citation labels remain plain text and ISBN/year helpers stay available', async () => {
  const { citationLabel } = await import('../src/lib/editor/debateNodes.js');
  const { expandTwoDigitYear, isValidIsbn } = await import('../src/lib/evidence/citation.js');
  assert.equal(
    citationLabel({ author: 'Smith', year: '2024', title: 'A study' }),
    'Smith 2024, A study'
  );
  assert.equal(expandTwoDigitYear(24, 2026), 2024);
  assert.equal(expandTwoDigitYear(27, 2026), 1927);
  assert.equal(isValidIsbn('978-0-201-89683-1'), true);
  assert.equal(isValidIsbn('978-0-201-89683-2'), false);
});
