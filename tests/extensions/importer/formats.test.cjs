const { test } = require('node:test');
const assert = require('node:assert/strict');
const { docx, pdf } = require('../../helpers/import-fixtures.cjs');

test('HTML export preserves structured content and escapes untrusted text and links', async () => {
  const { exportHtml } = await import('../../../extensions/importer/html.js');
  const source = JSON.stringify({
    type: 'tagline-document',
    version: 1,
    metadata: {},
    content: {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Climate' }] },
        {
          type: 'card',
          content: [
            { type: 'citation', attrs: { author: 'Smith', year: '2024' } },
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: '<script>danger</script>',
                  marks: [{ type: 'bold' }, { type: 'highlight' }],
                },
                { type: 'text', text: ' <SCRIPT>upper danger</SCRIPT>' },
                {
                  type: 'text',
                  text: ' unsafe',
                  marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
                },
                { type: 'wikiLink', attrs: { target: 'Case', alias: 'Case label' } },
              ],
            },
          ],
        },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  attrs: { colspan: 2 },
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Cell' }] }],
                },
              ],
            },
          ],
        },
      ],
    },
  });
  const html = exportHtml('<Example>', source);
  assert.match(html, /<title>&lt;Example&gt;<\/title>/);
  assert.match(html, /<h2>Climate<\/h2>/);
  assert.match(html, /<p>Smith 2024<\/p>/);
  assert.match(html, /<mark><strong>&lt;script&gt;danger&lt;\/script&gt;<\/strong><\/mark>/);
  assert.match(html, /Case label/);
  assert.match(html, /<td colspan="2"><p>Cell<\/p><\/td>/);
  assert.doesNotMatch(html, /<script\b|href="javascript:/i);
  assert.throws(() => exportHtml('Bad', '{'), /Invalid document JSON/);
});

test('DOCX imports styled text, links, lists, tables and accepted changes directly to JSON', async () => {
  const { importDocx } = await import('../../../extensions/importer/docx.js');
  const { parseTagDocument } = await import('../../../src/lib/editor/tagDocument.js');
  const source = docx(
    `
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Imported document</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/><w:u w:val="single"/><w:highlight w:val="yellow"/></w:rPr><w:t>Evidence &amp; citation</w:t></w:r>
      <w:hyperlink r:id="link"><w:r><w:t>Source</w:t></w:r></w:hyperlink>
      <w:del><w:r><w:delText>Deleted</w:delText></w:r></w:del>
      <w:ins><w:r><w:t>Accepted</w:t></w:r></w:ins></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>List item</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
  `,
    {
      'word/_rels/document.xml.rels':
        '<Relationships><Relationship Id="link" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com"/></Relationships>',
      'word/numbering.xml':
        '<w:numbering><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
    }
  );
  const { document, warnings } = importDocx(source);
  parseTagDocument(JSON.stringify(document));
  const blocks = document.content.content;
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[0].attrs.level, 2);
  assert.deepEqual(
    blocks[1].content[0].marks.map((mark) => mark.type),
    ['bold', 'underline', 'highlight']
  );
  assert.equal(blocks[1].content[1].marks[0].attrs.href, 'https://example.com');
  assert.equal(blocks[2].type, 'bulletList');
  assert.equal(blocks[3].content[0].content[0].content[0].content[0].text, 'Cell');
  assert.doesNotMatch(JSON.stringify(document), /Deleted/);
  assert.match(JSON.stringify(document), /Accepted/);
  assert.ok(warnings.some((warning) => warning.includes('Tracked changes')));
});

test('DOCX rejects invalid archives and unsafe embedded content and preserves labels for unsafe links', async () => {
  const { importDocx } = await import('../../../extensions/importer/docx.js');
  assert.throws(() => importDocx(new Uint8Array([1, 2, 3])));
  assert.throws(() => importDocx(docx('<w:altChunk/>')), /embedded document chunks/);
  assert.throws(
    () =>
      importDocx(
        docx('<w:p/>', {
          'word/styles.xml': '<!DOCTYPE x [<!ENTITY x "x">]><w:styles/>',
        })
      ),
    /document types/
  );
  const result = importDocx(
    docx('<w:p><w:hyperlink r:id="bad"><w:r><w:t>Keep label</w:t></w:r></w:hyperlink></w:p>', {
      'word/_rels/document.xml.rels':
        '<Relationships><Relationship Id="bad" Type="x/hyperlink" Target="javascript:alert(1)"/></Relationships>',
    })
  );
  assert.match(JSON.stringify(result.document), /Keep label/);
  assert.doesNotMatch(JSON.stringify(result.document), /javascript/);
  assert.ok(result.warnings.some((warning) => warning.includes('hyperlink')));
});

test('PDF extracts text directly to valid JSON and explicitly rejects image-only or invalid files', async () => {
  const { importPdf } = await import('../../../extensions/importer/pdf.js');
  const { parseTagDocument } = await import('../../../src/lib/editor/tagDocument.js');
  const { document, warnings } = await importPdf(pdf('PDF evidence', { blankPage: true }));
  parseTagDocument(JSON.stringify(document));
  assert.match(JSON.stringify(document), /PDF evidence/);
  assert.ok(warnings.some((warning) => warning.includes('1 page(s)')));
  const split = await importPdf(pdf('PDF evidence', { splitText: true }));
  assert.equal(split.document.content.content[0].content[0].text, 'PDF evidence');
  await assert.rejects(importPdf(pdf('')), /OCR/);
  await assert.rejects(importPdf(new Uint8Array([1, 2, 3])));
});
