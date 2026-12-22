const { hkdfSync } = require('node:crypto');
const { Secret } = require('otpauth');
const { isUuid } = require('../controllers/review.validation');
const { signupSettings } = require('./signupCodes');

// An operator pins one independently verified account by UUID. The key stays
// in the secret manager after intake opens. Only the temporary email setting
// enables pairing, and removing it must not change an already paired secret.
function initialReviewer(env = process.env) {
  const { INITIAL_REVIEWER_ID: id, INITIAL_REVIEWER_KEY: key } = env;
  if (id === undefined && key === undefined) return null;
  if (!isUuid(id) || id !== id.toLowerCase() ||
      typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || /^(.{1,32})\1+$/.test(key) ||
      Object.keys(env).some(k => k.startsWith('STAGING_') || k === 'VITE_STAGING_ACCESS') ||
      [env.JWT_SECRET, env.RESUME_ENCRYPTION_KEY, env.RESEND_API_KEY, env.RESUME_SECRET_ACCESS_KEY]
        .some(other => other?.toLowerCase() === key || other === Buffer.from(key, 'hex').toString('base64'))) {
    throw new Error('Use a dedicated initial reviewer UUID and independent 32-byte key.');
  }
  const { reviewer: email } = signupSettings(env);
  const buffer = hkdfSync('sha256', Buffer.from(key, 'hex'), id, 'hireonyx/initial-reviewer/totp/v1', 20);
  const secret = new Secret({ buffer });
  let manual;
  try {
    manual = JSON.parse(env.ADMIN_TOTP_SECRETS || '{}');
  } catch {
    throw new Error('Check the private reviewer configuration.');
  }
  if (!manual || typeof manual !== 'object' || Array.isArray(manual) ||
      Object.hasOwn(manual, id) || Object.values(manual).includes(secret.base32)) {
    throw new Error('Configure each reviewer and authenticator exactly once.');
  }
  return { id, email, secret };
}

module.exports = { initialReviewer };
