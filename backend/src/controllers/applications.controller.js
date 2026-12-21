const pool = require('../db/pool');
const { onlyFields, isUuid, isText, failure } = require('./review.validation');

const applicationFields = 'id, job_id, status, applied_at';
const candidateFields = `a.id, a.job_id, a.status, a.applied_at, j.title AS job_title,
                         json_build_object('full_name', p.full_name, 'email', u.email) AS profiles`;
const candidateTables = `FROM applications a
                         JOIN approved_jobs j ON j.id = a.job_id
                         JOIN profiles p ON p.id = a.seeker_id
                         JOIN users u ON u.id = p.id`;

exports.create = async (req, res) => {
  if (!onlyFields(req.body, ['job_id', 'cover_letter', 'resume_text']) || !isUuid(req.body.job_id)) {
    return failure(res, 400, 'Invalid application or job ID.');
  }
  const { job_id, cover_letter, resume_text } = req.body;
  if (!isText(resume_text, 30000, { multiline: true })) {
    return failure(res, 400, 'Enter résumé text of up to 30,000 characters.');
  }
  if (cover_letter != null && !isText(cover_letter, 5000, { multiline: true, optional: true })) {
    return failure(res, 400, 'Enter a cover letter of up to 5,000 characters.');
  }

  try {
    // check_open_application enforces public visibility under row locks,
    // including if a reviewer revokes approval while the form is open.
    const { rows } = await pool.query(
      `INSERT INTO applications (job_id, seeker_id, cover_letter, resume_text)
       VALUES ($1, $2, $3, $4) RETURNING ${applicationFields}`,
      [job_id, req.user.id, cover_letter?.trim() || null, resume_text.trim()]
    );
    res.json({ success: true, application: rows[0] });
  } catch (err) {
    if (err.code === 'HX006') return failure(res, 403, 'Verify your email before applying.');
    if (err.code === 'HX001') return failure(res, 409, 'This job is no longer accepting applications.');
    if (err.code === 'HX002') return failure(res, 400, 'Invalid application text.');
    if (err.code === '23505') return failure(res, 409, "You've already applied to this job.");
    throw err;
  }
};

exports.mine = async (req, res) => {
  const { rows } = await pool.query(
    `SELECT a.id, a.job_id, a.status, a.applied_at,
       json_build_object('title', j.title, 'company', j.company, 'type', j.type,
                         'location', j.location, 'available', visible.id IS NOT NULL) AS jobs
     FROM applications a
     JOIN jobs j ON j.id = a.job_id
     LEFT JOIN public_jobs visible ON visible.id = j.id
     WHERE a.seeker_id = $1
     ORDER BY a.applied_at DESC`,
    [req.user.id]
  );
  res.json({ success: true, applications: rows });
};

exports.checkOne = async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${applicationFields} FROM applications WHERE job_id = $1 AND seeker_id = $2`,
    [req.params.jobId, req.user.id]
  );
  res.json({ success: true, application: rows[0] || null });
};

exports.recruiterAll = async (req, res) => {
  const sql = req.query.summary === 'true'
    ? 'SELECT a.job_id, a.status, a.applied_at FROM applications a JOIN approved_jobs j ON j.id = a.job_id'
    : `SELECT ${candidateFields} ${candidateTables}`;
  const { rows } = await pool.query(
    `${sql} WHERE j.recruiter_id = $1 ORDER BY a.applied_at DESC`, [req.user.id]
  );
  res.json({ success: true, applications: rows });
};

exports.getOne = async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${candidateFields}, a.resume_text, a.cover_letter ${candidateTables}
     WHERE a.id = $1 AND j.recruiter_id = $2`, [req.params.id, req.user.id]
  );
  if (!rows.length) return failure(res, 404, 'Application unavailable.');
  res.json({ success: true, application: rows[0] });
};

exports.updateStatus = async (req, res) => {
  if (!onlyFields(req.body, ['status']) ||
      !['applied', 'reviewing', 'selected', 'rejected'].includes(req.body.status)) {
    return failure(res, 400, 'Invalid status.');
  }
  const { rows } = await pool.query(
    `UPDATE applications a SET status = $1
     WHERE a.id = $2 AND EXISTS (
       SELECT FROM approved_jobs j WHERE j.id = a.job_id AND j.recruiter_id = $3 FOR SHARE
     ) RETURNING ${applicationFields}`,
    [req.body.status, req.params.id, req.user.id]
  );
  if (!rows.length) return failure(res, 404, 'Application unavailable.');
  res.json({ success: true, application: rows[0] });
};
