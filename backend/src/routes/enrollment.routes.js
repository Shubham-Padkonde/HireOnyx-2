const { Router } = require('express');
const pool = require('../db/pool');
const { failure, onlyFields } = require('../controllers/review.validation');
const { withCodeAccount, enrollmentCodes, initialReviewerCodes } = require('../services/emailCodes');
const { sendEmail } = require('../services/mailer');
const { stagingAdmin, isInvited } = require('../services/stagingAdmin');

const { initialReviewer } = require('../services/initialReviewer');

const closed = { status: 409, error: 'Authenticator setup is unavailable.' };
const invalid = { status: 400, error: 'Use the latest eight-digit setup code in the requesting tab.' };

// Closing the invitation survives password resets, lockouts and removal or
// reinsertion of the grant. Never use an active session alone as the marker.
const enrolled = async (db, id) => (await db.query(
  `SELECT FROM admin_access_events WHERE actor_id=$1 AND action='unlocked'
   UNION ALL SELECT FROM admin_sessions WHERE user_id=$1 AND last_counter >= 0 LIMIT 1`, [id]
)).rowCount !== 0;

// Route selection is fixed at mount time. Never accept an email address,
// reviewer ID or enrollment mode from a request body.
module.exports = function enrollmentRoutes({ initial }) {
  const router = Router();
  const codes = initial ? initialReviewerCodes : enrollmentCodes;
  const product = initial ? 'HireOnyx' : 'HireOnyx staging';

  function eligible(user) {
    const admin = initial ? initialReviewer() : stagingAdmin();
    if (initial && (!admin?.email || !user.email_verified)) return null;
    return isInvited(admin, user) ? admin : null;
  }

  async function pending(req, action) {
    const admin = eligible(req.user);
    if (!admin) return { status: 403, error: closed.error };
    // Serialize with unlock, grant removal, suspension and password resets.
    // Check previous unlocks in a fresh snapshot after acquiring these locks.
    return (await withCodeAccount(
      `SELECT u.id,u.email,u.session_version FROM users u JOIN reviewers r ON r.user_id=u.id
       JOIN profiles p ON p.id=u.id AND p.email=u.email AND p.role='seeker'
       WHERE u.id=$1 AND u.email=$2 AND u.session_version=$3 AND u.disabled_at IS NULL
       AND (NOT $4::boolean OR u.verified_email=u.email)
       FOR UPDATE OF u FOR SHARE OF r, p`,
      [admin.id, admin.email, req.sessionVersion, initial],
      async (db, account) => await enrolled(db, account.id) ? closed : action(db, account, admin)
    )) ?? closed;
  }

  router.get('/', async (req, res) => {
    if (!req.user.is_reviewer) return failure(res, 403, closed.error);
    const needsEnrollment = !!eligible(req.user) && !await enrolled(pool, req.user.id);
    res.json({ success: true, needsEnrollment });
  });

  router.post('/request', async (req, res) => {
    if (req.body !== undefined && !onlyFields(req.body, [])) return failure(res, 400, invalid.error);
    const attempt = await pending(req, codes.reserve);
    if (attempt.status) return failure(res, attempt.status, attempt.error);
    try {
      await sendEmail(req.app, {
        accountId: attempt.account.id, to: attempt.account.email,
        subject: 'Set up your ' + product + ' authenticator',
        text: ['Your setup code is ' + attempt.code + '. It expires in ten minutes.',
          'Enter it only in the ' + product + ' tab that requested it.',
          'Do not share it. If you did not request this, secure your account.'].join('\n'),
        idempotencyKey: (initial ? 'initial-reviewer/' : 'staging-enrollment/') + attempt.challengeId,
      });
    } catch {
      return failure(res, 503, 'Could not send the setup email.');
    }
    if (!await codes.activate(attempt, req.loginId)) return failure(res, 400, invalid.error);
    res.json({ success: true, resend_after: 60, expires_in: 600 });
  });

  router.post('/confirm', async (req, res) => {
    if (!onlyFields(req.body, ['code']) || typeof req.body.code !== 'string' || !/^\d{8}$/.test(req.body.code)) {
      return failure(res, 400, invalid.error);
    }
    const result = await pending(req, async (db, account, admin) => {
      if (!await codes.consume(db, account, req.body.code, req.loginId)) return invalid;
      if (!initial) await db.query('UPDATE users SET verified_email=email WHERE id=$1', [account.id]);
      await db.query('INSERT INTO admin_sessions (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [account.id]);
      // No token until a matching TOTP succeeds. Reissuing the QR never resets
      // the authenticator attempt budget or extends an unlocked session.
      await db.query(
        `UPDATE admin_sessions SET login_id=$2, token_digest=NULL, expires_at=clock_timestamp()+interval '5 minutes'
         WHERE user_id=$1 AND last_counter < 0`, [account.id, req.loginId]
      );
      return { secret: admin.secret.base32, expires_in: 300 };
    });
    if (result.status) return failure(res, result.status, result.error);
    res.set('Cache-Control', 'no-store, private');
    return res.json({ success: true, ...result });
  });

  return router;
};
