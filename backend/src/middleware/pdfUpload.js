const multer = require('multer');
const { MAX_PDF_BYTES, ResumeError } = require('../services/resumeParserService');
const { failure } = require('../controllers/review.validation');

// Share one slot between matching and applying, from the first byte through
// processing. Route-level authentication and account quotas run first.
function validPdfName(name) {
  if (!/\.pdf$/i.test(name)) return false;
  // Multer exposes the multipart filename as Latin-1. Preserve high bytes
  // in international names, but reject ASCII controls including DEL.
  for (const char of name) {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

let active = 0;
function pdfUpload(handler, fields = 0) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      files: 1, fields, parts: fields + 1, fileSize: MAX_PDF_BYTES,
      fieldNameSize: 64, fieldSize: 20_000,
    },
    fileFilter: (req, file, done) => done(null, file.mimetype === 'application/pdf' &&
      validPdfName(file.originalname)),
  }).single('resume');

  return async (req, res) => {
    if (!req.is('multipart/form-data')) return failure(res, 400, 'Upload one PDF for your Resume.');
    if (Number(req.get('content-length')) > MAX_PDF_BYTES + 64 * 1024) {
      return failure(res, 413, 'The PDF upload is too large. Choose a PDF up to 5 MB.');
    }
    if (active >= 1) return failure(res, 429, 'PDF processing is busy. Please try again shortly.');
    active++;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    try {
      const error = await new Promise(resolve => {
        upload(req, res, resolve);
      });
      if (res.destroyed) return;
      if (error?.code === 'LIMIT_FILE_SIZE') return failure(res, 413, 'Choose a PDF up to 5 MB.');
      if (error || !req.file) return failure(res, 400, 'Upload one PDF and check the form fields.');
      return await handler(req, res, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (!(error instanceof ResumeError)) throw error;
      if (error.code === 'isolation') return failure(res, 503, error.message);
      return failure(res, error.code === 'busy' ? 429 : 422, error.message);
    } finally {
      res.off('close', cancel);
      req.file?.buffer?.fill(0);
      active--;
    }
  };
}

module.exports = { pdfUpload };
