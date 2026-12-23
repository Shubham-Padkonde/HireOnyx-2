// Build a complete small PDF with an xref table entirely from fictional text.
function pdf(lines, pageCount = 1, fontSize = 1) {
  const stream = 'BT /F1 ' + fontSize + ' Tf 10 790 Td 1 TL ' + lines.map(line => '(' + line + ') Tj T*').join('\n') + ' ET';
  const pages = Array.from({ length: pageCount }, (_, i) => (i + 5) + ' 0 R');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.join(' ')}] /Count ${pageCount} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ...pages.map(() => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>'),
  ];
  const size = objects.length + 1;
  let file = '%PDF-1.4\n';
  let xref = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
  objects.forEach((object, index) => {
    xref += String(file.length).padStart(10, '0') + ' 00000 n \n';
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  return Buffer.from(file + xref + 'trailer\n<< /Size ' + size + ' /Root 1 0 R >>\nstartxref\n' + file.length + '\n%%EOF');
}

const resume = pdf(['Private fictional applicant - Design and React'], 1, 12);

function applicationForm(fields, { file = resume, type = 'application/pdf', name = 'private-candidate.pdf' } = {}) {
  const body = new FormData();
  for (const [field, value] of Object.entries(fields)) body.set(field, value);
  if (file !== null) body.append('resume', new Blob([file], { type }), name);
  return body;
}

module.exports = { pdf, resume, applicationForm };
