const { listPage, invalidPage } = require('./listPage');
const pool = require('../db/pool');
const { lockReviewer } = require('../middleware/admin.middleware');
const { failure, isText, onlyFields } = require('./review.validation');

// Keep the MFA session and reviewer grant valid throughout each decision,
// and commit its audit record in the same transaction.
function reviewerOnly(handler) {
  return async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const allowed = await lockReviewer(client, req);
      const result = allowed
        ? await handler(client, req)
        : { status: 403, error: 'Unlock admin access to continue.' };
      if (result.error) {
        await client.query('ROLLBACK');
        return failure(res, result.status, result.error);
      }
      await client.query('COMMIT');
      res.json({ success: true, ...result });
    } catch (err) {
      await client.query('ROLLBACK');
      if (err.code === 'HX004') return failure(res, 403, 'Another reviewer must handle this report.');
      throw err;
    } finally {
      client.release();
    }
  };
}

// A reviewer must not see a report targeting their own listing, or
// moderate a listing with an outstanding report they themselves filed.
const independent = `j.recruiter_id <> $1 AND NOT EXISTS (
  SELECT FROM job_reports conflict WHERE conflict.job_id=j.id
  AND conflict.seeker_id=$1 AND conflict.status='pending'
)`;

exports.overview = reviewerOnly(async (client, req) => {
  const { rows } = await client.query(
    `SELECT count(*)::int AS recruiter_accounts,
       count(*) FILTER (WHERE u.disabled_at IS NOT NULL)::int AS disabled_accounts,
       (SELECT count(*)::int FROM company_memberships WHERE review_status='pending') AS pending_recruiters,
       (SELECT count(*)::int FROM jobs WHERE review_status='pending') AS pending_jobs,
       (SELECT count(*)::int FROM public_jobs) AS open_jobs,
       (SELECT count(*)::int FROM job_reports f JOIN jobs j ON j.id=f.job_id
          WHERE f.status='pending' AND ${independent}) AS pending_reports
     FROM users u JOIN profiles p USING (id) WHERE p.role='recruiter'`, [req.user.id]
  );
  return rows[0];
});

exports.recruiters = reviewerOnly(async (client, req) => {
  const page = listPage(req);
  if (!page) return invalidPage;
  const { rows } = await client.query(
    `WITH accounts AS MATERIALIZED (
       SELECT u.id, u.email, u.created_at, p.full_name, (u.verified_email=u.email) IS TRUE AS email_verified,
              u.disabled_at, u.account_revision
       FROM users u JOIN profiles p USING (id) WHERE p.role='recruiter'
       ORDER BY u.created_at DESC, u.id LIMIT $2 OFFSET $3
     ), conflicts AS (
       SELECT DISTINCT j.recruiter_id, j.company
       FROM job_reports f JOIN jobs j ON j.id=f.job_id JOIN accounts a ON a.id=j.recruiter_id
       WHERE f.seeker_id=$1 AND f.status='pending'
     ), links AS (
       SELECT r.recruiter_id,
              json_agg(json_build_object(
                'can_review', r.recruiter_id<>$1 AND conflict.recruiter_id IS NULL,
                'membership_id', r.membership_id, 'company', r.company, 'position', r.position,
                'website', r.website, 'evidence', r.evidence, 'review_status', r.review_status,
                'company_verified', r.company_verified, 'reverify_at', r.reverify_at, 'review_reason', r.review_reason,
                'submitted_at', r.submitted_at, 'reviewed_at', r.reviewed_at, 'revision', r.revision
              ) ORDER BY r.submitted_at DESC, r.membership_id) AS memberships
       FROM recruitment_links r JOIN accounts a ON a.id=r.recruiter_id
       LEFT JOIN conflicts conflict ON conflict.recruiter_id=r.recruiter_id AND conflict.company=r.company
       GROUP BY r.recruiter_id
     )
     SELECT a.*, reviewer.user_id IS NOT NULL AS is_reviewer,
            (a.id<>$1 AND blocked.recruiter_id IS NULL) AS can_review,
            coalesce(l.memberships, '[]'::json) AS memberships
     FROM accounts a LEFT JOIN links l ON l.recruiter_id=a.id
     LEFT JOIN reviewers reviewer ON reviewer.user_id=a.id
     LEFT JOIN (SELECT DISTINCT recruiter_id FROM conflicts) blocked ON blocked.recruiter_id=a.id
     ORDER BY a.created_at DESC, a.id`, [req.user.id, ...page.params]
  );
  return page.result('recruiters', rows);
});

exports.list = reviewerOnly(async (client, req) => {
  const page = listPage(req);
  if (!page) return invalidPage;
  const { rows } = await client.query(
    `SELECT j.id, j.title, j.company, j.location, j.type, j.description, j.requirements,
            j.skills_required, j.salary_min, j.salary_max, j.created_at, j.is_active, j.review_status,
            j.review_reason, j.reviewed_at, j.revision, r.disabled_at, r.email_verified,
            (${independent}) AS can_review, j.recruiter_id, r.recruiter_name, r.recruiter_email, r.company_verified, r.membership_id
     FROM jobs j JOIN recruitment_links r USING (recruiter_id, company)
     ORDER BY (j.review_status = 'pending') DESC, j.created_at, j.id LIMIT $2 OFFSET $3`, [req.user.id, ...page.params]
  );
  return page.result('jobs', rows);
});

exports.reports = reviewerOnly(async (client, req) => {
  const page = listPage(req);
  if (!page) return invalidPage;
  const { rows } = await client.query(
    `SELECT f.id, f.category, f.details, f.created_at, f.status, f.reason, f.reviewed_at,
            f.status='pending' AS can_review,
            (f.status='pending' AND j.review_status='approved' AND f.job_snapshot=report_snapshot(j)) AS can_revoke,
            f.job_snapshot || jsonb_build_object('revision',j.revision,
              'review_status',j.review_status,'is_active',j.is_active) AS job
     FROM job_reports f JOIN jobs j ON j.id=f.job_id
     WHERE f.seeker_id<>$1 AND ${independent}
     ORDER BY (f.status='pending') DESC, f.created_at, f.id LIMIT $2 OFFSET $3`, [req.user.id, ...page.params]
  );
  return page.result('reports', rows);
});

exports.history = reviewerOnly(async (client, req) => {
  const page = listPage(req);
  if (!page) return invalidPage;
  const { rows } = await client.query(
    `WITH reviews AS (
     SELECT e.id::text AS id, NULL::uuid AS report_id, e.reviewer_id, actor.full_name AS reviewer_name,
            m.recruiter_id, recruiter.full_name AS recruiter_name, m.company,
            e.membership_id, e.job_id, e.job_title,
            e.action, e.reason, e.created_at, e.mailbox_verified, e.authority_verified
     FROM review_events e
     LEFT JOIN profiles actor ON actor.id=e.reviewer_id
     LEFT JOIN company_memberships m ON m.id=e.membership_id
     LEFT JOIN profiles recruiter ON recruiter.id=m.recruiter_id
     UNION ALL
     SELECT f.id::text, f.id, f.reviewed_by, actor.full_name, j.recruiter_id, recruiter.full_name,
            j.company, m.id, j.id, f.job_snapshot->>'title',
            'report_' || f.status, f.reason, f.reviewed_at, false, false
     FROM job_reports f JOIN jobs j ON j.id=f.job_id
     JOIN company_memberships m USING (recruiter_id,company)
     LEFT JOIN profiles actor ON actor.id=f.reviewed_by
     LEFT JOIN profiles recruiter ON recruiter.id=j.recruiter_id
     WHERE f.status<>'pending' AND f.seeker_id<>$1 AND ${independent}
     ), timeline AS (
       SELECT id, action, created_at, row_to_json(r) AS item FROM reviews r
       UNION ALL
       SELECT id::text, action, created_at,
              json_build_object('id',id::text,'actor_id',actor_id,'user_id',user_id,
                'action',action,'reason',reason,'created_at',created_at)
       FROM account_events WHERE $4
       UNION ALL
       SELECT id::text, action, created_at,
              json_build_object('id',id::text,'actor_id',actor_id,'action',action,'created_at',created_at)
       FROM admin_access_events WHERE $4
     )
     SELECT item FROM timeline ORDER BY created_at DESC, id DESC, action LIMIT $2 OFFSET $3`,
    [req.user.id, ...page.params, req.query.combined === 'true']
  );
  return { ...page.result('events', rows.map(row => row.item)), combined: req.query.combined === 'true' };
});

function validateDecision(body, membership) {
  const approval = body?.review_status === 'approved';
  const fields = ['review_status', 'revision'];
  if (!approval) fields.push('reason');
  if (membership && approval) fields.push('work_email', 'authority_verified');
  if (!onlyFields(body, fields) || !['approved', 'rejected', 'revoked'].includes(body.review_status) ||
      !Number.isSafeInteger(body.revision) || body.revision < 1) {
    return { status: 400, error: 'Provide a decision and the current revision.' };
  }
  if (!approval && !isText(body.reason, 1000, { multiline: true })) {
    return { status: 400, error: 'Give a reason of 1–1,000 characters.' };
  }
  if (membership && approval && (body.authority_verified !== true || !isText(body.work_email, 254))) {
    return { status: 400, error: 'Check the verified work email and confirm authority to recruit.' };
  }
}

function staleDecision(item, body) {
  const expected = body.review_status === 'revoked' ? 'approved' : 'pending';
  if (item.revision !== body.revision || item.review_status !== expected) {
    return { status: 409, error: 'This request changed or is no longer eligible. Refresh before reviewing.' };
  }
}

exports.membership = reviewerOnly(async (client, req) => {
  const invalid = validateDecision(req.body, true);
  if (invalid) return invalid;
  const status = req.body.review_status;
  const approved = status === 'approved';
  const reason = req.body.reason?.trim() || null;
  // Lock the account before the membership, in the same order as suspension.
  const { rows: [account] } = await client.query(
    `SELECT u.id, u.email, u.disabled_at, (u.verified_email=u.email) IS TRUE AS email_verified
     FROM users u JOIN company_memberships m ON m.recruiter_id=u.id
     WHERE m.id=$1 FOR SHARE OF u`, [req.params.id]
  );
  if (!account) return { status: 404, error: 'Company link not found.' };
  if (account.id === req.user.id) return { status: 403, error: 'You cannot review yourself.' };
  const { rows: [link] } = await client.query(
    'SELECT * FROM company_memberships WHERE id=$1 AND recruiter_id=$2 FOR UPDATE',
    [req.params.id, account.id]
  );
  if (!link) return { status: 404, error: 'Company link not found.' };
  const stale = staleDecision(link, req.body);
  if (stale) return stale;
  if (approved && (account.disabled_at || !account.email_verified ||
      account.email.trim().toLowerCase() !== req.body.work_email.trim().toLowerCase())) {
    return { status: 409, error: 'Verify the current work email on an enabled recruiter account first.' };
  }
  if (status === 'revoked') {
    await client.query('SELECT revoke_recruiter_memberships($1, $2, $3, $4)',
      [account.id, req.user.id, reason, link.id]);
  } else {
    await client.query(
      `UPDATE company_memberships SET review_status=$1, review_reason=$2, revision=revision+1,
         reviewed_at=now(), verified_email=$3, verified_by=$4,
         verified_at=CASE WHEN $1='approved' THEN now() END WHERE id=$5`,
      [status, reason, approved ? account.email : null, approved ? req.user.id : null, link.id]
    );
    if (approved) {
      // A pending job can predate a change in hiring authority. Require the
      // reviewer to refresh it before publishing under the new approval.
      await client.query(
        `UPDATE jobs SET revision=revision+1
         WHERE recruiter_id=$1 AND company=$2 AND review_status='pending'`,
        [account.id, link.company]
      );
    }
    await client.query(
      `INSERT INTO review_events (reviewer_id, membership_id, action, reason, mailbox_verified, authority_verified)
       VALUES ($1,$2,$3,$4,$5,$5)`,
      [req.user.id, link.id, approved ? 'company_verified' : 'company_rejected', reason, approved]
    );
  }
  return { review_status: status, company_verified: approved };
});

// All actions that can remove a job use the same lock order and audit path.
async function lockJob(client, id, reviewer) {
  const { rows: [owner] } = await client.query(
    `SELECT u.id, j.company FROM users u JOIN jobs j ON j.recruiter_id=u.id
     WHERE j.id=$1 FOR SHARE OF u`, [id]
  );
  if (!owner) return { status: 404, error: 'Job not found.' };
  if (owner.id === reviewer) return { status: 403, error: 'You cannot review your own listing.' };

  const { rows: [link] } = await client.query(
    'SELECT membership_id, company_verified FROM recruitment_links WHERE recruiter_id=$1 AND company=$2 FOR SHARE',
    [owner.id, owner.company]
  );
  if (!link) {
    return { status: 409, error: 'Verify this recruiter for this company first.' };
  }
  const { rows: [job] } = await client.query(
    'SELECT id, review_status, revision FROM jobs WHERE id=$1 AND recruiter_id=$2 AND company=$3 FOR UPDATE',
    [id, owner.id, owner.company]
  );
  if (!job) return { status: 404, error: 'Job not found.' };
  const conflict = await client.query(
    "SELECT FROM job_reports WHERE job_id=$1 AND seeker_id=$2 AND status='pending'", [job.id, reviewer]
  );
  if (conflict.rowCount) return { status: 403, error: 'Another reviewer must handle this report.' };
  return { job, link };
}

async function recordDecision(client, { job, link }, reviewer, status, reason) {
  await client.query(
    `UPDATE jobs SET review_status=$1, review_reason=$2, reviewed_by=$3,
       reviewed_at=now(), revision=revision+1 WHERE id=$4`,
    [status, reason, reviewer, job.id]
  );
  await client.query(
    'INSERT INTO review_events (reviewer_id, membership_id, job_id, action, reason) VALUES ($1,$2,$3,$4,$5)',
    [reviewer, link.membership_id, job.id, 'job_' + status, reason]
  );
}

exports.listing = reviewerOnly(async (client, req) => {
  const invalid = validateDecision(req.body, false);
  if (invalid) return invalid;
  const status = req.body.review_status;
  const target = await lockJob(client, req.params.id, req.user.id);
  if (target.error) return target;
  const stale = staleDecision(target.job, req.body);
  if (stale) return stale;
  if (status === 'approved' && !target.link.company_verified) {
    return { status: 409, error: 'Verify this recruiter for this company first.' };
  }
  await recordDecision(client, target, req.user.id, status, req.body.reason?.trim() || null);
  return { review_status: status };
});

exports.resolve = reviewerOnly(async (client, req) => {
  if (!onlyFields(req.body, ['status','reason','revision']) ||
      !['revoked','dismissed'].includes(req.body.status) ||
      !isText(req.body.reason, 1000, { multiline: true }) ||
      !Number.isSafeInteger(req.body.revision) || req.body.revision < 1) {
    return { status: 400, error: 'Provide a disposition, current listing revision and reason of 1–1,000 characters.' };
  }
  const { status, revision } = req.body;
  const reason = req.body.reason.trim();
  const { rows: [report] } = await client.query(
    'SELECT job_id, seeker_id FROM job_reports WHERE id=$1', [req.params.id]
  );
  if (!report) return { status: 404, error: 'Report unavailable.' };
  if (report.seeker_id === req.user.id) return { status: 403, error: 'You cannot review your own report.' };
  const target = await lockJob(client, report.job_id, req.user.id);
  if (target.error) return target;
  if (target.job.revision !== revision || (status === 'revoked' && target.job.review_status !== 'approved')) {
    return { status: 409, error: 'This listing changed. Refresh before reviewing.' };
  }
  // A legacy report may describe a different version under the same job ID.
  // A fresh queue view alone is insufficient to revoke its replacement.
  const { rows: [pending] } = await client.query(
    `SELECT f.job_snapshot=report_snapshot(j) AS matches_listing
       FROM job_reports f JOIN jobs j ON j.id=f.job_id
       WHERE f.id=$1 AND f.status='pending' FOR UPDATE OF f`, [req.params.id]
  );
  if (!pending) return { status: 409, error: 'This report is already closed.' };
  if (status === 'revoked') {
    if (!pending.matches_listing) {
      return { status: 409, error: 'This report describes earlier content. Review the current job separately.' };
    }
    // The database closes all pending reports on this listing atomically.
    await recordDecision(client, target, req.user.id, status, reason);
  } else {
    await client.query(
      `UPDATE job_reports SET status='dismissed', reviewed_by=$1, reviewed_at=now(), reason=$2 WHERE id=$3`,
      [req.user.id, reason, req.params.id]
    );
  }
  return { status };
});
