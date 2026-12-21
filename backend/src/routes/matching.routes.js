const router = require('express').Router();
const { pdfUpload } = require('../middleware/pdfUpload');
const { requireAuth, requireRole, requireVerifiedEmail } = require('../middleware/auth.middleware');
const { aiLimit } = require('../middleware/limits');
const { parseResumeHandler, matchJobsHandler, matchSingleHandler, healthHandler } =
  require('../controllers/matchingController');

// Check access and request quota before buffering any uploaded files.
router.use(requireAuth, requireRole('seeker'), requireVerifiedEmail, aiLimit);
router.get('/health', healthHandler);
router.post('/match-jobs', matchJobsHandler);
router.post('/match-single', matchSingleHandler);

router.post('/parse-resume', pdfUpload(parseResumeHandler));

module.exports = router;
