const test = require('node:test');
const assert = require('node:assert/strict');
const { integration, signup, request } = require('./helpers');
const { parseResume } = require('../src/services/resumeParserService');
const { pdf } = require('./pdf-fixtures');

test('PDF text beyond 6,000 characters is processed for skills without silent truncation', async () => {
  const parsed = await parseResume(pdf([...Array(120).fill('Example text '.repeat(5)), 'End React']));
  assert(parsed.rawText.length > 6000);
  assert(parsed.rawText.endsWith('End React'));
  assert.deepEqual(parsed.skills, ['React']);
});

test('text extraction includes every allowed page and caps the combined character count', async () => {
  const parsed = await parseResume(pdf(['React and CSS'], 10, 11));
  assert.equal(parsed.rawText, Array(10).fill('React and CSS').join('\n\n'));
  assert.deepEqual(parsed.skills, ['React', 'CSS']);
  await assert.rejects(parseResume(pdf(Array(50).fill('Example text '.repeat(5)), 10)), /30,000/);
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

integration('authenticated PDF matching returns only recognized skills and keeps the full text private', async () => {
  const { token } = await signup('seeker');
  const contents = pdf(['Fictional developer React and CSS']);
  const body = new FormData();
  body.append('resume', new Blob([contents], { type: 'application/pdf' }), 'sample.pdf');
  const result = await request('/api/ai/parse-resume', { token, method: 'POST', body });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { success: true, profile: { skills: ['React', 'CSS'] } });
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
    assert.match(result.body.error, /pdf/i);
    assert.doesNotMatch(result.body.error, /paste/i);
    assert.doesNotMatch(result.body.error, /private example/);
  }
});
