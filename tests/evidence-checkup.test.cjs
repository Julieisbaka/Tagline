const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tagdoc, heading, paragraph, text } = require('./helpers/tagdoc.cjs');

const card = (title, attrs, quote = '') => ({
  type: 'card',
  content: [
    heading(title, 4),
    ...(attrs
      ? [
          {
            type: 'citation',
            attrs,
            content: [
              text([attrs.author, attrs.year, attrs.title, attrs.url].filter(Boolean).join(' ')),
            ],
          },
        ]
      : []),
    quote ? paragraph([text(quote, [{ type: 'highlight' }])]) : paragraph(),
  ],
});

test('structured cards support citation checks, recuts, extraction, and safe comment refresh', async () => {
  const { parseTagDocument } = await import('../src/lib/editor/tagDocument.js');
  const { scanCards, auditCards, citedUrls, annotateEvidence, recutIssues, citesExtract } =
    await import('../src/lib/evidence/evidenceCheckup.js');
  const files = {
    'x.tagdoc': tagdoc([
      card(
        'Claim',
        { author: 'Smith', year: '2010', url: 'https://example.com' },
        'They is ready.'
      ),
      card('No citation', null),
    ]),
  };
  const cards = scanCards(files);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].title, 'Claim');
  assert.equal(cards[0].quote, 'They is ready.');
  assert.equal(cards[0].citation.author, 'Smith');
  assert.deepEqual(citedUrls(cards), ['https://example.com']);
  const issues = auditCards(cards, {}, new Date('2026-01-01'));
  assert.ok(issues.some((issue) => issue.kind === 'stale_date'));
  assert.ok(issues.some((issue) => issue.kind === 'missing_citation'));
  assert.ok((await recutIssues(cards)).some((issue) => issue.reason === 'agreement'));

  const extracted = JSON.parse(citesExtract(cards, { tagline: true, firstLast: true }));
  const nodes = extracted.content.content;
  assert.equal(nodes[1].type, 'heading');
  assert.equal(nodes[1].content[0].text, 'Claim');
  assert.equal(nodes[2].type, 'citation');
  assert.equal(nodes[2].attrs.author, 'Smith');
  assert.doesNotMatch(JSON.stringify(extracted), /\*\*|^#/);

  const updated = annotateEvidence(files, cards, issues, ['citation'], () => 'Review citation');
  const document = parseTagDocument(updated['x.tagdoc']);
  assert.ok(
    document.content.content[0].content.some((node) => node.type === 'evidenceCheckupComment')
  );
  const rescanned = scanCards(updated);
  assert.equal(
    annotateEvidence(
      updated,
      rescanned,
      auditCards(rescanned, {}, new Date('2026-01-01')),
      ['citation'],
      () => 'Review citation'
    )['x.tagdoc'],
    updated['x.tagdoc']
  );
  assert.throws(() => scanCards({ 'broken.tagdoc': '{' }), /Invalid document JSON/);
  assert.throws(() => scanCards(files, { maxCards: 1 }), /Too many cards/);
});

test('checkup ignores Markdown and other non-vault files', async () => {
  const { scanCards, annotateEvidence } = await import('../src/lib/evidence/evidenceCheckup.js');
  const files = {
    'legacy.md': '#### Card\n**Smith 2024**\nEvidence.',
    'draft.txt': 'Plain text.',
  };
  assert.deepEqual(scanCards(files), []);
  assert.deepEqual(
    annotateEvidence(
      files,
      [],
      [{ path: 'legacy.md', kind: 'missing_citation' }],
      ['citation'],
      () => ''
    ),
    files
  );
});

test('link and source issues use structured citation fields', async () => {
  const { scanCards, citedUrls, linkIssues, sourceIssues } =
    await import('../src/lib/evidence/evidenceCheckup.js');
  const files = {
    'a.tagdoc': tagdoc([
      card('One', {
        author: 'Smith',
        year: '2020',
        title: 'Study',
        publication: 'Journal',
        url: 'https://example.com/gone',
      }),
      card('Two', { author: 'Jones', year: '1899', url: 'https://example.com/b' }),
      card('Three', { author: 'Lee', year: '2021', url: 'https://example.com/c' }),
    ]),
  };
  const cards = scanCards(files);
  assert.deepEqual(citedUrls(cards), [
    'https://example.com/gone',
    'https://example.com/b',
    'https://example.com/c',
  ]);
  assert.deepEqual(
    linkIssues(cards, {
      'https://example.com/gone': {
        status: 'dead',
        reason: 'HTTP 404',
        archiveUrl: 'https://web.archive.org/web/2020/https://example.com/gone',
      },
      'https://example.com/b': { status: 'unverified', reason: 'timed out' },
    }).map((issue) => [issue.card, issue.kind, issue.reason]),
    [['One', 'dead_link', 'HTTP 404']]
  );
  assert.deepEqual(
    sourceIssues(cards, {
      'https://example.com/gone': {
        metadata: { author: 'Jane Smith', year: '2022', title: 'Study', publication: 'Journal' },
      },
      'https://example.com/b': { metadata: { year: '2024' } },
      'https://example.com/c': { error: 'HTTP 403' },
    }).map((issue) => [issue.card, issue.kind, issue.field]),
    [
      ['One', 'source_mismatch', 'year'],
      ['Two', 'source_mismatch', 'year'],
      ['Three', 'source_unavailable', undefined],
    ]
  );
});

test('normalizeCheckup clamps numeric settings and drops unknown fields', async () => {
  const { normalizeCheckup, DEFAULT_CHECKUP } =
    await import('../src/lib/evidence/evidenceCheckup.js');
  assert.equal(normalizeCheckup({ staleYears: 'abc' }).staleYears, DEFAULT_CHECKUP.staleYears);
  assert.equal(normalizeCheckup({ staleYears: 500 }).staleYears, 100);
  assert.equal(normalizeCheckup({ linkTimeoutSeconds: 0 }).linkTimeoutSeconds, 1);
  assert.equal(normalizeCheckup({}).linkRotRetryHours, DEFAULT_CHECKUP.linkRotRetryHours);
  assert.equal(normalizeCheckup({ linkRotRetryHours: 500 }).linkRotRetryHours, 168);
  assert.deepEqual(normalizeCheckup({ requiredFields: ['url', 'bogus'] }).requiredFields, ['url']);
});

test('checkLinks rejects malformed input and skips non-public or non-HTTP URLs without network access', async () => {
  const { checkLinks } = require('../electron/evidenceLinks.cjs');
  await assert.rejects(checkLinks('https://example.com'), /list of URLs/);
  await assert.rejects(checkLinks([42]), /list of URLs/);
  const results = await checkLinks(['http://127.0.0.1/private', 'file:///etc/passwd'], {
    timeoutSeconds: 1,
  });
  assert.equal(results['http://127.0.0.1/private'].status, 'skipped');
  assert.equal(results['file:///etc/passwd'].status, 'skipped');
});
