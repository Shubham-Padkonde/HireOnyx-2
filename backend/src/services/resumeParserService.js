const { extractKeywords } = require('./skills');
const { processPdf, MAX_PDF_BYTES, ResumeError } = require('./pdfProcess');

async function extractTextFromPDF(buffer, signal) {
  if (signal?.aborted || !Buffer.isBuffer(buffer) || buffer.length > MAX_PDF_BYTES ||
      !buffer.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
      !buffer.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF')) {
    throw new ResumeError('invalid');
  }

  return processPdf(buffer, signal, 'skills');
}

function parseResumeText(text) {
  return { skills: extractKeywords(text), rawText: text };
}

async function parseResume(buffer, signal) {
  return parseResumeText(await extractTextFromPDF(buffer, signal));
}

module.exports = { parseResume, parseResumeText, extractTextFromPDF, ResumeError, MAX_PDF_BYTES };
