const { createHmac, randomInt, randomUUID, timingSafeEqual } = require('node:crypto');
const pool = require('../db/pool');
const { isMailbox, mailConfigured, sendEmail } = require('./mailer');

const unavailable = { status: 503, error: 'Email delivery unavailable. Please try again later.' };
const exhausted = { status: 429, error: 'The daily limit for new signup emails has been reached. The limit resets at 05:30 IST (00:00 UTC).' };
const cooldown = { status: 429, error: 'Wait one minute between codes. Up to five requests are allowed per hour.' };

function signupSettings(env) {
  const budget = env.SIGNUP_EMAIL_DAILY_LIMIT ?? '50';
  if (!/^[1-9]\d{0,4}$/.test(budget)) throw new Error('Set a positive signup email limit up to 99999.');
  const reviewer = env.REGISTRATION_REVIEWER_EMAIL;
  if (reviewer !== undefined && (!isMailbox(reviewer) || reviewer !== reviewer.toLowerCase() ||
      Object.keys(env).some(key => key.startsWith('STAGING_')))) {
    throw new Error('Check the initial reviewer email. This setting is only for a separate deployment.');
  }
  return { reviewer, budget: Number(budget) };
}

// Keep the email out of the pending table. A challenge is tied to its purpose,
// normalized mailbox, selected role and a random ID returned only to that client.
function digest(purpose, ...parts) {
  return createHmac('sha256', process.env.JWT_SECRET)
    .update('hireonyx/signup/' + purpose + '/v1\0').update(JSON.stringify(parts)).digest();
}

// ON CONFLICT serializes even two first requests for the same address. Reserve
// both quotas before contacting the provider and release the connection first.
async function reserve(mailbox, id, budget) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const address = await client.query(
      `INSERT INTO signup_challenges AS s (mailbox_digest, challenge_id, expires_at, attempts_left, sent_at)
       VALUES ($1, $2, statement_timestamp() + interval '10 minutes', 5, ARRAY[statement_timestamp()])
       ON CONFLICT (mailbox_digest) DO UPDATE SET
         challenge_id=excluded.challenge_id, code_digest=NULL, expires_at=excluded.expires_at,
         attempts_left=5, sent_at=array_prepend(statement_timestamp(), ARRAY(
           SELECT sent FROM unnest(s.sent_at) sent WHERE sent > statement_timestamp() - interval '1 hour'
           ORDER BY sent DESC
         ))
       WHERE s.sent_at[1] <= statement_timestamp() - interval '1 minute'
         AND (cardinality(s.sent_at) < 5 OR s.sent_at[5] <= statement_timestamp() - interval '1 hour')`,
      [mailbox, id]
    );
    if (!address.rowCount) {
      await client.query('ROLLBACK');
      return cooldown;
    }
    const daily = await client.query(
      `INSERT INTO signup_email_usage (day, sends) VALUES ((statement_timestamp() AT TIME ZONE 'UTC')::date, 1)
       ON CONFLICT (day) DO UPDATE SET sends=signup_email_usage.sends+1 WHERE signup_email_usage.sends < $1`,
      [budget]
    );
    if (!daily.rowCount) {
      await client.query('ROLLBACK');
      return exhausted;
    }
    await client.query('COMMIT');
    return null;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function requestSignupCode(app, email, role) {
  if (!mailConfigured(app)) return unavailable;
  const mailbox = digest('mailbox', email);
  const challengeId = randomUUID();
  const limited = await reserve(mailbox, challengeId, signupSettings(process.env).budget);
  if (limited) return limited;

  // Follow the same path for existing and new addresses. An email code is
  // never accepted as a login, a password reset or a change of account type.
  const code = String(randomInt(100000000)).padStart(8, '0');
  const label = role === 'recruiter' ? 'recruiter' : 'candidate';
  try {
    await sendEmail(app, {
      to: email, subject: 'Verify your HireOnyx ' + label + ' email', idempotencyKey: 'signup/' + challengeId,
      text: [
        'Your HireOnyx ' + label + ' signup code is ' + code + '.',
        'Enter it in the tab that requested it within 10 minutes. Never share it.',
        'If you already have an account, sign in instead. This code cannot change an existing account.',
        'If you did not request this, ignore this email.',
      ].join('\n'),
    });
  } catch {
    return unavailable;
  }
  const result = await pool.query(
    `UPDATE signup_challenges SET code_digest=$3
      WHERE mailbox_digest=$1 AND challenge_id=$2 AND expires_at > statement_timestamp()`,
    [mailbox, challengeId, digest('proof', email, role, challengeId, code)]
  );
  if (!result.rowCount) return unavailable;
  return { challengeId, expires_in: 600, resend_after: 60 };
}

// Check before spending CPU on Argon2id. The final write below rechecks the
// live row since a resend, another submission or expiry can race with hashing.
async function checkCode(email, role, challengeId, code) {
  const mailbox = digest('mailbox', email);
  const { rows: [row] } = await pool.query(
    `SELECT code_digest FROM signup_challenges
      WHERE mailbox_digest=$1 AND challenge_id=$2 AND attempts_left>0
        AND code_digest IS NOT NULL AND expires_at > statement_timestamp()`, [mailbox, challengeId]);
  if (!row) return null;
  const proof = digest('proof', email, role, challengeId, code);
  const matched = timingSafeEqual(row.code_digest, proof);
  // Claim the valid proof once, before Argon2id. Concurrent submissions recheck
  // attempts_left after locking. Exhausted guesses cannot leave a usable proof.
  const claim = await pool.query(
    `UPDATE signup_challenges SET
       attempts_left=CASE WHEN $3 THEN 0 ELSE attempts_left-1 END,
       code_digest=CASE WHEN NOT $3 AND attempts_left=1 THEN NULL ELSE code_digest END
      WHERE mailbox_digest=$1 AND challenge_id=$2 AND attempts_left>0
        AND expires_at > clock_timestamp() AND code_digest=$4`,
    [mailbox, challengeId, matched, row.code_digest]);
  return matched && claim.rowCount === 1 ? { mailbox, challengeId, proof } : null;
}

// One statement consumes the challenge and creates both records, or neither.
// Only the person who proved mailbox ownership can learn of an existing user.
async function createVerifiedAccount({ mailbox, challengeId, proof }, email, hash, fullName, role) {
  const { rows: [result] } = await pool.query(
    `WITH verified AS (
       UPDATE signup_challenges SET code_digest=NULL, attempts_left=0
       WHERE mailbox_digest=$1 AND challenge_id=$2 AND code_digest=$3
         AND attempts_left=0 AND expires_at > clock_timestamp() RETURNING 1
     ), account AS (
       INSERT INTO users (email, password_hash, verified_email)
       SELECT $4, $5, $4 FROM verified ON CONFLICT DO NOTHING RETURNING id, email
     ), profile AS (
       INSERT INTO profiles (id, full_name, email, role)
       SELECT id, $6, email, $7 FROM account
       RETURNING id, full_name, email, role, false AS is_reviewer, true AS email_verified
     )
     SELECT (SELECT row_to_json(p) FROM profile p) AS profile FROM verified`,
    [mailbox, challengeId, proof, email, hash, fullName, role]
  );
  return result;
}

async function expireSignupCodes(db) {
  await db.query(`DELETE FROM signup_challenges WHERE sent_at[1] <= statement_timestamp() - interval '1 hour'`);
}

module.exports = { signupSettings, requestSignupCode, checkCode, createVerifiedAccount, expireSignupCodes };
