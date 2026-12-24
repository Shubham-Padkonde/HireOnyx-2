const router = require('express').Router();
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const jobs = require('../controllers/jobs.controller');
const bookmarks = require('../controllers/bookmarks.controller');
const { bookmarkLimit } = require('../middleware/limits');
const seeker = [requireAuth, requireRole('seeker')];
const { validateId } = require('../controllers/review.validation');
const { isTransientConnection } = require('../db/transient');

// The API can be ready while the database wakes. Only public listing reads
// receive this retry hint. Leave writes and authenticated routes untouched.
function listingUnavailable(error, req, res, next) {
  if (res.headersSent || !isTransientConnection(error)) return next(error);
  return res.status(503).set({
    'Retry-After': '2',
    'Access-Control-Expose-Headers': 'Retry-After',
  }).json({ success: false, error: 'Jobs are temporarily unavailable. Please try again shortly.' });
}

router.param('id', validateId);

router.get('/mine', requireAuth, requireRole('recruiter'), jobs.mine);
router.get('/locations', jobs.locations, listingUnavailable);
router.get('/shortlist', ...seeker, jobs.shortlist);
router.get('/:id/saved', ...seeker, bookmarks.check);
router.post('/:id/saved', ...seeker, bookmarkLimit, bookmarks.save);
router.delete('/:id/saved', ...seeker, bookmarkLimit, bookmarks.remove);
router.get('/:id/applicants', requireAuth, requireRole('recruiter'), jobs.applicants);
router.get('/:id', jobs.getOne, listingUnavailable);
router.get('/', jobs.list, listingUnavailable);
router.post('/', requireAuth, requireRole('recruiter'), jobs.create);
router.post('/:id/resubmit', requireAuth, requireRole('recruiter'), jobs.create);
router.patch('/:id', requireAuth, requireRole('recruiter'), jobs.update);

module.exports = router;
