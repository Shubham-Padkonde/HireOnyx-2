const bcrypt = require('bcryptjs');
const { randomBytes } = require('node:crypto');
const pool = require('../db/pool');
const { issueToken, tokenLifetimeSeconds } = require('../middleware/auth.middleware');

const { isText, onlyFields, isUuid } = require('./review.validation');
const { signupSettings, requestSignupCode, checkCode, createVerifiedAccount } = require('../services/signupCodes');
const { isMailbox } = require('../services/mailer');
const { accountLookup } = require('../services/stagingAccess');
const { minimumLength, normalizeForScreening, loadPasswordScreening } = require('../services/passwordScreening');

const isBlocked = loadPasswordScreening(process.env.PASSWORD_BLOCKLIST_FILE);
const rounds = 12;
const dummyHash = bcrypt.hashSync(randomBytes(32).toString('hex'), rounds);
const fail = (res, status, error) => res.status(status).json({ success: false, error });
const cleanEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validEmail = value => isText(value, 254) && /^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(value);
const validPassword = value => typeof value === 'string' && !value.includes('\0') &&
  value.trim().length > 0 && Buffer.byteLength(value) <= 72;
const passwordPolicy = `Use at least ${minimumLength} characters excluding spaces at the start and end, and at most 72 UTF-8 bytes.`;

// Apply only to new passwords. Compare the whole normalized value locally.
// Never change the bytes given to bcrypt or transmit passwords to another service.
function passwordError(value, email) {
  if (!validPassword(value) || !value.isWellFormed() || [...value].length < minimumLength) return passwordPolicy;
  const normalized = normalizeForScreening(value);
  if ([...normalized].length < minimumLength) return passwordPolicy;
  if (isBlocked(normalized)) {
    return 'This password is on a list of common or compromised passwords. Choose a unique passphrase or use a password manager.';
  }
  if (normalized === email.toLowerCase() || normalized === email.split('@')[0].toLowerCase() ||
      /^(.{1,8})\1+$/us.test(normalized) ||
      ['123456789012345', '1234567890123456', 'password123456789',
        'qwertyuiopasdfghjkl', 'hireonyxpassword'].includes(normalized)) {
    return 'This password is too predictable. Use a unique passphrase or a password manager.';
  }
  return null;
}

exports.passwordError = passwordError;
exports.rounds = rounds;

function session(res, profile, version) {
  return res.json({
    success: true, profile, token: issueToken(profile.id, version), expiresIn: tokenLifetimeSeconds,
  });
}

function signupInput(req, res, fields) {
  if (process.env.STAGING_TEST_USERS !== undefined) {
    fail(res, 403, 'Staging uses existing test accounts. Sign in or set a password with Forgot password.');
    return;
  }
  const email = cleanEmail(req.body?.email);
  const role = req.body?.role;
  if (!onlyFields(req.body, fields) || !['seeker', 'recruiter'].includes(role)) {
    fail(res, 400, 'Enter your email and select a valid role.');
    return;
  }
  if (!isMailbox(email) || email.endsWith('@hireonyx.test') ||
      (process.env.NODE_ENV === 'production' && /(?:@|\.)(?:test|invalid|localhost|example|example\.(?:org|net|com))$/.test(email))) {
    fail(res, 400, 'Enter a valid email address.');
    return;
  }
  if (process.env.STAGING_EMAIL_TO !== undefined && email !== process.env.STAGING_EMAIL_TO) {
    fail(res, 403, 'Registration is restricted to the staging tester.');
    return;
  }
  const { reviewer } = signupSettings(process.env);
  if (reviewer && (email !== reviewer || role !== 'seeker')) {
    fail(res, 403, 'Registration is not open yet.');
    return;
  }
  return { email, role };
}

exports.requestSignup = async (req, res) => {
  const input = signupInput(req, res, ['email', 'role']);
  if (!input) return;
  const result = await requestSignupCode(req.app, input.email, input.role);
  if (result.status) return fail(res, result.status, result.error);
  return res.status(202).json({ success: true, ...result });
};

exports.signup = async (req, res) => {
  const input = signupInput(req, res, ['email', 'role', 'fullName', 'password', 'code', 'challengeId']);
  if (!input) return;
  const { email, role } = input;
  const { password, code, challengeId } = req.body;
  const fullName = typeof req.body.fullName === 'string' ? req.body.fullName.trim() : '';
  if (!isText(fullName, 100)) return fail(res, 400, 'Enter your full name.');
  const error = passwordError(password, email);
  if (error) return fail(res, 400, error);
  const invalid = () => fail(res, 400, 'Invalid or expired code. Use the latest signup code or request another.');
  if (!isUuid(challengeId) || typeof code !== 'string' || !/^\d{8}$/.test(code)) return invalid();
  const proof = await checkCode(email, role, challengeId, code);
  if (!proof) return invalid();
  const hash = await bcrypt.hash(password, rounds);
  const result = await createVerifiedAccount(proof, email, hash, fullName, role);
  if (!result) return invalid();
  if (!result.profile) return fail(res, 409, 'This email already has an account. Sign in or reset your password.');
  return session(res, result.profile, 0);
};

exports.login = async (req, res) => {
  const email = cleanEmail(req.body?.email);
  const password = req.body?.password;
  const denied = () => fail(res, 401, 'Invalid email or password.');
  if (!onlyFields(req.body, ['email', 'password']) || !validEmail(email) || !validPassword(password)) return denied();
  // Reserve before hashing, without holding a connection or row lock during bcrypt.
  // Saturation never extends the window. Unknown and unavailable accounts use
  // the same generic denial and dummy comparison. Recovery remains available.
  const lookup = accountLookup(email);
  const { rows: [account] } = await pool.query(
    `UPDATE users SET
       login_attempts = CASE WHEN login_window_started_at > statement_timestamp() - interval '5 minutes'
                             THEN login_attempts + 1 ELSE 1 END,
       login_window_started_at = CASE WHEN login_window_started_at > statement_timestamp() - interval '5 minutes'
                                      THEN login_window_started_at ELSE statement_timestamp() END
     WHERE ${lookup.condition} AND disabled_at IS NULL
       AND (login_attempts < 10 OR login_window_started_at <= statement_timestamp() - interval '5 minutes')
     RETURNING id, password_hash, session_version`, lookup.values
  );
  // Accounts awaiting an initial password must not authenticate. Spend the
  // same bcrypt work as a missing account for these non-password markers.
  const pending = account?.password_hash.startsWith('!');
  const valid = await bcrypt.compare(password, pending ? dummyHash : account?.password_hash || dummyHash);
  if (!account || pending || !valid) return denied();
  // Reconfirm eligibility after hashing, including a concurrent password reset.
  const { rows: [profile] } = await pool.query(
    `UPDATE users u SET login_attempts=0, login_window_started_at=NULL
       FROM profiles p
      WHERE u.id=$1 AND u.session_version=$2 AND lower(btrim(u.email))=$3
        AND u.disabled_at IS NULL AND u.password_hash=$4 AND p.id=u.id
        AND ($5::text IS NULL OR (p.role=$5 AND u.email=$3))
      RETURNING u.id, u.email, p.full_name, p.role,
                (u.verified_email = u.email) IS TRUE AS email_verified,
                EXISTS (SELECT FROM reviewers WHERE user_id=u.id) AS is_reviewer`,
    [account.id, account.session_version, email, account.password_hash, lookup.role ?? null]
  );
  if (!profile) return denied();
  return session(res, profile, account.session_version);
};

exports.me = (req, res) => res.json({ success: true, profile: req.user });

exports.changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!onlyFields(req.body, ['currentPassword', 'newPassword']) || !validPassword(currentPassword)) {
    return fail(res, 400, 'Enter your current password and a new password.');
  }
  const error = passwordError(newPassword, req.user.email);
  if (error) return fail(res, 400, error);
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
    `UPDATE users SET password_hash = $1, session_version = session_version + 1,
                      login_attempts = 0, login_window_started_at = NULL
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
