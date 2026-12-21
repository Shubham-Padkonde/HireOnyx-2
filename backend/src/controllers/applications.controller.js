const { randomUUID } = require('node:crypto');
const { flattenResume } = require('../services/flattenResume');
const { encryptResume, decryptResume } = require('../services/resumeStorage');
const pool = require('../db/pool');
const { onlyFields, isUuid, isText, failure } = require('./review.validation');

const applicationFields = 'id, job_id, status, applied_at';
const candidateFields = `a.id, a.job_id, a.status, a.applied_at, j.title AS job_title,
                         json_build_object('full_name', p.full_name, 'email', u.email) AS profiles`;
const candidateTables = `FROM applications a
                         JOIN approved_jobs j ON j.id = a.job_id
                         JOIN profiles p ON p.id = a.seeker_id
                         JOIN users u ON u.id = p.id`;

exports.create = async (req, res, signal) => {
  if (!onlyFields(req.body, ['job_id', 'cover_letter']) || !isUuid(req.body.job_id)) {
    return failure(res, 400, 'Invalid application or job ID.');
  }
  const { job_id, cover_letter } = req.body;
  if (cover_letter != null && !isText(cover_letter, 5000, { multiline: true, optional: true })) {
    return failure(res, 400, 'Enter a cover letter of up to 5,000 characters.');
  }

  // Avoid rendering repeats or unavailable jobs. The insert trigger rechecks
  // eligibility under locks after rendering, even if an approval changed.
  const { rows: [job] } = await pool.query(
    `SELECT EXISTS (SELECT FROM applications WHERE job_id=$1 AND seeker_id=$2) AS applied
     FROM public_jobs WHERE id=$1`, [job_id, req.user.id]
  );
  if (!job) return failure(res, 409, 'This job is no longer accepting applications.');
  if (job.applied) return failure(res, 409, "You've already applied to this job.");
  const row = { id: randomUUID(), job_id, seeker_id: req.user.id };
  const rendered = await flattenResume(req.file.buffer, signal);
  if (signal.aborted) return;
  const sealed = encryptResume(req.app.locals.resumeKey, row, rendered);
  rendered.fill(0);
  try {
    const { rows } = await pool.query(
      `INSERT INTO applications (id, job_id, seeker_id, cover_letter, resume_pdf)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${applicationFields}`,
      [row.id, job_id, row.seeker_id, cover_letter?.trim() || null, sealed]
    );
    res.json({ success: true, application: rows[0] });
  } catch (err) {
    if (err.code === 'HX006') return failure(res, 403, 'Verify your email before applying.');
    if (err.code === 'HX001') return failure(res, 409, 'This job is no longer accepting applications.');
    if (err.code === 'HX002') return failure(res, 400, 'Invalid application.');
    if (err.code === '23505') return failure(res, 409, "You've already applied to this job.");
    throw err;
  }
};

// Access follows the same live approval boundary as application details.
// No reviewer privilege, signed URL, original filename or public storage path.
exports.download = async (req, res) => {
  const { rows } = await pool.query(
    `SELECT a.id, a.job_id, a.seeker_id, a.resume_pdf
     FROM applications a WHERE a.id = $1 AND a.resume_pdf IS NOT NULL AND (
       ($3 = 'seeker' AND a.seeker_id = $2) OR
       ($3 = 'recruiter' AND EXISTS (
         SELECT FROM approved_jobs j WHERE j.id = a.job_id AND j.recruiter_id = $2
       ))
     )`, [req.params.id, req.user.id, req.user.role]
  );
  if (!rows.length) return failure(res, 404, 'Application unavailable.');
  const bytes = decryptResume(req.app.locals.resumeKey, rows[0]);
  res.set({
    'Content-Disposition': 'attachment; filename="resume.pdf"',
    'Content-Type': 'application/pdf',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
  }).send(bytes);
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
    `SELECT ${candidateFields}, a.resume_text, a.resume_pdf IS NOT NULL AS has_resume_pdf, a.cover_letter ${candidateTables}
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
