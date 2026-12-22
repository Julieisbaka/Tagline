const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tagdoc, heading, paragraph, text } = require('./helpers/tagdoc.cjs');

const card = (title, ...content) => ({
  type: 'card',
  content: [heading(title, 4), ...content],
});
const highlighted = (value) => paragraph([text(value, [{ type: 'highlight' }])]);

test('recut analysis accepts readable fragments and flags disruptive wording', async () => {
  const { checkRecutText } = await import('../src/lib/evidence/recutCheck.js');
  assert.deepEqual(checkRecutText('The impact of climate change.'), []);
  assert.deepEqual(checkRecutText('Reduces nuclear risk.'), []);
  assert.deepEqual(checkRecutText('Because emissions are rising.'), []);
  assert.equal(checkRecutText('The plan will reduce emissions and')[0].reason, 'ending');
  assert.equal(checkRecutText('They is effective.')[0].reason, 'agreement');
  assert.equal(checkRecutText('The plan is is affordable.')[0].reason, 'repetition');
  assert.deepEqual(checkRecutText('What it is, is important.'), []);
  assert.deepEqual(checkRecutText('Because emissions are rising, the plan is necessary.'), []);
  assert.deepEqual(checkRecutText('The United States would undermine deterrence.'), []);
  assert.deepEqual(checkRecutText('There is a risk of nuclear war.'), []);
  assert.deepEqual(checkRecutText('Does the policy prevent war?'), []);
});

test('recut analysis reviews each entire card reading rather than isolated sentences or highlights', async () => {
  const { checkRecutText } = await import('../src/lib/evidence/recutCheck.js');
  const { scanCards, recutIssues } = await import('../src/lib/evidence/evidenceCheckup.js');
  assert.deepEqual(checkRecutText('The evidence shows that. the plan reduces emissions.'), []);
  const findings = checkRecutText('They is effective. The plan is is affordable.');
  assert.deepEqual(
    findings.map(({ reason }) => reason),
    ['agreement', 'repetition']
  );
  assert.ok(findings.every(({ excerpt }) => excerpt.includes('They is effective.')));
  const files = {
    'a.tagdoc': tagdoc([
      card(
        'One',
        highlighted('The evidence shows that.'),
        paragraph('Skipped'),
        highlighted('the plan reduces emissions.')
      ),
      card('Two', highlighted('They is effective.')),
    ]),
  };
  const issues = await recutIssues(scanCards(files));
  assert.equal(issues.length, 1);
  assert.equal(issues[0].card, 'Two');
  assert.equal(issues[0].excerpt, 'They is effective.');
});

test('very long readings are reported as unchecked instead of clean', async () => {
  const { scanCards, recutIssues } = await import('../src/lib/evidence/evidenceCheckup.js');
  const { checkRecutText } = await import('../src/lib/evidence/recutCheck.js');
  assert.deepEqual(checkRecutText('word '.repeat(4001).trimEnd()), [
    { reason: 'too_long', excerpt: '' },
  ]);
  const files = {
    'a.tagdoc': tagdoc([card('Long', highlighted('word '.repeat(21000)))]),
  };
  const issues = await recutIssues(scanCards(files));
  assert.equal(issues[0].kind, 'recut_unchecked');
  assert.equal(issues[0].reason, 'too_long');
});

test('recut findings target the correct cards and refresh separately from citation comments', async () => {
  const { scanCards, recutIssues, annotateEvidence } =
    await import('../src/lib/evidence/evidenceCheckup.js');
  const files = {
    'a.tagdoc': tagdoc([
      card(
        'One',
        {
          type: 'citation',
          attrs: { author: 'Smith', year: '2024' },
          content: [text('Smith 2024')],
        },
        highlighted('They is effective.')
      ),
      card('Two', highlighted('The impact of climate change.')),
    ]),
  };
  const cards = scanCards(files);
  const issues = await recutIssues(cards);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].card, 'One');
  assert.equal(issues[0].reason, 'agreement');
  assert.equal(issues[0].excerpt, 'They is effective.');
  const annotated = annotateEvidence(files, cards, issues, ['recut'], () => 'Review wording.');
  assert.equal(
    JSON.parse(annotated['a.tagdoc']).content.content[0].content[1].attrs.text,
    'Review wording.'
  );
  const rescanned = scanCards(annotated);
  assert.deepEqual(
    annotateEvidence(
      annotated,
      rescanned,
      await recutIssues(rescanned),
      ['recut'],
      () => 'Review wording.'
    ),
    annotated
  );
  assert.doesNotMatch(
    JSON.stringify(annotateEvidence(annotated, rescanned, [], ['recut'], () => '')),
    /evidenceCheckupComment/
  );
});
