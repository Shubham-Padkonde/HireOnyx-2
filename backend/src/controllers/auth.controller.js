const bcrypt = require('bcryptjs');
const { randomBytes } = require('node:crypto');
const pool = require('../db/pool');
const { issueToken, tokenLifetimeSeconds } = require('../middleware/auth.middleware');

const { isText, onlyFields } = require('./review.validation');
const { isMailbox } = require('../services/mailer');

const rounds = 12;
const dummyHash = bcrypt.hashSync(randomBytes(32).toString('hex'), rounds);
const fail = (res, status, error) => res.status(status).json({ success: false, error });
const cleanEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validEmail = value => isText(value, 254) && /^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(value);
const validPassword = value => typeof value === 'string' && !value.includes('\0') &&
  value.trim().length > 0 && Buffer.byteLength(value) <= 72;
const validNewPassword = value => validPassword(value) && value.isWellFormed() && [...value].length >= 15;
const passwordPolicy = 'Use at least 15 characters and at most 72 UTF-8 bytes for your password.';

exports.validNewPassword = validNewPassword;
exports.passwordPolicy = passwordPolicy;
exports.rounds = rounds;

function session(res, profile, version) {
  return res.json({
    success: true, profile, token: issueToken(profile.id, version), expiresIn: tokenLifetimeSeconds,
  });
}

exports.signup = async (req, res) => {
  if (process.env.STAGING_TEST_USERS !== undefined) {
    return fail(res, 403, 'Staging uses existing test accounts. Sign in or set a password with Forgot password.');
  }
  const { password, role } = req.body || {};
  const email = cleanEmail(req.body?.email);
  const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
  if (!['seeker', 'recruiter'].includes(role) || !isText(fullName, 100) || Object.keys(req.body).some(k => !['fullName', 'role', 'email', 'password'].includes(k))) {
    return fail(res, 400, 'Enter your name and select a valid role.');
  }
  if (!isMailbox(email)) return fail(res, 400, 'Enter a valid email address.');
  if (!validNewPassword(password)) return fail(res, 400, passwordPolicy);
  // A public demo with a single test inbox must not collect third-party accounts.
  if (process.env.STAGING_EMAIL_TO !== undefined && email !== process.env.STAGING_EMAIL_TO) {
    return fail(res, 403, 'Registration is restricted to the staging tester.');
  }
  // Hash before acquiring a connection. A single statement makes both inserts atomic.
  const hash = await bcrypt.hash(password, rounds);
  try {
    const result = await pool.query(
      `WITH account AS (
         INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email
       )
       INSERT INTO profiles (id, full_name, email, role)
       SELECT id, $3, email, $4 FROM account
       RETURNING id, full_name, email, role, false AS is_reviewer, false AS email_verified`, [email, hash, fullName, role]
    );
    return session(res, result.rows[0], 0);
  } catch (err) {
    if (err.code === '23505') return fail(res, 409, 'Could not register this account. Try signing in.');
    throw err;
  }
};

exports.login = async (req, res) => {
  const email = cleanEmail(req.body?.email);
  const password = req.body?.password;
  const denied = () => fail(res, 401, 'Invalid email or password.');
  if (!validEmail(email) || !validPassword(password)) return denied();
  const { rows: [account] } = await pool.query(
    `SELECT u.id, u.email, u.password_hash, u.session_version, p.full_name, p.role, u.disabled_at,
            (u.verified_email = u.email) IS TRUE AS email_verified,
            EXISTS (SELECT FROM reviewers WHERE user_id = u.id) AS is_reviewer
       FROM users u JOIN profiles p ON u.id = p.id
      WHERE lower(btrim(u.email)) = $1`, [email]
  );
  // Accounts awaiting an initial password must not authenticate. Spend the
  // same bcrypt work as a missing account for these non-password markers.
  const pending = account?.password_hash.startsWith('!');
  const valid = await bcrypt.compare(password, pending ? dummyHash : account?.password_hash || dummyHash);
  if (!account || account.disabled_at || pending || !valid) return denied();
  const { id, email: address, full_name, role, is_reviewer, email_verified } = account;
  return session(res, { id, email: address, full_name, role, is_reviewer, email_verified }, account.session_version);
};

exports.me = (req, res) => res.json({ success: true, profile: req.user });

exports.changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!onlyFields(req.body, ['currentPassword', 'newPassword']) || !validPassword(currentPassword)) {
    return fail(res, 400, 'Enter your current password and a new password.');
  }
  if (!validNewPassword(newPassword)) return fail(res, 400, passwordPolicy);
  const changed = () => fail(res, 409, 'The account changed. Sign in again before retrying.');
  const { rows: [account] } = await pool.query(
    'SELECT password_hash FROM users WHERE id = $1 AND session_version = $2 AND disabled_at IS NULL',
    [req.user.id, req.sessionVersion]
  );
  if (!account) return changed();
  if (!await bcrypt.compare(currentPassword, account.password_hash)) {
    return fail(res, 403, 'Current password is incorrect.');
  }
  if (newPassword === currentPassword) return fail(res, 400, 'Choose a different password.');

  // Do the expensive work outside a transaction, then reject stale changes.
  // Incrementing the session version invalidates every login, including this one.
  const hash = await bcrypt.hash(newPassword, rounds);
  const { rowCount } = await pool.query(
    `UPDATE users SET password_hash = $1, session_version = session_version + 1
      WHERE id = $2 AND session_version = $3 AND password_hash = $4 AND disabled_at IS NULL`,
    [hash, req.user.id, req.sessionVersion, account.password_hash]
  );
  if (!rowCount) return changed();
  return res.json({ success: true });
};

exports.logout = async (req, res) => {
  await pool.query(
    'UPDATE users SET session_version = session_version + 1 WHERE id = $1 AND session_version = $2',
    [req.user.id, req.sessionVersion]
  );
  return res.json({ success: true });
};
