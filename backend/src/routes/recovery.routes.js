const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const { onlyFields, failure } = require('../controllers/review.validation');
const { passwordError } = require('../controllers/auth.controller');
const { isMailbox, mailConfigured } = require('../services/mailer');
const { requestReset, resetPassword } = require('../services/passwordRecovery');

const emailOf = body => typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
const limit = count => rateLimit({
  windowMs: 60_000, limit: count, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Try again in a minute.' },
});

router.post('/forgot-password', limit(12), (req, res) => {
  const email = emailOf(req.body);
  if (!onlyFields(req.body, ['email']) || !isMailbox(email)) {
    return failure(res, 400, 'Enter a valid email address.');
  }
  if (!mailConfigured(req.app)) return failure(res, 503, 'Email delivery unavailable. Please try again later.');

  // Respond before even looking up the account. Its existence, suspension,
  // cooldown and the provider's response must not affect this HTTP response.
  res.json({ success: true });
  requestReset(req.app, email).catch(() => console.error('Password reset request could not be delivered.'));
});

router.post('/reset-password', limit(20), async (req, res) => {
  const email = emailOf(req.body);
  const { code, newPassword } = req.body || {};
  if (!onlyFields(req.body, ['email', 'code', 'newPassword']) || !isMailbox(email) ||
      typeof code !== 'string' || !/^\d{8}$/.test(code)) {
    return failure(res, 400, 'Enter your email address and the eight-digit reset code.');
  }
  const policyError = passwordError(newPassword, email);
  if (policyError) return failure(res, 400, policyError);
  const error = await resetPassword(req.app, email, code, newPassword);
  if (error) return failure(res, 400, error);
  res.json({ success: true });
});

module.exports = router;
