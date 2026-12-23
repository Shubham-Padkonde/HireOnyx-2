const { hkdfSync } = require('node:crypto');
const { Secret } = require('otpauth');
const { transport } = require('./mailer');
const { isUuid } = require('../controllers/review.validation');

// Opt-in invitations are separate from operator-provisioned production keys.
// Neither a database grant nor the email address alone enables enrollment.
function stagingAdmin(env = process.env) {
  const { STAGING_ADMIN_ID: id, STAGING_ADMIN_KEY: key } = env;
  if (id === undefined && key === undefined) return null;
  const mail = transport(env);
  if (!isUuid(id) || !mail?.testUsers || mail.testUsers.some(user => user.id === id) ||
      typeof key !== 'string' || !/^(?:[\da-f]{32}|[\da-f]{64})$/i.test(key) ||
      /^([\da-f]{2})\1+$/i.test(key) ||
      [env.JWT_SECRET, env.RESUME_ENCRYPTION_KEY].some(other => other?.toLowerCase() === key.toLowerCase()) ||
      (env.ADMIN_TOTP_SECRETS && env.ADMIN_TOTP_SECRETS !== '{}')) {
    throw new Error('Check the isolated staging administrator settings.');
  }
  const buffer = hkdfSync('sha256', Buffer.from(key, 'hex'), id, 'hireonyx/staging/totp/v1/' + mail.stagingTo, 20);
  return { id, email: mail.stagingTo, secret: new Secret({ buffer }) };
}

function isInvited(admin, user) {
  return !!admin && user.is_reviewer && user.id === admin.id && user.email === admin.email && user.role === 'seeker';
}

module.exports = { stagingAdmin, isInvited };
