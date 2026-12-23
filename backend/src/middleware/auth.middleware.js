const jwt = require('jsonwebtoken');
const { randomUUID } = require('node:crypto');
const pool = require('../db/pool');
const { allowsSession } = require('../services/stagingAccess');

const issuer = 'hireonyx-api';
const audience = 'hireonyx-web';
const tokenLifetimeSeconds = 60 * 60;

function claims(id, version) {
  const iat = Math.floor(Date.now() / 1000);
  return { version, iat, exp: iat + tokenLifetimeSeconds, sub: id, jti: randomUUID() };
}

function sign(payload, scope) {
  return jwt.sign(payload, process.env.JWT_SECRET, { algorithm: 'HS256', issuer, audience: scope });
}

function issueToken(id, version) {
  return sign(claims(id, version), audience);
}

function startSession(req, res, profile, version) {
  const payload = claims(profile.id, version);
  const browser = req.browserSession;
  const token = sign(payload, audience);
  const result = { success: true, profile, token, expiresIn: tokenLifetimeSeconds };
  if (browser) result.sessionRestorable = browser.write(sign(payload, browser.audience), tokenLifetimeSeconds);
  return res.json(result);
}

function verify(token, scope) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256'], issuer, audience: scope, maxAge: tokenLifetimeSeconds,
    });
    if (typeof payload.jti !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(payload.jti) ||
        typeof payload.sub !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(payload.sub) ||
        !Number.isSafeInteger(payload.version) || !Number.isSafeInteger(payload.iat) ||
        !Number.isSafeInteger(payload.exp) || payload.exp > payload.iat + tokenLifetimeSeconds) return null;
    return payload;
  } catch {
    return null;
  }
}

const invalid = res => res.status(401).json({ success: false, error: 'Please sign in again.' });

function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  if (!header.startsWith('Bearer ')) return invalid(res);
  return authenticate(req, res, next, verify(header.slice(7), audience));
}

function resumeSession(req, res) {
  const browser = req.browserSession;
  if (!browser || req.get('authorization') !== undefined) return invalid(res);
  const payload = verify(browser.value, browser.audience);
  return authenticate(req, res, () => {
    // Recreate the original bearer with the same JWT ID and absolute expiry.
    // Never return or recreate a second-factor administrator credential.
    const { version, iat, exp, sub, jti } = payload;
    const expiresIn = exp - Math.floor(Date.now() / 1000);
    if (expiresIn <= 0) return invalid(res);
    const token = sign({ version, iat, exp, sub, jti }, audience);
    return res.json({ success: true, profile: req.user, token, expiresIn, sessionRestorable: true });
  }, payload);
}

function clearBrowserSession(req) {
  const browser = req.browserSession;
  if (!browser) return;
  const payload = verify(browser.value, browser.audience);
  if (payload?.jti === req.loginId && payload.sub === req.user.id) browser.clear();
}

async function authenticate(req, res, next, payload) {
  if (!payload) return invalid(res);
  // Permissions are live database state, including reviewer removal and logout.
  const { rows } = await pool.query(
    `SELECT p.id, p.full_name, u.email, p.role, (u.verified_email = u.email) IS TRUE AS email_verified, p.avatar_url, p.bio, p.skills, p.location, p.company_name,
            EXISTS (SELECT FROM reviewers WHERE user_id = p.id) AS is_reviewer
       FROM users u JOIN profiles p ON p.id = u.id
      WHERE u.id = $1 AND u.session_version = $2 AND u.disabled_at IS NULL`, [payload.sub, payload.version]
  );
  if (!rows.length || payload.exp <= Math.floor(Date.now() / 1000)) return invalid(res);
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

module.exports = {
  requireVerifiedEmail, issueToken, requireAuth, requireRole, tokenLifetimeSeconds,
  startSession, resumeSession, clearBrowserSession,
};
