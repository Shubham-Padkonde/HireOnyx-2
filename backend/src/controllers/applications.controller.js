const { listPage, invalidPage } = require('./listPage');
const { randomUUID } = require('node:crypto');
const { flattenResume } = require('../services/flattenResume');
const { encryptResume, decryptResume } = require('../services/resumeStorage');
const pool = require('../db/pool');
const { writeReceipt, insertOnce, replay } = require('../services/writeReceipt');
const { wakeNotifications } = require('../services/notifications');
const { withResumeObject, readObject, StorageUnavailable } = require('../services/resumeObjects');
const { onlyFields, isUuid, isText, failure } = require('./review.validation');

const applicationFields = 'id, job_id, status, applied_at';
const candidateFields = `a.id, a.job_id, a.status, a.applied_at, j.title AS job_title,
                         json_build_object('full_name', p.full_name, 'email', u.email) AS profiles`;
const candidateTables = `FROM applications a
                         JOIN approved_jobs j ON j.id = a.job_id
                         JOIN profiles p ON p.id = a.seeker_id
                         JOIN users u ON u.id = p.id`;

exports.create = async (req, res, signal) => {
  if (!onlyFields(req.body, ['job_id', 'cover_letter', 'revision']) || !isUuid(req.body.job_id)) {
    return failure(res, 400, 'Invalid application or job ID.');
  }
  const { job_id, cover_letter, revision } = req.body;
  if (typeof revision !== 'string' || !/^[1-9]\d{0,9}$/.test(revision) || Number(revision) > 2147483647) {
    return failure(res, 400, 'Refresh the listing before applying.');
  }
  const changed = () => res.status(409).json({
    success: false, code: 'LISTING_CHANGED', error: 'This listing has changed. Review the updated job before applying.',
  });
  if (cover_letter != null && !isText(cover_letter, 5000, { multiline: true, optional: true })) {
    return failure(res, 400, 'Enter a cover letter of up to 5,000 characters.');
  }

  const receipt = writeReceipt(req, 'application', [job_id, revision, cover_letter?.trim() || null], req.file.buffer);
  const existing = () => replay(receipt, req, res,
    `SELECT ${applicationFields} FROM applications WHERE id=$1 AND seeker_id=$2`, 'application');
  if (await existing()) return;
  // Avoid rendering repeats or unavailable jobs. The insert trigger rechecks
  // eligibility under locks after rendering, even if an approval changed.
  const { rows: [job] } = await pool.query(
    `SELECT revision, EXISTS (SELECT FROM applications WHERE job_id=$1 AND seeker_id=$2) AS applied
     FROM public_jobs WHERE id=$1`, [job_id, req.user.id]
  );
  if (!job) return failure(res, 409, 'This job is no longer accepting applications.');
  if (job.revision !== Number(revision)) return changed();
  if (job.applied && await existing()) return;
  if (job.applied) return failure(res, 409, "You've already applied to this job.");
  if (signal.aborted) return;
  const row = { id: randomUUID(), job_id, seeker_id: req.user.id };
  let rendered, sealed;
  try {
    const queue = req.app.locals.pdfQueue;
    rendered = await require('../services/telemetry').traced('pdf.render', () =>
      queue ? queue.run('render', req.file.buffer, signal) : flattenResume(req.file.buffer, signal));
    if (signal.aborted) return;
    if (Date.now() >= req.expiresAt * 1000) return failure(res, 401, 'Please sign in again.');
    sealed = encryptResume(req.app.locals.resumeKey, row, rendered);
  } finally {
    // Release plaintext before waiting on storage, including cancellation
    // and rendering or encryption errors. The middleware covers early exits.
    req.file.buffer.fill(0);
    rendered?.fill(0);
  }
  try {
    const { rows } = await withResumeObject(req.app, row.id, sealed, async objectId => {
      const inserted = await insertOnce(
        `WITH account AS MATERIALIZED (
           SELECT id FROM users WHERE id=$3 AND session_version=$6 AND disabled_at IS NULL FOR SHARE
         )
         INSERT INTO applications (id, job_id, seeker_id, cover_letter, resume_object_id, job_revision)
         SELECT $1, $2, id, $4, $5, $8 FROM account
         WHERE clock_timestamp() < to_timestamp($7) RETURNING ${applicationFields}`,
        [row.id, job_id, row.seeker_id, cover_letter?.trim() || null, objectId, req.sessionVersion, req.expiresAt, Number(revision)], receipt
      );
      if (!inserted.rowCount) throw Object.assign(new Error('Session ended.'), { code: 'SESSION_ENDED' });
      return inserted;
    }, signal);
    res.json({ success: true, application: rows[0] });
  } catch (err) {
    if (signal.aborted) return;
    if (err instanceof StorageUnavailable) return failure(res, 503, err.message);
    if (err.code === 'SESSION_ENDED') return failure(res, 401, 'Please sign in again.');
    if (err.code === 'HX008') return changed();
    if (err.code === 'HX006') return failure(res, 403, 'Verify your email before applying.');
    if (err.code === 'HX001') return failure(res, 409, 'This job is no longer accepting applications.');
    if (err.code === 'HX002') return failure(res, 400, 'Invalid application.');
    if (err.code === '23505' && await existing()) return;
    if (err.code === '23505') return failure(res, 409, "You've already applied to this job.");
    throw err;
  }
};

// Access follows the same live approval boundary as application details.
// No reviewer privilege, signed URL, original filename or public storage path.
const canRead = `FROM applications a WHERE a.id = $1
       AND EXISTS (SELECT FROM users WHERE id=$2 AND session_version=$4 AND disabled_at IS NULL)
       AND (a.resume_object_id IS NOT NULL OR a.resume_pdf IS NOT NULL) AND (
       ($3 = 'seeker' AND a.seeker_id = $2) OR
       ($3 = 'recruiter' AND EXISTS (
         SELECT FROM approved_jobs j WHERE j.id = a.job_id AND j.recruiter_id = $2
       ))
     )`;

// Cap simultaneous in-memory downloads, including slow connections.
let downloading = 0;
exports.download = async (req, res) => {
  if (downloading >= 2) return failure(res, 429, 'Downloads busy. Try again shortly.');
  downloading++;
  try {
    return await serveDownload(req, res);
  } finally {
    // Retain the slot during an aborted remote read and while flushing a
    // slow response. Closing the browser must not free a slot prematurely.
    if (res.destroyed || res.writableFinished) downloading--;
    else res.once('close', () => { downloading--; });
  }
};

async function serveDownload(req, res) {
  const params = [req.params.id, req.user.id, req.user.role, req.sessionVersion];
  const { rows: [row] } = await pool.query(
    `SELECT a.id, a.job_id, a.seeker_id, a.resume_pdf, a.resume_object_id ${canRead}`, params
  );
  if (!row) return failure(res, 404, 'Application unavailable.');
  if (res.destroyed) return;
  if (Date.now() >= req.expiresAt * 1000) return failure(res, 404, 'Application unavailable.');
  if (row.resume_object_id) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    try {
      row.resume_pdf = await readObject(req.app, row.resume_object_id, controller.signal);
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof StorageUnavailable) return failure(res, 503, error.message);
      throw error;
    } finally {
      res.off('close', cancel);
    }
    if (res.destroyed) return;
    // Authority may have been revoked while fetching from the bucket.
    const check = await pool.query(`SELECT 1 ${canRead} AND a.resume_object_id=$5`,
      [...params, row.resume_object_id]);
    if (!check.rowCount || Date.now() >= req.expiresAt * 1000) return failure(res, 404, 'Application unavailable.');
  }
  if (res.destroyed) return;
  const bytes = decryptResume(req.app.locals.resumeKey, row);
  res.set({
    'Content-Disposition': 'attachment; filename="resume.pdf"',
    'Content-Type': 'application/pdf',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
  }).send(bytes);
}

exports.mine = async (req, res) => {
  const page = listPage(req);
  if (!page) return failure(res, invalidPage.status, invalidPage.error);
  const { rows } = await pool.query(
    `SELECT a.id, a.job_id, a.status, a.applied_at,
       json_build_object('title', j.title, 'company', j.company, 'type', j.type,
                         'location', j.location, 'available', visible.id IS NOT NULL,
                         'salary_min', visible.salary_min, 'salary_max', visible.salary_max) AS jobs
     FROM applications a
     JOIN jobs j ON j.id = a.job_id
     LEFT JOIN public_jobs visible ON visible.id = j.id
     WHERE a.seeker_id = $1
     ORDER BY a.applied_at DESC, a.id LIMIT $2 OFFSET $3`,
    [req.user.id, ...page.params]
  );
  res.json({ success: true, ...page.result('applications', rows) });
};

exports.checkOne = async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${applicationFields} FROM applications WHERE job_id = $1 AND seeker_id = $2`,
    [req.params.jobId, req.user.id]
  );
  res.json({ success: true, application: rows[0] || null });
};

exports.recruiterAll = async (req, res) => {
  const page = listPage(req);
  if (!page) return failure(res, invalidPage.status, invalidPage.error);
  // A concurrent application can shift page boundaries. The reporting UI
  // requests the same row ID available in the recruiter's full list so it
  // can deduplicate without inferring identity from dates or candidate details.
  const fields = req.query.dedupe === '1' ? 'a.id, a.job_id, a.status, a.applied_at'
    : 'a.job_id, a.status, a.applied_at';
  const sql = req.query.summary === 'true'
    ? 'SELECT ' + fields + ' FROM applications a JOIN approved_jobs j ON j.id = a.job_id'
    : `SELECT ${candidateFields} ${candidateTables}`;
  const { rows } = await pool.query(
    `${sql} WHERE j.recruiter_id = $1 ORDER BY a.applied_at DESC, a.id LIMIT $2 OFFSET $3`, [req.user.id, ...page.params]
  );
  res.json({ success: true, ...page.result('applications', rows) });
};

exports.getOne = async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${candidateFields}, a.resume_text, (a.resume_object_id IS NOT NULL OR a.resume_pdf IS NOT NULL) AS has_resume_pdf, a.cover_letter ${candidateTables}
     WHERE a.id = $1 AND j.recruiter_id = $2`, [req.params.id, req.user.id]
  );
  if (!rows.length) return failure(res, 404, 'Application unavailable.');
  res.json({ success: true, application: rows[0] });
};

const statuses = ['applied', 'reviewing', 'selected', 'rejected'];
exports.updateStatus = async (req, res) => {
  if (!onlyFields(req.body, ['status', 'expectedStatus']) || !statuses.includes(req.body.status) ||
      (Object.hasOwn(req.body, 'expectedStatus') && !statuses.includes(req.body.expectedStatus))) {
    return failure(res, 400, 'Invalid status.');
  }
  // A tab left open during deployment may still run the previous UI. Refuse a
  // blind browser write. Origin is a compatibility hint, never authorization.
  if (!Object.hasOwn(req.body, 'expectedStatus') && req.get('Origin')) {
    return failure(res, 428, 'Refresh the page and review the current status before saving.');
  }
  // Lock the authorized row before comparing the status the recruiter saw.
  const { rows: [application] } = await pool.query(
    `WITH target AS MATERIALIZED (
       SELECT a.id, a.status FROM applications a
       WHERE a.id = $2 AND EXISTS (
         SELECT FROM approved_jobs j WHERE j.id = a.job_id AND j.recruiter_id = $3 FOR SHARE
       ) FOR UPDATE OF a
     ), changed AS (
       UPDATE applications a SET status = $1 FROM target t
       WHERE a.id = t.id AND ($4::text IS NULL OR t.status = $4)
       RETURNING a.id, a.job_id, a.status, a.applied_at
     )
     SELECT changed.* FROM target LEFT JOIN changed ON changed.id = target.id`,
    [req.body.status, req.params.id, req.user.id, req.body.expectedStatus ?? null]
  );
  if (!application) return failure(res, 404, 'Application unavailable.');
  if (!application.id) return res.status(409).json({
    success: false, code: 'APPLICATION_CHANGED',
    error: 'This application changed. Review the latest status before deciding again.',
  });
  wakeNotifications(req.app);
  res.json({ success: true, application });
};
