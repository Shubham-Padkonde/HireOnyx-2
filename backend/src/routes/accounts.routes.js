const { listPage, invalidPage } = require('../controllers/listPage');
const router = require('express').Router();
const pool = require('../db/pool');
const { lockReviewer } = require('../middleware/admin.middleware');
const { failure, validateId, onlyFields, isText } = require('../controllers/review.validation');

router.param('id', validateId);
router.get('/account-events', async (req, res) => {
  const page = listPage(req);
  if (!page) return failure(res, invalidPage.status, invalidPage.error);
  const { rows } = await pool.query(
    'SELECT id, actor_id, user_id, action, reason, created_at FROM account_events ORDER BY id DESC LIMIT $1 OFFSET $2', page.params
  );
  const { rows: accessEvents } = await pool.query(
    'SELECT id, actor_id, action, created_at FROM admin_access_events ORDER BY id DESC LIMIT $1 OFFSET $2', page.params
  );
  const events = page.result('events', rows);
  const access = page.result('accessEvents', accessEvents);
  res.json({ success: true, ...events, accessEvents: access.accessEvents,
    accessPagination: access.pagination });
});

router.patch('/accounts/:id', async (req, res) => {
  const { disabled, reason, revision } = req.body ?? {};
  if (!onlyFields(req.body, ['disabled', 'reason', 'revision']) || typeof disabled !== 'boolean' ||
      !Number.isSafeInteger(revision) || revision < 0 || !isText(reason, 500, { multiline: true }) ||
      [...reason.trim()].length < 10) {
    return failure(res, 400, 'Confirm the action and provide a reason of 10 to 500 characters.');
  }
  const actor = req.user.id;
  const id = req.params.id.toLowerCase();
  if (id === actor) return failure(res, 403, 'You cannot change your own access.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (!(await lockReviewer(client, req))) {
      await client.query('ROLLBACK');
      return failure(res, 403, 'Administrator access expired.');
    }
    // Account state and all prior approvals change in one transaction. Re-enabling
    // never restores mailbox verification, listings or old access tokens.
    const target = await client.query(
      `SELECT u.id FROM users u JOIN profiles p ON u.id=p.id
       WHERE u.id=$1 AND p.role='recruiter' FOR UPDATE OF u`, [id]
    );
    if (!target.rowCount) {
      await client.query('ROLLBACK');
      return failure(res, 404, 'Recruiter unavailable.');
    }
    const { rowCount } = await client.query(
      `UPDATE users SET disabled_at=CASE WHEN $2 THEN now() ELSE NULL END, verified_email=NULL,
              account_revision=account_revision+1, session_version=session_version+1
        WHERE id=$1 AND (disabled_at IS NULL)=$2 AND account_revision=$3
          AND NOT EXISTS (SELECT FROM reviewers WHERE user_id=$1)`,
      [id, disabled, revision]
    );
    if (!rowCount) {
      await client.query('ROLLBACK');
      return failure(res, 409, 'Account changed or protected. Refresh the list.');
    }
    if (disabled) {
      // Internal suspension notes stay in the admin log. Use a neutral reason
      // for decisions visible to the recruiter.
      await client.query('SELECT revoke_recruiter_memberships($1,$2,$3)', [
        id, actor, 'Account suspended. Reapply for company verification after reinstatement.',
      ]);
    }
    // A pending company request can survive a suspension. Invalidate the
    // reviewer's previous snapshot on both suspension and reinstatement.
    await client.query(
      "UPDATE company_memberships SET revision=revision+1 WHERE recruiter_id=$1 AND review_status='pending'",
      [id]
    );
    await client.query(
      'INSERT INTO account_events(actor_id,user_id,action,reason) VALUES ($1,$2,$3,$4)',
      [actor, id, disabled ? 'disabled' : 'enabled', reason.trim()]
    );
    await client.query('COMMIT');
    return res.json({ success: true, disabled, account_revision: revision + 1 });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === 'HX004') return failure(res, 403, 'Another administrator must handle this account because you filed a pending report.');
    throw err;
  } finally {
    client.release();
  }
});

module.exports = router;
