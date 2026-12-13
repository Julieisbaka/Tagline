const { zipSync, strToU8 } = require('fflate');

function docx(body, extra = {}) {
  return zipSync({
    'word/document.xml': strToU8(
      `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}</w:body></w:document>`
    ),
    ...Object.fromEntries(Object.entries(extra).map(([name, value]) => [name, strToU8(value)])),
  });
}

function pdf(text = 'PDF evidence', { blankPage = false, splitText = false } = {}) {
  const stream = splitText
    ? 'BT /F1 12 Tf 72 720 Td (PDF evi) Tj /F1 14 Tf (dence) Tj ET'
    : text
      ? `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
      : '';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [3 0 R${blankPage ? ' 6 0 R' : ''}] /Count ${blankPage ? 2 : 1} >>`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    ...(blankPage ? ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'] : []),
  ];
  let result = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(result));
    result += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(result);
  result += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  result += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('');
  result += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(result));
}

module.exports = { docx, pdf };
