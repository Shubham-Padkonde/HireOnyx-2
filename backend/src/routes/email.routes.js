const router = require('express').Router();
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const { failure, onlyFields } = require('../controllers/review.validation');
const { requestCode, confirmCode } = require('../services/emailService');

router.use(requireAuth, requireRole('recruiter'));

function respond(res, result) {
  if (result.status) return failure(res, result.status, result.error);
  return res.json({ success: true, ...result });
}

router.post('/request', async (req, res) => {
  if (req.body !== undefined && !onlyFields(req.body, [])) {
    return failure(res, 400, 'The verification email goes to the address on your account.');
  }
  return respond(res, await requestCode(req));
});

router.post('/confirm', async (req, res) => {
  if (!onlyFields(req.body, ['code']) || typeof req.body.code !== 'string' || !/^\d{8}$/.test(req.body.code)) {
    return failure(res, 400, 'Enter the eight digits from the latest verification email.');
  }
  return respond(res, await confirmCode(req, req.body.code));
});

module.exports = router;
