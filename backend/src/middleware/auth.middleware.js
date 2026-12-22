const jwt = require('jsonwebtoken');
const { randomUUID } = require('node:crypto');
const pool = require('../db/pool');
const { allowsSession } = require('../services/stagingAccess');

const issuer = 'hireonyx-api';
const audience = 'hireonyx-web';
const tokenLifetimeSeconds = 60 * 60;

function issueToken(id, version) {
  return jwt.sign({ version }, process.env.JWT_SECRET, {
    subject: id, jwtid: randomUUID(), algorithm: 'HS256', issuer, audience, expiresIn: tokenLifetimeSeconds,
  });
}

async function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const invalid = () => res.status(401).json({ success: false, error: 'Please sign in again.' });
  if (!header.startsWith('Bearer ')) return invalid();
  let payload;
  try {
    payload = jwt.verify(header.slice(7), process.env.JWT_SECRET, {
      algorithms: ['HS256'], issuer, audience, maxAge: tokenLifetimeSeconds,
    });
  } catch {
    return invalid();
  }
  if (typeof payload.jti !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(payload.jti) ||
      typeof payload.sub !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(payload.sub) ||
      !Number.isSafeInteger(payload.version) || !Number.isSafeInteger(payload.exp)) return invalid();

  // Permissions are live database state, including reviewer removal and logout.
  const { rows } = await pool.query(
    `SELECT p.id, p.full_name, u.email, p.role, (u.verified_email = u.email) IS TRUE AS email_verified, p.avatar_url, p.bio, p.skills, p.location, p.company_name,
            EXISTS (SELECT FROM reviewers WHERE user_id = p.id) AS is_reviewer
       FROM users u JOIN profiles p ON p.id = u.id
      WHERE u.id = $1 AND u.session_version = $2 AND u.disabled_at IS NULL`, [payload.sub, payload.version]
  );
  if (!rows.length || payload.exp <= Math.floor(Date.now() / 1000)) return invalid();
  if (!allowsSession(rows[0])) return res.status(403).json({ success: false, error: 'Access denied.' });
  req.user = rows[0];
  req.sessionVersion = payload.version;
  req.loginId = payload.jti;
  req.expiresAt = payload.exp;
  return next();
}

function requireRole(role) {
  return (req, res, next) => {
    if (req.user?.role !== role) return res.status(403).json({ success: false, error: 'Access denied.' });
    return next();
  };
}

function requireVerifiedEmail(req, res, next) {
  if (req.user?.email_verified !== true) {
    return res.status(403).json({
      success: false, code: 'EMAIL_UNVERIFIED', error: 'Confirm your email address to continue.',
    });
  }
  return next();
}

module.exports = { requireVerifiedEmail, issueToken, requireAuth, requireRole, tokenLifetimeSeconds };
