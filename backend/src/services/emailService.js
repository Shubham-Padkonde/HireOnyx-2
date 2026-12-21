const { createHmac, randomInt, randomUUID, timingSafeEqual } = require('node:crypto');
const { isIP } = require('node:net');
const nodemailer = require('nodemailer');
const pool = require('../db/pool');

const unavailable = { status: 503, error: 'Email delivery unavailable. Please try again later.' };
const invalid = { status: 400, error: 'Invalid or expired code. Use the latest code or request another.' };
const changed = { status: 409, error: 'This account has changed or is already verified. Refresh your profile.' };

function hostname(value) {
  if (typeof value !== 'string' || value.length > 253 || !value.includes('.') || isIP(value)) return false;
  return value.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

// One plain address, never an address list, header or display name.
function isMailbox(value) {
  if (typeof value !== 'string' || value.length > 254) return false;
  const [local, domain, extra] = value.split('@');
  return extra === undefined && hostname(domain) && local.length <= 64 &&
    /^[\w!#$%&'*+/=?^`{|}~-]+(?:\.[\w!#$%&'*+/=?^`{|}~-]+)*$/.test(local);
}

function smtpOptions(env) {
  const { SMTP_HOST: host, SMTP_PORT: port, SMTP_USER: user, SMTP_PASS: pass, SMTP_FROM: from } = env;
  if (!hostname(host) || !isMailbox(from) || !user?.trim() || !pass || !['465', '587'].includes(port)) return null;
  return {
    host, port: Number(port), secure: port === '465', requireTLS: port === '587',
    auth: { user, pass },
    tls: { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000, dnsTimeout: 5000,
    disableFileAccess: true, disableUrlAccess: true,
  };
}

function mailerFor(app) {
  if (process.env.NODE_ENV === 'test') return app.locals.verificationMailer;
  const options = smtpOptions(process.env);
  return options && nodemailer.createTransport(options);
}

function digest(account, loginId, challengeId, code) {
  return createHmac('sha256', process.env.JWT_SECRET)
    .update('hireonyx/email-verification/v1\0')
    .update(JSON.stringify([account.id, account.email, account.session_version, loginId, challengeId, code]))
    .digest();
}

// All sends and confirmations for one account lock the same row before reading
// the challenge. Recheck live permissions, including sign-out and suspension.
async function withAccount(req, action) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [account] } = await client.query(
      `SELECT u.id, u.email, u.session_version
         FROM users u JOIN profiles p ON p.id = u.id
        WHERE u.id = $1 AND u.session_version = $2 AND u.email = $3
          AND u.disabled_at IS NULL AND p.role = 'recruiter'
          AND u.verified_email IS DISTINCT FROM u.email
        FOR UPDATE OF u FOR SHARE OF p`,
      [req.user.id, req.sessionVersion, req.user.email]
    );
    const result = account ? await action(client, account) : changed;
    // Failed attempts must commit as well as successful verifications.
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function reserveSend(client, account) {
  const challengeId = randomUUID();
  // A replacement invalidates the previous code immediately. A failed SMTP
  // delivery still consumes quota and never leaves an active code behind.
  const { rowCount } = await client.query(
    `WITH history AS (
       SELECT ARRAY(
         SELECT sent FROM email_challenges, unnest(sent_at) sent
          WHERE user_id = $1 AND sent > statement_timestamp() - interval '1 hour'
          ORDER BY sent DESC
       ) AS recent
     )
     INSERT INTO email_challenges (user_id, challenge_id, expires_at, attempts_left, sent_at)
     SELECT $1, $2, statement_timestamp() + interval '10 minutes', 5,
            array_prepend(statement_timestamp(), recent)
       FROM history
      WHERE cardinality(recent) < 5
        AND (recent[1] IS NULL OR recent[1] <= statement_timestamp() - interval '1 minute')
     ON CONFLICT (user_id) DO UPDATE SET
       challenge_id = excluded.challenge_id, code_digest = NULL, expires_at = excluded.expires_at,
       attempts_left = excluded.attempts_left, sent_at = excluded.sent_at`,
    [account.id, challengeId]
  );
  if (!rowCount) return { status: 429, error: 'Wait one minute between codes. Up to five requests are allowed per hour.' };
  return { account, challengeId };
}

async function requestCode(req) {
  const mailer = mailerFor(req.app);
  if (!mailer || !isMailbox(req.user.email)) return unavailable;
  const reservation = await withAccount(req, reserveSend);
  if (reservation.status) return reservation;

  // Release all database locks and the pooled connection before contacting SMTP.
  const { account, challengeId } = reservation;
  const code = String(randomInt(100000000)).padStart(8, '0');
  try {
    const receipt = await mailer.sendMail({
      from: process.env.NODE_ENV === 'test' ? 'no-reply@example.test' : process.env.SMTP_FROM,
      to: account.email,
      subject: 'Verify your HireOnyx recruiter email',
      text: [
        'Your HireOnyx recruiter verification code is ' + code + '.',
        'Enter it in the tab that requested it within 10 minutes. Never share it.',
        'If you did not request this code, ignore this message.',
      ].join('\n'),
    });
    if (receipt?.rejected?.length || receipt?.accepted?.length !== 1 ||
        receipt.accepted[0] !== account.email) return unavailable;
  } catch {
    // SMTP errors can contain recipient addresses or message content.
    return unavailable;
  }
  // Do not activate a superseded code if delivery completed out of order.
  const { rowCount } = await pool.query(
    `UPDATE email_challenges SET code_digest = $3
      WHERE user_id = $1 AND challenge_id = $2 AND expires_at > statement_timestamp()`,
    [account.id, challengeId, digest(account, req.loginId, challengeId, code)]
  );
  if (!rowCount) return invalid;
  return { expires_in: 600, resend_after: 60 };
}

function confirmCode(req, code) {
  return withAccount(req, async (client, account) => {
    const { rows: [challenge] } = await client.query(
      `SELECT challenge_id, code_digest FROM email_challenges
        WHERE user_id = $1 AND code_digest IS NOT NULL AND attempts_left > 0
          AND expires_at > statement_timestamp() FOR UPDATE`,
      [account.id]
    );
    if (!challenge) return invalid;
    const valid = timingSafeEqual(challenge.code_digest, digest(account, req.loginId, challenge.challenge_id, code));
    await client.query(
      `UPDATE email_challenges
          SET code_digest = CASE WHEN $2 OR attempts_left = 1 THEN NULL ELSE code_digest END,
              attempts_left = CASE WHEN $2 THEN 0 ELSE attempts_left - 1 END
        WHERE user_id = $1`,
      [account.id, valid]
    );
    if (!valid) return invalid;
    await client.query('UPDATE users SET verified_email = email WHERE id = $1', [account.id]);
    return { email_verified: true };
  });
}

module.exports = { requestCode, confirmCode, smtpOptions, isMailbox };
