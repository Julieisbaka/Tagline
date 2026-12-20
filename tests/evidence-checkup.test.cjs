const { test } = require('node:test');
const assert = require('node:assert/strict');

test('structured cards support citation checks, recuts, extraction, and safe comment refresh', async () => {
  const { createTagDocument, serializeTagDocument, parseTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const { scanCards, auditCards, citedUrls, annotateEvidence, recutIssues, citesExtract } =
    await import('../src/lib/evidence/evidenceCheckup.js');
  const source = serializeTagDocument(
    createTagDocument({
      type: 'doc',
      content: [
        {
          type: 'card',
          content: [
            { type: 'heading', attrs: { level: 4 }, content: [{ type: 'text', text: 'Claim' }] },
            {
              type: 'citation',
              attrs: { author: 'Smith', year: '2010', url: 'https://example.com' },
              content: [{ type: 'text', text: 'Original citation text' }],
            },
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'They is ready.', marks: [{ type: 'highlight' }] }],
            },
          ],
        },
        {
          type: 'card',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'No citation' }] }],
        },
      ],
    })
  );
  const files = { 'x.tagdoc': source };
  const cards = scanCards(files);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].title, 'Claim');
  assert.equal(cards[0].quote, 'They is ready.');
  assert.equal(cards[0].citation.author, 'Smith');
  const { extensionUtilityHelper } =
    await import('../src/lib/extensions/extensionUtilityHelpers.js');
  assert.equal(extensionUtilityHelper('helpers.checkup.scan', [files])[0].citation.author, 'Smith');
  assert.deepEqual(citedUrls(cards), ['https://example.com']);
  const issues = auditCards(cards, {}, new Date('2026-01-01'));
  assert.ok(issues.some((issue) => issue.kind === 'stale_date'));
  assert.ok(issues.some((issue) => issue.kind === 'missing_citation'));
  assert.ok((await recutIssues(files, cards)).some((issue) => issue.reason === 'agreement'));
  assert.match(citesExtract(files, cards), /Original citation text/);
  const updated = annotateEvidence(files, cards, issues, ['citation'], () => 'Review citation');
  const document = parseTagDocument(updated['x.tagdoc']);
  assert.equal(document.content.content[0].content[1].type, 'evidenceCheckupComment');
  assert.equal(document.content.content[0].content[2].content[0].text, 'Original citation text');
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

test('structured citation extraction escapes backslashes before Markdown parsing', async () => {
  const { createTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const { scanCards } = await import('../src/lib/evidence/evidenceCheckup.js');
  const source = serializeTagDocument(
    createTagDocument({
      type: 'doc',
      content: [
        {
          type: 'card',
          content: [
            {
              type: 'citation',
              attrs: {},
              content: [{ type: 'text', text: '\\Smith 2020' }],
            },
          ],
        },
      ],
    })
  );

  assert.deepEqual(scanCards({ 'x.tagdoc': source })[0].citation, {
    author: '\\Smith',
    year: '2020',
    title: '',
    publication: '',
    url: '',
    accessed: '',
  });
});

test('scanCards resolves Ibid within each document and reports original document spans', async () => {
  const { scanCards, citedUrls } = await import('../src/lib/evidence/evidenceCheckup.js');
  const text =
    '---\r\ntitle: Test\r\n---\r\n#### One\r\n' +
    '**Smith 2020** — "Study", [report][ref], p. 5\r\n' +
    '#### Two\r\n**Ibid., p. 12**\r\n#### Three\r\nIbid.\r\n\r\n' +
    '[ref]: https://example.com/report\r\n#### Missing\r\nNo citation.\r\n#### Last\r\nIbid.\r\n';
  const cards = scanCards({ 'a.md': text, 'b.md': '#### Start\nIbid.\n' });
  const [first, second, third, , last, other] = cards;
  assert.equal(first.citation.url, 'https://example.com/report');
  assert.equal(
    text.slice(first.citationFieldSpans.url.start, first.citationFieldSpans.url.end),
    '[report][ref]'
  );
  assert.deepEqual(second.citationFieldSpans.author, first.citationFieldSpans.author);
  assert.equal(
    text.slice(second.citationFieldSpans.locator.start, second.citationFieldSpans.locator.end),
    'p. 12'
  );
  assert.deepEqual(third.citationFieldSpans.locator, second.citationFieldSpans.locator);
  assert.ok(third.citationInheritedFields.includes('url'));
  assert.equal(second.citationAuthorKind, 'name');
  assert.equal(last.citation.author, '');
  assert.equal(other.citation.author, '');
  assert.equal(second.citationIbidResolved, true);
  assert.equal(other.citationIbidResolved, false);
  assert.deepEqual(citedUrls(cards), ['https://example.com/report']);
});

test('scanCards parses cite lines written by createCitation and ignores cards without one', async () => {
  const { createCitation } = await import('../src/lib/evidence/citation.js');
  const { scanCards } = await import('../src/lib/evidence/evidenceCheckup.js');
  const cite = createCitation({
    author: 'Smith',
    year: '2019',
    title: 'A *study*',
    publication: 'Journal Vol 2',
    url: 'https://example.com/article',
    accessed: '2024-01-02',
  });
  const cards = scanCards({
    'a.md': `#### Tag one\n${cite}\nbody\n\n#### Tag two\nno cite here\n\n# Heading\n#### Tag three\n**Jones 2024**\n`,
  });
  assert.equal(cards.length, 3);
  assert.deepEqual(cards[0].citation, {
    author: 'Smith',
    year: '2019',
    title: 'A *study*',
    publication: 'Journal',
    url: 'https://example.com/article',
    accessed: '2024-01-02',
    volume: '2',
  });
  assert.equal(cards[1].citation, null);
  assert.equal(cards[2].title, 'Tag three');
  assert.deepEqual(
    { author: cards[2].citation.author, year: cards[2].citation.year, url: cards[2].citation.url },
    { author: 'Jones', year: '2024', url: '' }
  );
});

test('auditCards flags missing citations, incomplete fields, and stale dates per the chosen checks', async () => {
  const { scanCards, auditCards } = await import('../src/lib/evidence/evidenceCheckup.js');
  const { createCitation } = await import('../src/lib/evidence/citation.js');
  const cite = createCitation({
    author: 'Smith',
    year: '2019',
    title: 'T',
    publication: 'P',
    url: 'https://example.com/article',
    accessed: '2024-01-02',
  });
  const cards = scanCards({
    'a.md': `#### One\n${cite}\n\n#### Two\nnothing\n\n#### Three\n**Jones 2024**\n`,
  });
  const now = new Date('2026-11-01T12:00:00');

  const all = auditCards(cards, {}, now);
  assert.deepEqual(
    all.map((issue) => [issue.card, issue.kind]),
    [
      ['One', 'stale_date'],
      ['Two', 'missing_citation'],
      ['Three', 'missing_fields'],
    ]
  );
  assert.deepEqual(all[2].fields, ['title', 'publication', 'url', 'accessed']);
  assert.equal(all[0].age, 7);

  const onlyStale = auditCards(cards, { checks: { citations: false } }, now);
  assert.deepEqual(
    onlyStale.map((issue) => issue.kind),
    ['stale_date']
  );

  const threshold = auditCards(cards, { checks: { citations: false }, staleYears: 10 }, now);
  assert.equal(threshold.length, 0);

  const urlOnly = auditCards(cards, { checks: { stale: false }, requiredFields: ['url'] }, now);
  assert.deepEqual(
    urlOnly.map((issue) => [issue.card, issue.kind, issue.fields]),
    [
      ['Two', 'missing_citation', undefined],
      ['Three', 'missing_fields', ['url']],
    ]
  );
});

test('linkIssues reports only dead links and keeps archived copies', async () => {
  const { scanCards, citedUrls, linkIssues } =
    await import('../src/lib/evidence/evidenceCheckup.js');
  const cards = scanCards({
    'a.md':
      '#### One\n**Smith 2020** — [https://example.com/gone](https://example.com/gone)\n\n#### Two\n**Jones 2021** — [https://example.com/slow](https://example.com/slow)\n',
  });
  assert.deepEqual(citedUrls(cards), ['https://example.com/gone', 'https://example.com/slow']);
  const issues = linkIssues(cards, {
    'https://example.com/gone': {
      status: 'dead',
      reason: 'HTTP 404',
      archiveUrl: 'https://web.archive.org/web/2020/https://example.com/gone',
    },
    'https://example.com/slow': { status: 'unverified', reason: 'timed out' },
  });

  assert.deepEqual(issues, [
    {
      path: 'a.md',
      card: 'One',
      lineIndex: 0,
      kind: 'dead_link',
      url: 'https://example.com/gone',
      reason: 'HTTP 404',
      archiveUrl: 'https://web.archive.org/web/2020/https://example.com/gone',
    },
  ]);
});

test('source comparison flags only comparable differences and reports unavailable sources', async () => {
  const { scanCards, sourceIssues } = await import('../src/lib/evidence/evidenceCheckup.js');
  const cards = scanCards({
    'a.md':
      '#### One\n**Smith 2020** — "Study", Journal, [x](https://example.com/a)\n' +
      '#### Two\n**Jones 1899** — [x](https://example.com/b)\n' +
      '#### Three\n**Lee 2021** — [x](https://example.com/c)\n',
  });
  const issues = sourceIssues(cards, {
    'https://example.com/a': {
      metadata: { author: 'Jane Smith', year: '2022', title: 'Study', publication: 'Journal' },
    },
    'https://example.com/b': { metadata: { year: '2024' } },
    'https://example.com/c': { error: 'HTTP 403' },
  });
  assert.deepEqual(
    issues.map((item) => [item.card, item.kind, item.field]),
    [
      ['One', 'source_mismatch', 'year'],
      ['Two', 'source_not_comparable', undefined],
      ['Three', 'source_unavailable', undefined],
    ]
  );
  assert.equal(issues[0].citationValue, '2020');
  assert.equal(issues[0].sourceValue, '2022');
});

test('comments target duplicate card headings, refresh idempotently and preserve other categories', async () => {
  const { scanCards, auditCards, annotateEvidence } =
    await import('../src/lib/evidence/evidenceCheckup.js');
  const files = { 'a.md': '#### Same\r\n**Smith 2024**\r\nbody\r\n#### Same\r\nNo citation\r\n' };
  const cards = scanCards(files);
  const issues = auditCards(cards, { checks: { stale: false } });
  const describe = (issue) =>
    issue.kind === 'missing_citation'
      ? 'No citation --- needs review.'
      : `Missing ${issue.fields.join(', ')}.`;
  const result = annotateEvidence(files, cards, issues, ['citation'], describe);
  assert.match(
    result['a.md'],
    /#### Same\r\n<!-- Evidence checkup \(citation\): Missing title, publication, url, accessed\. -->\r\n\*\*Smith/
  );
  assert.match(
    result['a.md'],
    /#### Same\r\n<!-- Evidence checkup \(citation\): No citation - - - needs review\. -->\r\nNo citation/
  );
  const rescanned = scanCards(result);
  const again = annotateEvidence(
    result,
    rescanned,
    auditCards(rescanned, { checks: { stale: false } }),
    ['citation'],
    describe
  );
  assert.deepEqual(again, result);
  const linkIssue = {
    path: 'a.md',
    card: 'Same',
    lineIndex: rescanned[0].lineIndex,
    kind: 'dead_link',
  };
  const withLink = annotateEvidence(
    result,
    rescanned,
    [linkIssue],
    ['link'],
    () => 'Link is dead.'
  );
  assert.match(
    withLink['a.md'],
    /Evidence checkup \(citation\).* -->\r\n<!-- Evidence checkup \(link\): Link is dead\. -->/
  );
  const sourceCard = scanCards(withLink)[0];
  const withSource = annotateEvidence(
    withLink,
    scanCards(withLink),
    [
      { path: 'a.md', lineIndex: sourceCard.lineIndex, kind: 'source_mismatch' },
      { path: 'a.md', lineIndex: sourceCard.lineIndex, kind: 'source_unavailable' },
    ],
    ['source'],
    () => 'Source mismatch.'
  );
  assert.match(withSource['a.md'], /Evidence checkup \(source\): Source mismatch\./);
  const resolved = annotateEvidence(withSource, scanCards(withSource), [], ['citation'], describe);
  assert.doesNotMatch(resolved['a.md'], /Evidence checkup \(citation\)/);
  assert.match(resolved['a.md'], /Evidence checkup \(link\)/);
  assert.match(resolved['a.md'], /Evidence checkup \(source\)/);
});

test('checkup never scans or annotates structured vault files', async () => {
  const { scanCards, annotateEvidence } = await import('../src/lib/evidence/evidenceCheckup.js');
  const files = {
    'notes.md': '#### Card\nNo citation',
    'grid.flow': '#### Not a Markdown card\nData',
  };
  const cards = scanCards(files);
  assert.deepEqual(
    cards.map((card) => card.path),
    ['notes.md']
  );
  const result = annotateEvidence(
    files,
    cards,
    [{ ...cards[0], kind: 'missing_citation' }],
    ['citation'],
    () => 'No citation.'
  );
  assert.equal(result['grid.flow'], files['grid.flow']);
});

test('structured checkup comments survive document edits and can be refreshed afterward', async () => {
  const { getSchema } = await import('@tiptap/core');
  const { EditorState } = await import('@tiptap/pm/state');
  const { Card, Citation } = await import('../src/lib/editor/debateNodes.js');
  const { createTagDocument, parseTagDocument, serializeTagDocument } =
    await import('../src/lib/editor/tagDocument.js');
  const { visualExtensions } = await import('../src/lib/editor/visualExtensions.js');
  const { scanCards, annotateEvidence } = await import('../src/lib/evidence/evidenceCheckup.js');
  const document = createTagDocument({
    type: 'doc',
    content: [
      {
        type: 'card',
        content: [
          { type: 'heading', attrs: { level: 4 }, content: [{ type: 'text', text: 'Card' }] },
          {
            type: 'evidenceCheckupComment',
            attrs: { category: 'citation', text: 'No citation.' },
          },
          { type: 'evidenceCheckupComment', attrs: { category: 'source', text: 'Mismatch.' } },
          {
            type: 'evidenceCheckupComment',
            attrs: { category: 'recut', text: 'Review fragment.' },
          },
          { type: 'paragraph', content: [{ type: 'text', text: 'Text' }] },
        ],
      },
    ],
  });
  const schema = getSchema([...visualExtensions(), Card, Citation]);
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(document.content) });
  let textPosition;
  state.doc.descendants((node, position) => {
    if (node.isText && node.text === 'Text') {
      textPosition = position + node.nodeSize;
    }
  });
  assert.notEqual(textPosition, undefined);
  const edited = state.apply(state.tr.insertText(' updated', textPosition));
  const files = {
    'a.tagdoc': serializeTagDocument({ ...document, content: edited.doc.toJSON() }),
  };
  const cards = scanCards(files);
  const result = annotateEvidence(files, cards, [], ['citation'], () => '');
  const updated = parseTagDocument(result['a.tagdoc']);
  const contents = updated.content.content[0].content;
  assert.deepEqual(
    contents
      .filter((node) => node.type === 'evidenceCheckupComment')
      .map((node) => node.attrs.category),
    ['source', 'recut']
  );
  assert.equal(contents.at(-1).content[0].text, 'Text updated');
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
