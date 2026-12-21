const test = require('node:test');
const assert = require('node:assert/strict');
const { integration, signup, request } = require('./helpers');
const { parseResume } = require('../src/services/resumeParserService');

// Build a complete small PDF with an xref table entirely from fictional text.
function pdf(lines, pageCount = 1) {
  const stream = 'BT /F1 1 Tf 10 790 Td 1 TL ' + lines.map(line => '(' + line + ') Tj T*').join('\n') + ' ET';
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

test('PDF text beyond 6,000 characters remains editable without silent truncation', async () => {
  const parsed = await parseResume(pdf([...Array(120).fill('Example text '.repeat(5)), 'End React']));
  assert(parsed.rawText.length > 6000);
  assert(parsed.rawText.endsWith('End React'));
  assert.deepEqual(parsed.skills, ['React']);
});

test('PDF importer rejects invalid, unreadable, empty and excessive documents', async () => {
  await assert.rejects(parseResume(Buffer.from('plain text')), /Cannot read/);
  await assert.rejects(parseResume(Buffer.from('%PDF-1.4\ninvalid\n%%EOF')), /Cannot read/);
  await assert.rejects(parseResume(pdf([])), /No readable text/);
  await assert.rejects(parseResume(pdf(['Example'], 11)), /10 pages/);
  await assert.rejects(parseResume(pdf(Array(480).fill('Example text '.repeat(5)))), /30,000/);
});

test('aborting an import stops the child without leaking parser errors', async () => {
  const controller = new AbortController();
  const pending = parseResume(pdf(['Example']), controller.signal);
  controller.abort();
  await assert.rejects(pending, /Cannot read this PDF/);
});

integration('authenticated PDF upload returns editable text and extracted skills only', async () => {
  const { token } = await signup('seeker');
  const contents = pdf(['Fictional developer React and CSS']);
  const body = new FormData();
  body.append('resume', new Blob([contents], { type: 'application/pdf' }), 'sample.pdf');
  const result = await request('/api/ai/parse-resume', { token, method: 'POST', body });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.profile, {
    rawText: 'Fictional developer React and CSS', skills: ['React', 'CSS'],
  });
  assert.equal(result.headers.get('cache-control'), 'no-store');
});

integration('multipart limits and PDF content checks give safe, actionable errors', async () => {
  const { token } = await signup('seeker');
  for (const [data, type, status] of [
    ['private example', 'text/plain', 400],
    ['private example', 'application/pdf', 422],
    [Buffer.alloc(5 * 1024 * 1024 + 1), 'application/pdf', 413],
  ]) {
    const body = new FormData();
    body.append('resume', new Blob([data], { type }), 'sample.pdf');
    const result = await request('/api/ai/parse-resume', { token, method: 'POST', body });
    assert.equal(result.status, status);
    assert.match(result.body.error, /paste/i);
    assert.doesNotMatch(result.body.error, /private example/);
  }
});
