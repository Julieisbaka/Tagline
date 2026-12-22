const test = require('node:test');
const assert = require('node:assert/strict');
const { tagdoc, heading, paragraph, text } = require('./helpers/tagdoc.cjs');

test('citesExtract and health report', async () => {
  const { scanCards, citesExtract, vaultHealthReport } =
    await import('../src/lib/evidence/evidenceCheckup.js');
  const files = {
    'a.tagdoc': tagdoc([
      {
        type: 'card',
        content: [
          heading('Tag one', 4),
          {
            type: 'citation',
            attrs: { author: 'Jane Smith', year: '2020', title: 'Title', url: 'https://x.test/a' },
            content: [text('Jane Smith 2020, Title, https://x.test/a')],
          },
          paragraph('First point. Middle. Last point.'),
        ],
      },
    ]),
  };
  const cards = scanCards(files);
  const plain = JSON.parse(citesExtract(cards)).content.content;
  assert.equal(plain[0].type, 'heading');
  assert.equal(plain[1].type, 'citation');
  assert.equal(plain[1].attrs.author, 'Jane Smith');
  assert.equal(
    plain.some((node) => node.type === 'heading' && node.content[0].text === 'Tag one'),
    false
  );
  const full = JSON.parse(citesExtract(cards, { tagline: true, firstLast: true })).content.content;
  assert.equal(full[1].type, 'heading');
  assert.equal(full[1].content[0].text, 'Tag one');
  assert.equal(full[2].type, 'citation');
  assert.equal(full[3].content[0].text, 'First point. … Last point.');
  assert.doesNotMatch(JSON.stringify(full), /\*\*|^#/);
  const report = vaultHealthReport(cards, {
    'https://x.test/a': { status: 'dead', reason: '404' },
  });
  const reportNodes = JSON.parse(report).content.content;
  assert.equal(reportNodes[0].content[0].text, 'Vault health report');
  assert.equal(reportNodes[2].content[0].text, 'a.tagdoc');
  assert.equal(reportNodes[3].content[0].text, 'Tag one: https://x.test/a (404).');
  assert.doesNotMatch(report, /(^|\n)#|<https?:\/\//);
});

test('citesExtract serializes structured citation fields and preserves quote text', async () => {
  const { scanCards, citesExtract } = await import('../src/lib/evidence/evidenceCheckup.js');
  const files = {
    'a.tagdoc': tagdoc([
      {
        type: 'card',
        content: [
          heading('A **literal** title', 4),
          {
            type: 'citation',
            attrs: { author: 'Citation', year: '2024' },
            content: [text('Citation *text*')],
          },
          paragraph('Evidence **text**.'),
        ],
      },
    ]),
  };
  const doc = JSON.parse(citesExtract(scanCards(files), { tagline: true, firstLast: true }));
  assert.equal(doc.content.content[1].content[0].text, 'A **literal** title');
  assert.equal(doc.content.content[2].content[0].text, 'Citation 2024');
  assert.equal(doc.content.content[3].content[0].text, 'Evidence **text**.');
});
