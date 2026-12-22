const pool = require('../db/pool');
const { failure } = require('./review.validation');

function checkInput(req, res) {
  if (Object.keys(req.query).length || req.body !== undefined) {
    failure(res, 400, 'Use the listing link without extra fields.');
    return false;
  }
  res.set('Cache-Control', 'private, no-store');
  return true;
}

// Bookmarks do not grant access to unpublished roles. Use only the verified
// session identity and keep retries safe even when a response was lost.
exports.save = async (req, res) => {
  if (!checkInput(req, res)) return;
  const { rows } = await pool.query(
    `WITH available AS (SELECT id FROM public_jobs WHERE id = $1),
          added AS (INSERT INTO saved_jobs (seeker_id, job_id)
                    SELECT $2, id FROM available ON CONFLICT DO NOTHING)
     SELECT id FROM available`, [req.params.id, req.user.id]);
  if (!rows.length) return failure(res, 404, 'Job not found.');
  res.json({ success: true, saved: true });
};

exports.check = async (req, res) => {
  if (!checkInput(req, res)) return;
  const { rowCount } = await pool.query(
    `SELECT FROM saved_jobs s JOIN public_jobs j ON j.id = s.job_id
       WHERE s.seeker_id = $1 AND s.job_id = $2`, [req.user.id, req.params.id]);
  res.json({ success: true, saved: rowCount > 0 });
};

exports.remove = async (req, res) => {
  if (!checkInput(req, res)) return;
  // Also allow a candidate to forget a link after the listing closes.
  await pool.query('DELETE FROM saved_jobs WHERE seeker_id = $1 AND job_id = $2',
    [req.user.id, req.params.id]);
  res.json({ success: true, saved: false });
};
