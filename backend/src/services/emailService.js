const { withCodeAccount, verificationCodes } = require('./emailCodes');
const { isMailbox, smtpOptions, mailConfigured, sendEmail } = require('./mailer');

const unavailable = { status: 503, error: 'Email delivery unavailable. Please try again later.' };
const invalid = { status: 400, error: 'Invalid or expired code. Use the latest code or request another.' };
const changed = { status: 409, error: 'This account has changed or is already verified. Refresh your profile.' };

async function withAccount(req, action) {
  const result = await withCodeAccount(
    `SELECT u.id, u.email, u.session_version
       FROM users u JOIN profiles p ON p.id = u.id
      WHERE u.id = $1 AND u.session_version = $2 AND u.email = $3
        AND u.disabled_at IS NULL AND p.role IN ('recruiter', 'seeker')
        AND u.verified_email IS DISTINCT FROM u.email
      FOR UPDATE OF u FOR SHARE OF p`,
    [req.user.id, req.sessionVersion, req.user.email], action
  );
  return result ?? changed;
}

async function requestCode(req) {
  if (!mailConfigured(req.app) || !isMailbox(req.user.email)) return unavailable;
  const reservation = await withAccount(req, verificationCodes.reserve);
  if (reservation.status) return reservation;

  // Release all database locks and the pooled connection before sending mail.
  const { account, challengeId, code } = reservation;
  try {
    const role = req.user.role === 'recruiter' ? 'recruiter' : 'candidate';
    await sendEmail(req.app, {
      idempotencyKey: 'verify/' + challengeId,
      to: account.email, accountId: account.id,
      subject: 'Verify your HireOnyx ' + role + ' email',
      text: [
        'Your HireOnyx ' + role + ' verification code is ' + code + '.',
        'Enter it in the tab that requested it within 10 minutes. Never share it.',
        'If you did not request this code, ignore this message.',
      ].join('\n'),
    });
  } catch {
    // Provider errors can contain recipient addresses or message content.
    return unavailable;
  }
  if (!await verificationCodes.activate(reservation, req.loginId)) return invalid;
  return { expires_in: 600, resend_after: 60 };
}

function confirmCode(req, code) {
  return withAccount(req, async (client, account) => {
    if (!await verificationCodes.consume(client, account, code, req.loginId)) return invalid;
    await client.query('UPDATE users SET verified_email = email WHERE id = $1', [account.id]);
    return { email_verified: true };
  });
}

module.exports = { requestCode, confirmCode, smtpOptions, isMailbox };
