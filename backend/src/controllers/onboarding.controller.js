const { listPage, invalidPage } = require('./listPage');
const pool = require('../db/pool');
const { onlyFields, isText, failure } = require('./review.validation');

exports.list = async (req, res) => {
  const page = listPage(req);
  if (!page) return failure(res, invalidPage.status, invalidPage.error);
  const { rows } = await pool.query(
    `SELECT membership_id, company, position, website, evidence, review_status,
            company_verified, review_reason, submitted_at, reviewed_at, revision, reverify_at
       FROM recruitment_links WHERE recruiter_id=$1 ORDER BY submitted_at DESC, membership_id LIMIT $2 OFFSET $3`,
    [req.user.id, ...page.params]
  );
  res.json({ success: true, email_verified: req.user.email_verified, ...page.result('memberships', rows) });
};

// Displayed as evidence for human review. The API never fetches this address.
function validWebsite(value) {
  if (!isText(value, 500) || !/^https:\/\//i.test(value) || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

exports.submit = async (req, res) => {
  if (!onlyFields(req.body, ['company', 'position', 'website', 'evidence'])) {
    return failure(res, 400, 'Invalid company request.');
  }
  const { company, position, website, evidence } = req.body;
  if (!isText(company, 160) || !isText(position, 120) || !validWebsite(website) ||
      !isText(evidence, 2000, { multiline: true })) {
    return failure(res, 400, 'Provide a company, your position, an HTTPS website and evidence of hiring authority.');
  }

  // Serialize with account suspension and verification changes. A repeat
  // submission cannot overwrite an approval or change a pending request.
  const { rows: [result] } = await pool.query(
    `WITH account AS (
       SELECT id,email FROM users WHERE id=$1 AND verified_email=email AND disabled_at IS NULL FOR SHARE
     ), submitted AS (
       INSERT INTO company_memberships AS m (recruiter_id, company, position, website, evidence)
       SELECT id,$2,$3,$4,$5 FROM account
       ON CONFLICT (recruiter_id, company) DO UPDATE SET
         position=EXCLUDED.position, website=EXCLUDED.website, evidence=EXCLUDED.evidence,
         review_status='pending', review_reason=NULL, submitted_at=now(), reviewed_at=NULL,
         verified_by=NULL, verified_email=NULL, verified_at=NULL, revision=m.revision+1
       WHERE m.review_status IN ('rejected','revoked')
          OR (m.review_status='approved' AND (
               m.verified_email IS DISTINCT FROM (SELECT email FROM account) OR
               m.verified_at IS NULL OR m.verified_at + interval '180 days' <= clock_timestamp()))
       RETURNING id, recruiter_id, company
     ), reset AS (
       UPDATE jobs j SET review_status='pending', review_reason=NULL, reviewed_at=NULL,
         reviewed_by=NULL, revision=j.revision+1 FROM submitted s
       WHERE j.recruiter_id=s.recruiter_id AND j.company=s.company AND j.review_status='approved'
     )
     SELECT EXISTS(SELECT FROM account) AS eligible, (SELECT id FROM submitted) AS membership_id`,
    [req.user.id, company.trim(), position.trim(), website.trim(), evidence.trim()]
  );
  if (!result.eligible) return failure(res, 403, 'Verify your work email before requesting company access.');
  if (!result.membership_id) return failure(res, 409, 'A request for this company is already pending or approved.');
  res.json({ success: true, membership_id: result.membership_id, review_status: 'pending' });
};
