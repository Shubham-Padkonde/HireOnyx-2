const router = require('express').Router();
const multer = require('multer');
const { requireAuth, requireRole, requireVerifiedEmail } = require('../middleware/auth.middleware');
const { aiLimit } = require('../middleware/limits');
const { MAX_PDF_BYTES } = require('../services/resumeParserService');
const { parseResumeHandler, matchJobsHandler, matchSingleHandler, healthHandler } =
  require('../controllers/matchingController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES, files: 1, fields: 0, parts: 1, fieldNameSize: 64 },
  fileFilter: (req, file, done) => done(null, file.mimetype === 'application/pdf'),
}).single('resume');

// Check access and request quota before buffering any uploaded files.
router.use(requireAuth, requireRole('seeker'), requireVerifiedEmail, aiLimit);
router.get('/health', healthHandler);
router.post('/match-jobs', matchJobsHandler);
router.post('/match-single', matchSingleHandler);

let activeUploads = 0;
router.post('/parse-resume', async (req, res) => {
  if (activeUploads >= 2) {
    return res.status(429).json({ success: false, error: 'PDF importer busy. Try again or paste the text.' });
  }
  activeUploads++;
  try {
    const error = await new Promise(resolve => upload(req, res, resolve));
    if (error) {
      const oversized = error.code === 'LIMIT_FILE_SIZE';
      return res.status(oversized ? 413 : 400).json({
        success: false,
        error: oversized ? 'The PDF exceeds 5 MB. Paste the text or use a smaller file.'
          : 'Upload one PDF or paste the text.',
      });
    }
    return await parseResumeHandler(req, res);
  } finally {
    activeUploads--;
  }
});

module.exports = router;
