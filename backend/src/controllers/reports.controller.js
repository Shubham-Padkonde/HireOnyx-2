const pool = require('../db/pool');
const { failure, isText, isUuid, onlyFields } = require('./review.validation');

exports.create = async (req, res) => {
  if (!onlyFields(req.body, ['job_id', 'revision', 'category', 'details']) || !isUuid(req.body.job_id) ||
      !['fee_request', 'fraud', 'inappropriate', 'other'].includes(req.body.category)) {
    return failure(res, 400, 'Select a listing and a report category.');
  }
  const { job_id, revision, category, details = '' } = req.body;
  if (!Number.isInteger(revision) || revision < 1 || revision > 2147483647) {
    return failure(res, 400, 'Open the current job listing before submitting a report.');
  }
  // One non-space character on each side of @ suffices for a partial match.
  if (!isText(details, 1000, { optional: true, multiline: true }) ||
      /\S@\S|\d(?:[ ().+-]*\d){8}/u.test(details)) {
    return failure(res, 400, 'Use up to 1,000 characters and remove contact details before reporting.');
  }
  try {
    // PostgreSQL checks the current job and serializes the rolling per-user
    // allowance, including simultaneous requests from multiple API instances.
    await pool.query(
      'INSERT INTO job_reports (job_id, job_revision, seeker_id, category, details) VALUES ($1,$2,$3,$4,$5)',
      [job_id, revision, req.user.id, category, details.trim() || null]
    );
    res.json({ success: true, status: 'pending' });
  } catch (error) {
    if (error.code === 'HX006') return failure(res, 403, 'Confirm your email address to continue.');
    if (error.code === 'HX008') {
      return res.status(409).json({
        success: false, code: 'LISTING_CHANGED', error: 'This listing changed. Review the updated job before reporting it.',
      });
    }
    if (error.code === '23505') return failure(res, 409, 'You already reported this listing.');
    if (error.code === 'HX001') return failure(res, 404, 'Listing unavailable.');
    if (error.code === 'HX005') return failure(res, 429, 'Up to five reports per hour. Please try again later.');
    throw error;
  }
};
