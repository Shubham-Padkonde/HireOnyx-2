const { createHmac, randomInt, randomUUID, timingSafeEqual } = require('node:crypto');
const pool = require('../db/pool');

// Both flows lock the account before its challenge. Commit failed attempts too.
// The caller's SELECT must recheck eligibility and lock the account FOR UPDATE.
async function withCodeAccount(sql, values, action) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [account] } = await client.query(sql, values);
    const result = account && await action(client, account);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Table names and purposes are constants below, never supplied by a request.
// Login binding is required for verification. Recovery starts while signed out.
function codeSet(table, purpose) {
  function digest(account, loginId, challengeId, code) {
    return createHmac('sha256', process.env.JWT_SECRET)
      .update(`hireonyx/${purpose}/v1\0`)
      .update(JSON.stringify([account.id, account.email, account.session_version, loginId, challengeId, code]))
      .digest();
  }

  async function reserve(client, account) {
    const challengeId = randomUUID();
    // Failed deliveries count towards quota. A replacement immediately
    // invalidates the old code, but only successful delivery activates the new one.
    const { rowCount } = await client.query(
      `WITH history AS (
         SELECT ARRAY(
           SELECT sent FROM ${table}, unnest(sent_at) sent
            WHERE user_id = $1 AND sent > statement_timestamp() - interval '1 hour'
            ORDER BY sent DESC
         ) AS recent
       )
       INSERT INTO ${table} (user_id, challenge_id, expires_at, attempts_left, sent_at)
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
    return { account, challengeId, code: String(randomInt(100000000)).padStart(8, '0') };
  }

  async function activate({ account, challengeId, code }, loginId) {
    // A slow provider response cannot reactivate a superseded challenge.
    const { rowCount } = await pool.query(
      `UPDATE ${table} SET code_digest = $3
        WHERE user_id = $1 AND challenge_id = $2 AND expires_at > statement_timestamp()
          AND EXISTS (SELECT FROM users WHERE id=$1 AND session_version=$4 AND email=$5 AND disabled_at IS NULL)`,
      [account.id, challengeId, digest(account, loginId, challengeId, code), account.session_version, account.email]
    );
    return rowCount === 1;
  }

  async function consume(client, account, code, loginId) {
    const { rows: [challenge] } = await client.query(
      `SELECT challenge_id, code_digest FROM ${table}
        WHERE user_id = $1 AND code_digest IS NOT NULL AND attempts_left > 0
          AND expires_at > statement_timestamp() FOR UPDATE`,
      [account.id]
    );
    if (!challenge) return null;
    const valid = timingSafeEqual(challenge.code_digest, digest(account, loginId, challenge.challenge_id, code));
    await client.query(
      `UPDATE ${table}
          SET code_digest = CASE WHEN $2 OR attempts_left = 1 THEN NULL ELSE code_digest END,
              attempts_left = CASE WHEN $2 THEN 0 ELSE attempts_left - 1 END
        WHERE user_id = $1`,
      [account.id, valid]
    );
    return valid ? challenge.challenge_id : null;
  }

  return { reserve, activate, consume };
}

module.exports = {
  withCodeAccount,
  initialReviewerCodes: codeSet('email_challenges', 'initial-reviewer-enrollment'),
  enrollmentCodes: codeSet('email_challenges', 'staging-admin-enrollment'),
  verificationCodes: codeSet('email_challenges', 'email-verification'),
  recoveryCodes: codeSet('password_challenges', 'password-recovery'),
};
