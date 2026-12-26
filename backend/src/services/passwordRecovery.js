const passwords = require('./passwordHashes');
const pool = require('../db/pool');
const { withCodeAccount, recoveryCodes } = require('./emailCodes');
const { sendEmail } = require('./mailer');
const { accountLookup } = require('./stagingAccess');

function withRecoveryAccount(lookup, action) {
  return withCodeAccount(`SELECT id, email, session_version FROM users
    WHERE ${lookup.condition} AND disabled_at IS NULL FOR UPDATE`, lookup.values, action);
}
const invalid = 'Invalid or expired reset code. Use the latest code or request another.';

async function requestReset(app, email) {
  const reservation = await withRecoveryAccount(accountLookup(email), recoveryCodes.reserve);
  if (!reservation || reservation.status) return;
  await sendEmail(app, {
    idempotencyKey: 'reset/' + reservation.challengeId,
    to: reservation.account.email, accountId: reservation.account.id,
    subject: 'Reset your HireOnyx password',
    text: [
      'Your password reset code is ' + reservation.code + '.',
      'Enter this code on HireOnyx within 10 minutes. Never share it with anyone.',
      'If you did not request a password reset, ignore this message. Your password has not changed.',
    ].join('\n'),
  });
  await recoveryCodes.activate(reservation, null);
}

async function resetPassword(app, email, code, newPassword) {
  // Consume once under the account lock, including when requests race. Do
  // expensive password hashing only after a valid code and outside the lock.
  const lookup = accountLookup(email);
  const claim = await withRecoveryAccount(lookup, async (client, account) => {
    const challengeId = await recoveryCodes.consume(client, account, code, null);
    if (!challengeId) return null;
    const { rows: [user] } = await client.query('SELECT password_hash FROM users WHERE id=$1', [account.id]);
    return { ...account, challengeId, passwordHash: user.password_hash };
  });
  if (!claim) return invalid;

  if ((await passwords.checkPassword(newPassword, claim.passwordHash)).valid) {
    return 'Request another reset code and choose a password different from your previous one.';
  }

  // Recheck the account, version and challenge after hashing. Never overwrite
  // a concurrent password change, revive a disabled login or mark email verified.
  const hash = await passwords.hashPassword(newPassword, claim.passwordHash);
  const { rowCount } = await pool.query(
    `UPDATE users SET password_hash=$1, session_version=session_version+1,
                      login_attempts=0, login_window_started_at=NULL
      WHERE id=$2 AND email=$3 AND session_version=$4 AND disabled_at IS NULL AND password_hash=$7
        AND ($6::text IS NULL OR EXISTS (SELECT FROM profiles p WHERE p.id=$2 AND p.role=$6))
        AND EXISTS (SELECT FROM password_challenges WHERE user_id=$2 AND challenge_id=$5
                    AND expires_at > statement_timestamp())`,
    [hash, claim.id, claim.email, claim.session_version, claim.challengeId, lookup.role ?? null, claim.passwordHash]
  );
  if (!rowCount) return invalid;

  // Delivery trouble cannot roll back a completed reset or expose provider data.
  try {
    await sendEmail(app, {
      idempotencyKey: 'password-changed/' + claim.challengeId,
      to: claim.email, accountId: claim.id,
      subject: 'Your HireOnyx password changed',
      text: [
        'Your HireOnyx password was reset. All previous sign-ins have ended.',
        'If this was not you, secure your email account and contact the site administrator immediately.',
      ].join('\n'),
    });
  } catch {
    console.error('Password reset confirmation could not be delivered.');
  }
  return null;
}

module.exports = { requestReset, resetPassword };
