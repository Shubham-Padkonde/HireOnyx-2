const { randomBytes } = require('node:crypto');
const router = require('express').Router();
const pool = require('../db/pool');
const { authenticator, digest, requireAdmin } = require('../middleware/admin.middleware');
const { onlyFields, failure } = require('../controllers/review.validation');

const { stagingAdmin, isInvited } = require('../services/stagingAdmin');
const { initialReviewer } = require('../services/initialReviewer');
const enrollmentRoutes = require('./enrollment.routes');
router.use('/enrollment', enrollmentRoutes({ initial: false }));
router.use('/setup', enrollmentRoutes({ initial: true }));

const record = (db, id, event) =>
  db.query('INSERT INTO admin_access_events(actor_id,action) VALUES ($1,$2)', [id, event]);

router.post('/unlock', async (req, res) => {
  const id = req.user.id;
  if (!req.user.is_reviewer) return failure(res, 403, 'Administrator access required.');
  const invitation = stagingAdmin();
  if (invitation && (!isInvited(invitation, req.user) || !req.user.email_verified)) {
    return failure(res, 403, 'Complete administrator enrollment first.');
  }
  const initial = initialReviewer();
  const designated = initial?.id === id;
  if (designated && (!req.user.email_verified || req.user.role !== 'seeker' ||
      (initial.email && initial.email !== req.user.email))) {
    return failure(res, 403, 'Administrator access required.');
  }
  const totp = authenticator(id);
  if (!totp) return failure(res, 503, 'Admin authentication is not configured for this account.');
  if (!onlyFields(req.body, ['code']) || typeof req.body.code !== 'string' || !/^\d{6}$/.test(req.body.code)) {
    return failure(res, 400, 'Enter a six-digit authenticator code.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const grant = await client.query(
      `SELECT r.user_id FROM reviewers r JOIN users u ON u.id=r.user_id
         WHERE r.user_id=$1 AND u.disabled_at IS NULL AND u.session_version=$2 FOR SHARE`,
      [id, req.sessionVersion]
    );
    if (!grant.rowCount) {
      await client.query('ROLLBACK');
      return failure(res, 403, 'Administrator access required.');
    }
    await client.query('INSERT INTO admin_sessions (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [id]);
    const { rows: [state] } = await client.query(
      `SELECT last_counter, attempts, login_id, expires_at > clock_timestamp() AS setup_valid,
              window_start <= clock_timestamp() - interval '10 minutes' AS reset
         FROM admin_sessions WHERE user_id=$1 FOR UPDATE`, [id]
    );
    if ((invitation || designated) && Number(state.last_counter) < 0 &&
        ((designated && !initial.email) || state.login_id !== req.loginId || !state.setup_valid)) {
      await client.query('ROLLBACK');
      return failure(res, 403, 'Start authenticator setup again in this tab.');
    }
    if (!state.reset && state.attempts >= 5) {
      await client.query('COMMIT');
      return failure(res, 429, 'Too many attempts. Wait ten minutes before trying again.');
    }

    // Serialize the attempt counter and successful time step across all replicas.
    const timestamp = Date.now();
    const delta = totp.validate({ token: req.body.code, timestamp, window: 1 });
    const counter = totp.counter({ timestamp }) + delta;
    if (delta === null || counter <= Number(state.last_counter)) {
      const attempts = state.reset ? 1 : state.attempts + 1;
      await client.query(
        `UPDATE admin_sessions SET attempts=$2, window_start=CASE WHEN $2=1 THEN now() ELSE window_start END
           WHERE user_id=$1`, [id, attempts]
      );
      await record(client, id, attempts === 5 ? 'rate_limited' : 'login_failed');
      await client.query('COMMIT');
      return failure(res, 403, 'Code invalid or already used. Try a new code.');
    }

    const adminToken = randomBytes(32).toString('hex');
    const expiresIn = Math.min(600, req.expiresAt - Math.floor(Date.now() / 1000));
    if (expiresIn <= 0) {
      await client.query('ROLLBACK');
      return failure(res, 401, 'Please sign in again.');
    }
    await client.query(
      `UPDATE admin_sessions SET last_counter=$2, attempts=0, window_start=now(),
              token_digest=$3, login_id=$4,
              expires_at=least(to_timestamp($5),clock_timestamp()+interval '10 minutes')
        WHERE user_id=$1`, [id, counter, digest(adminToken), req.loginId, req.expiresAt]
    );
    await record(client, id, 'unlocked');
    await client.query('COMMIT');
    return res.json({ success: true, adminToken, expiresIn });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

router.post('/lock', requireAdmin, async (req, res) => {
  await pool.query(
    `WITH locked AS (
       UPDATE admin_sessions SET token_digest=NULL, expires_at=NULL, login_id=NULL
        WHERE user_id=$1 AND token_digest=$2 AND login_id=$3 RETURNING user_id
     )
     INSERT INTO admin_access_events(actor_id,action) SELECT user_id, 'locked' FROM locked`,
    [req.user.id, req.adminDigest, req.loginId]
  );
  res.json({ success: true });
});

module.exports = router;
