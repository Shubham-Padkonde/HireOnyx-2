const pool = require('../db/pool');
const { failure, isText, onlyFields } = require('./review.validation');

// Permission is granted out of band and checked on every request. Hold it
// through the decision so revocation, the write and its audit record serialize.
function reviewerOnly(handler) {
  return async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const reviewer = await client.query(
        'SELECT user_id FROM reviewers WHERE user_id = $1 FOR SHARE', [req.user.id]
      );
      const result = reviewer.rowCount
        ? await handler(client, req)
        : { status: 403, error: 'Reviewer access required.' };
      if (result.error) {
        await client.query('ROLLBACK');
        return failure(res, result.status, result.error);
      }
      await client.query('COMMIT');
      res.json({ success: true, ...result });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  };
}

exports.list = reviewerOnly(async client => {
  const { rows } = await client.query(
    `SELECT j.id, j.title, j.company, j.location, j.type, j.description, j.requirements,
            j.skills_required, j.salary_min, j.salary_max, j.created_at, j.is_active, j.review_status,
            j.recruiter_id, r.recruiter_name, r.recruiter_email, r.company_verified, r.membership_id
     FROM jobs j JOIN recruitment_links r USING (recruiter_id, company)
     ORDER BY (j.review_status = 'pending') DESC, j.created_at, j.id`
  );
  return { jobs: rows };
});

exports.membership = reviewerOnly(async (client, req) => {
  const verified = req.body?.company_verified;
  const fields = verified
    ? ['company_verified', 'work_email', 'mailbox_verified', 'authority_verified']
    : ['company_verified'];
  if (!onlyFields(req.body, fields) || typeof verified !== 'boolean') {
    return { status: 400, error: 'Invalid membership decision.' };
  }
  if (verified && (!isText(req.body.work_email, 254) || req.body.mailbox_verified !== true ||
      req.body.authority_verified !== true)) {
    return { status: 400, error: 'Confirm work email control and authority to recruit for this company.' };
  }

  const { rows: [link] } = await client.query(
    'SELECT * FROM recruitment_links WHERE membership_id = $1 FOR UPDATE', [req.params.id]
  );
  if (!link) return { status: 404, error: 'Company link not found.' };
  if (link.recruiter_id === req.user.id) return { status: 403, error: 'You cannot review yourself.' };
  if (verified && link.recruiter_email.trim().toLowerCase() !== req.body.work_email.trim().toLowerCase()) {
    return { status: 409, error: 'Work email changed. Refresh and repeat the checks.' };
  }

  await client.query(
    `UPDATE company_memberships
     SET verified_email = $1, verified_by = $2, verified_at = CASE WHEN $3 THEN now() ELSE NULL END
     WHERE id = $4`,
    [verified ? link.recruiter_email : null, verified ? req.user.id : null, verified, link.membership_id]
  );
  await client.query(
    `INSERT INTO review_events (reviewer_id, membership_id, action, mailbox_verified, authority_verified)
     VALUES ($1, $2, $3, $4, $4)`,
    [req.user.id, link.membership_id, verified ? 'company_verified' : 'company_revoked', verified]
  );
  return { company_verified: verified };
});

exports.listing = reviewerOnly(async (client, req) => {
  if (!onlyFields(req.body, ['review_status']) || !['approved', 'rejected'].includes(req.body.review_status)) {
    return { status: 400, error: 'Choose approved or rejected.' };
  }
  const status = req.body.review_status;
  const { rows: [job] } = await client.query(
    `SELECT j.id, j.recruiter_id, r.company_verified, r.membership_id
     FROM jobs j JOIN recruitment_links r USING (recruiter_id, company)
     WHERE j.id = $1 FOR UPDATE OF j FOR SHARE OF r`,
    [req.params.id]
  );
  if (!job) return { status: 404, error: 'Job not found.' };
  if (job.recruiter_id === req.user.id) return { status: 403, error: 'You cannot review your own listing.' };
  if (status === 'approved' && !job.company_verified) {
    return { status: 409, error: 'Verify this recruiter for this company first.' };
  }
  await client.query(
    'UPDATE jobs SET review_status = $1, reviewed_by = $2, reviewed_at = now() WHERE id = $3',
    [status, req.user.id, job.id]
  );
  await client.query(
    'INSERT INTO review_events (reviewer_id, membership_id, job_id, action) VALUES ($1, $2, $3, $4)',
    [req.user.id, job.membership_id, job.id, 'job_' + status]
  );
  return { review_status: status };
});
