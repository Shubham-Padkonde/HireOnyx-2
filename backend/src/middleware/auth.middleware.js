const jwt = require('jsonwebtoken');
const pool = require('../db/pool');

const issuer = 'hireonyx-api';
const audience = 'hireonyx-web';
const tokenLifetimeSeconds = 60 * 60;

function issueToken(id, version) {
  return jwt.sign({ version }, process.env.JWT_SECRET, {
    subject: id, algorithm: 'HS256', issuer, audience, expiresIn: tokenLifetimeSeconds,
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
  if (typeof payload.sub !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(payload.sub) ||
      !Number.isSafeInteger(payload.version) || !Number.isSafeInteger(payload.exp)) return invalid();

  // Permissions are live database state, including reviewer removal and logout.
  const { rows } = await pool.query(
    `SELECT p.id, p.full_name, u.email, p.role, p.avatar_url, p.bio, p.skills, p.location, p.company_name,
            EXISTS (SELECT FROM reviewers WHERE user_id = p.id) AS is_reviewer
       FROM users u JOIN profiles p ON p.id = u.id
      WHERE u.id = $1 AND u.session_version = $2`, [payload.sub, payload.version]
  );
  if (!rows.length) return invalid();
  req.user = rows[0];
  req.sessionVersion = payload.version;
  return next();
}

function requireRole(role) {
  return (req, res, next) => {
    if (req.user?.role !== role) return res.status(403).json({ success: false, error: 'Access denied.' });
    return next();
  };
}

module.exports = { issueToken, requireAuth, requireRole, tokenLifetimeSeconds };
