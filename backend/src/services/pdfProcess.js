const { fork } = require('node:child_process');
const { dirname } = require('node:path');
const renderer = dirname(require.resolve('pdfjs-dist/package.json'));
const canvas = dirname(dirname(require.resolve('@napi-rs/canvas')));
const parser = require.resolve('pdf-parse');
let running = 0;

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const errors = {
  pages: 'For skill matching, use a PDF of up to 10 pages.',
  length: 'For skill matching, choose a PDF with up to 30,000 characters.',
  empty: 'No readable text found. For skill matching, choose a searchable PDF.',
  invalid: 'Cannot read this PDF. Choose an unlocked, valid PDF.',
  applicationPages: 'Choose a résumé PDF with 1 to 5 pages.',
  dimensions: 'Use standard page dimensions for your PDF.',
  renderSize: 'The rendered PDF is too large. Reduce the image sizes and try again.',
  busy: 'PDF processing is busy. Please try again shortly.',
  blank: 'Choose a PDF with visible content.',
};

class ResumeError extends Error {
  constructor(code) {
    super(errors[code] || errors.invalid);
    this.code = code;
  }
}

// Only known entry scripts and rendering dependencies can be read. Keep API
// secrets out of the worker, including on the optional skill matching path.
// Native canvas memory and network access also need OS limits in production.
async function processPdf(buffer, signal, mode) {
  const render = mode === 'render';
  const worker = render ? require.resolve('./flattenWorker') : require.resolve('./pdfWorker');
  const paths = render ? [renderer, canvas] : [renderer, canvas, parser];
  const readable = render ? paths : [renderer, canvas, dirname(parser)];
  if (signal?.aborted) throw new ResumeError('invalid');
  if (running >= 1) throw new ResumeError('busy');
  running++;
  try {
    return await new Promise((resolve, reject) => {
      const child = fork(worker, paths, {
        env: { DISABLE_SYSTEM_FONTS_LOAD: '1' },
        execArgv: ['--max-old-space-size=128', '--disallow-code-generation-from-strings',
          '--permission', '--allow-addons', ...[worker, ...readable].map(path => '--allow-fs-read=' + path)],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        serialization: 'advanced',
        timeout: render ? 12000 : 6000,
        killSignal: 'SIGKILL',
        signal,
      });
      let response, failed = false;
      child.once('message', data => { response = data; });
      // Retain the slot until the process has exited, even after a client abort.
      child.on('error', () => { failed = true; });
      child.once('close', code => {
        const value = render ? response?.pages : response?.text;
        if (failed || signal?.aborted || code !== 0 || !value) reject(new ResumeError(response?.error || 'invalid'));
        else resolve(value);
      });
      child.send(buffer, error => { if (error) child.kill('SIGKILL'); });
    });
  } finally {
    running--;
  }
}

module.exports = { processPdf, MAX_PDF_BYTES, ResumeError };
