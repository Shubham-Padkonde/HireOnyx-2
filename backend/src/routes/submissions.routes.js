const router = require('express').Router();
const pool = require('../db/pool');
const { wakeNotifications } = require('../services/notifications');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const { failure, validateId } = require('../controllers/review.validation');

router.use(requireAuth, requireRole('seeker'));
router.param('id', validateId);

// Owners retain control even after the listing closes or its approval is revoked.
// Load legacy text only on open. PDFs use a separate authenticated download.
router.get('/:id', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, job_id, status, applied_at, resume_text, (resume_pdf IS NOT NULL OR resume_object_id IS NOT NULL) AS has_resume_pdf, cover_letter
     FROM applications WHERE id = $1 AND seeker_id = $2`,
    [req.params.id, req.user.id]
  );
  if (!rows.length) return failure(res, 404, 'Application unavailable.');
  const { full_name, email } = req.user;
  res.json({ success: true, submission: { ...rows[0], full_name, email } });
});

router.delete('/:id', async (req, res) => {
  // Use the application ID rather than the job ID. A retry after a successful
  // withdrawal must never remove a new application to the same role.
  const { rowCount } = await pool.query(
    'DELETE FROM applications WHERE id = $1 AND seeker_id = $2',
    [req.params.id, req.user.id]
  );
  if (!rowCount) return failure(res, 404, 'Application unavailable.');
  wakeNotifications(req.app);
  res.json({ success: true });
});

module.exports = router;
