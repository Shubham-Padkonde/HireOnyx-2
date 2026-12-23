const { createHash } = require('node:crypto');
const { TOTP } = require('otpauth');
const pool = require('../db/pool');

const { stagingAdmin, isInvited } = require('../services/stagingAdmin');
const { initialReviewer } = require('../services/initialReviewer');

function authenticator(userId) {
  const initial = initialReviewer();
  if (initial?.id === userId) return new TOTP({ secret: initial.secret, digits: 6, period: 30 });
  const invitation = stagingAdmin();
  if (invitation) return invitation.id === userId ? new TOTP({ secret: invitation.secret, digits: 6, period: 30 }) : null;
  // Private, operator-provisioned map. One unique 160-bit seed per reviewer.
  // Access needs both a current grant in the database and an independent seed.
  try {
    const secrets = JSON.parse(process.env.ADMIN_TOTP_SECRETS || '{}');
    const seed = secrets[userId];
    if (typeof seed !== 'string' || !/^[A-Z2-7]{32}$/.test(seed) ||
        Object.values(secrets).filter(value => value === seed).length !== 1) return null;
    return new TOTP({ secret: seed, digits: 6, period: 30 });
  } catch {
    return null;
  }
}

const digest = value => createHash('sha256').update(value).digest('hex');

// Recheck the production grant requirements inside the same transaction as
// unlock or moderation. A change may have committed since requireAuth ran.
// Only manually provisioned local reviewers may also be recruiters.
async function reviewerGrant(client, req, { dedicated, session, lock }) {
  const values = [req.user.id, req.sessionVersion, req.user.email, req.user.role,
    process.env.NODE_ENV === 'production' || dedicated];
  if (session) values.push(req.loginId, req.adminDigest);
  const { rows: [grant] } = await client.query(
    `SELECT r.user_id${session ? ', s.expires_at' : ''}
       FROM reviewers r
       JOIN users u ON u.id = r.user_id
       JOIN profiles p ON p.id = u.id
       ${session ? 'JOIN admin_sessions s ON s.user_id = r.user_id' : ''}
      WHERE r.user_id = $1 AND u.session_version = $2 AND u.disabled_at IS NULL
        AND u.email = $3 AND p.email = u.email AND p.role = $4
        AND (NOT $5::boolean OR (p.role = 'seeker' AND u.verified_email = u.email))
      ${session ? 'AND s.login_id = $6 AND s.token_digest = $7 AND s.expires_at > clock_timestamp()' : ''}
      ${lock ? 'FOR SHARE' : ''}`, values
  );
  return grant;
}

async function checkReviewer(client, req, lock) {
  if (!req.user.is_reviewer || !req.adminDigest || !authenticator(req.user.id)) return false;
  const invitation = stagingAdmin();
  if (invitation && (!isInvited(invitation, req.user) || !req.user.email_verified)) return false;
  const initial = initialReviewer();
  if (initial?.id === req.user.id && (!req.user.email_verified || req.user.role !== 'seeker' ||
      (initial.email && initial.email !== req.user.email))) return false;
  const grant = await reviewerGrant(client, req, {
    dedicated: !!invitation || initial?.id === req.user.id, session: true, lock,
  });
  // A row lock may have waited past either deadline.
  const now = Date.now();
  return Boolean(grant && grant.expires_at.getTime() > now && req.expiresAt * 1000 > now);
}

const lockReviewer = (client, req) => checkReviewer(client, req, true);

async function requireAdmin(req, res, next) {
  const value = req.get('X-Admin-Session');
  if (value && /^[a-f0-9]{64}$/.test(value)) req.adminDigest = digest(value);
  if (!(await checkReviewer(pool, req, false))) {
    return res.status(403).json({ success: false, code: 'ADMIN_LOCKED', error: 'Unlock admin access to continue.' });
  }
  return next();
}

module.exports = { authenticator, digest, reviewerGrant, lockReviewer, requireAdmin };
