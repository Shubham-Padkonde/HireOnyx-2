const router = require('express').Router();
const review = require('../controllers/review.controller');
const { validateId } = require('../controllers/review.validation');

// server.js applies requireAuth and requireAdmin to all /api/review routes.
router.param('id', validateId);
router.get('/overview', review.overview);
router.get('/recruiters', review.recruiters);
router.get('/jobs', review.list);
router.get('/reports', review.reports);
router.patch('/reports/:id', review.resolve);
router.get('/history', review.history);
router.patch('/memberships/:id', review.membership);
router.patch('/jobs/:id', review.listing);

module.exports = router;
