const { fork } = require('node:child_process');
const { dirname, join, sep } = require('node:path');
const { workerOptions, watchMemory, strict } = require('./pdfWorkerLimits');
const renderer = dirname(require.resolve('pdfjs-dist/package.json'));
const canvas = dirname(require.resolve('@napi-rs/canvas'));
// Resolve only the canvas bindings installed for this host. The loader also
// reads each binding's package.json, but needs no other @napi-rs packages.
const bindings = Object.keys(require('@napi-rs/canvas/package.json').optionalDependencies)
  .filter(name => name.startsWith('@napi-rs/canvas-'))
  .flatMap(name => {
    try {
      return [dirname(require.resolve(name, { paths: [canvas] }))];
    } catch (error) {
      if (error.code === 'MODULE_NOT_FOUND') return [];
      throw error;
    }
  });
const parser = require.resolve('pdf-parse');
// Node needs the package exports to resolve the worker's fixed import. Find
// the exact manifest without granting directory access or depending on the
// internal layout of dist/. The worker releases both reads after startup.
const parserRoot = require.resolve.paths('pdf-parse')
  .map(dir => join(dir, 'pdf-parse'))
  .find(dir => parser.startsWith(dir + sep));
if (!parserRoot) throw new Error('Cannot identify the installed PDF parser package.');
const parserManifest = join(parserRoot, 'package.json');
let running = 0;

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const errors = {
  pages: 'For skill matching, use a PDF of up to 10 pages.',
  length: 'For skill matching, choose a PDF with up to 30,000 characters.',
  empty: 'No readable text found. For skill matching, choose a searchable PDF.',
  invalid: 'Cannot read this PDF. Choose an unlocked, valid PDF.',
  applicationPages: 'Choose a Resume PDF with 1 to 5 pages.',
  dimensions: 'Use standard page dimensions for your PDF.',
  renderSize: 'The rendered PDF is too large. Reduce the image sizes and try again.',
  busy: 'PDF processing is busy. Please try again shortly.',
  isolation: 'PDF processing is temporarily unavailable. Please try again later.',
  blank: 'Choose a PDF with visible content.',
};

class ResumeError extends Error {
  constructor(code) {
    if (typeof code !== 'string' || !Object.hasOwn(errors, code)) code = 'invalid';
    super(errors[code]);
    this.code = code;
  }
}

// Only known entry scripts and rendering dependencies can be read. Keep API
// secrets out of the worker, including on the optional skill matching path.
// The strict Linux launcher additionally constrains native allocations and
// socket operations. Host-level memory and egress policy remain separate.
async function processPdf(buffer, signal, mode) {
  const render = mode === 'render';
  if ((!render && mode !== 'skills') || signal?.aborted || !Buffer.isBuffer(buffer) ||
      !buffer.length || buffer.length > MAX_PDF_BYTES) throw new ResumeError('invalid');
  const worker = render ? require.resolve('./flattenWorker') : require.resolve('./pdfWorker');
  const bootstrap = [worker, canvas, ...bindings, ...(render
    ? [require.resolve('./pdfCanvas'), join(renderer, 'legacy/build/pdf.mjs')]
    : [parser, parserManifest])];
  // PDF.js loads its worker module lazily. Only rendering needs font assets.
  const runtime = render
    ? [join(renderer, 'legacy/build/pdf.worker.mjs'), join(renderer, 'standard_fonts'), join(renderer, 'cmaps')]
    : [join(dirname(parser), 'pdf.worker.mjs')];
  if (running >= 1) throw new ResumeError('busy');
  running++;
  try {
    return await new Promise((resolve, reject) => {
      const seconds = render ? 12 : 6;
      const options = workerOptions(['--max-old-space-size=128', '--disallow-code-generation-from-strings',
        '--no-global-search-paths',
        ...(process.allowedNodeEnvironmentFlags.has('--disable-sigusr1') ? ['--disable-sigusr1'] : []),
        '--permission', '--allow-addons', ...[...bootstrap, ...runtime].map(path => '--allow-fs-read=' + path)], seconds);
      let child;
      try {
        child = fork(worker, [render ? renderer : mode, ...bootstrap], {
          env: { DISABLE_SYSTEM_FONTS_LOAD: '1' },
          ...options,
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
          serialization: 'advanced',
          timeout: seconds * 1000,
          killSignal: 'SIGKILL',
          signal,
        });
      } catch (error) {
        throw strict ? new ResumeError('isolation') : error;
      }
      let response, failed = false, admitted = !strict;
      // Retain the slot until the process has exited, even after a client abort.
      child.on('error', () => { failed = true; });
      child.once('close', (code, terminationSignal) => {
        // A deadline or resource limit can terminate a worker even for a
        // valid PDF. Fail closed without blaming the file or retrying a write.
        if (!signal?.aborted && (!admitted || terminationSignal)) {
          return reject(new ResumeError('isolation'));
        }
        const value = render ? response?.pages : response?.text;
        if (failed || signal?.aborted || code !== 0 || !value ||
            (!render && (typeof value !== 'string' || value.length > 30_000))) {
          reject(new ResumeError(response?.error));
        } else resolve(value);
      });
      const stop = () => {
        failed = true;
        child.kill('SIGKILL');
      };
      watchMemory(child, stop);
      function transmit() {
        child.once('message', data => { response = data; });
        try {
          child.send(buffer, error => { if (error) stop(); });
        } catch {
          stop();
        }
      }
      if (!strict) transmit();
      else child.once('message', ready => {
        if (ready !== 'pdf-isolated-v1' || failed || signal?.aborted) return stop();
        admitted = true;
        transmit();
      });
    });
  } finally {
    running--;
  }
}

module.exports = { processPdf, MAX_PDF_BYTES, ResumeError };
