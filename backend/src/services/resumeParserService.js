const { fork } = require('node:child_process');
const { extractKeywords } = require('./skills');

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const errors = {
  pages: 'Use a PDF of up to 10 pages or paste the text.',
  length: 'The extracted text exceeds 30,000 characters. Paste a shorter version.',
  empty: 'No readable text found. Paste the text or upload a text-based PDF.',
  invalid: 'Cannot read this PDF. Paste the text or use an unlocked, text-based PDF.',
};

class ResumeError extends Error {
  constructor(code) {
    super(errors[code] || errors.invalid);
  }
}

async function extractTextFromPDF(buffer, signal) {
  if (signal?.aborted || !Buffer.isBuffer(buffer) || buffer.length > MAX_PDF_BYTES ||
      !buffer.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
      !buffer.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF')) {
    throw new ResumeError('invalid');
  }

  // PDF processing can block a JS event loop. Fork without server secrets and
  // enforce a deadline from the parent, including when the client disconnects.
  return new Promise((resolve, reject) => {
    const child = fork(require.resolve('./pdfWorker'), [], {
      env: {},
      execArgv: ['--max-old-space-size=128'],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      serialization: 'advanced',
      timeout: 6000,
      killSignal: 'SIGKILL',
      signal,
    });
    let result;
    child.once('message', message => { result = message; });
    child.on('error', () => reject(new ResumeError('invalid')));
    child.once('close', code => {
      if (code !== 0 || !result?.text) reject(new ResumeError(result?.error));
      else resolve(result.text);
    });
    child.send(buffer, error => {
      if (error) child.kill('SIGKILL');
    });
  });
}

function parseResumeText(text) {
  return { skills: extractKeywords(text), rawText: text };
}

async function parseResume(buffer, signal) {
  return parseResumeText(await extractTextFromPDF(buffer, signal));
}

module.exports = { parseResume, parseResumeText, extractTextFromPDF, ResumeError, MAX_PDF_BYTES };
