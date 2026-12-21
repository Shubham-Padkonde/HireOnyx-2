const router = require('express').Router();
const { requireAuth } = require('../middleware/auth.middleware');
const review = require('../controllers/review.controller');
const { validateId } = require('../controllers/review.validation');

router.use(requireAuth);
router.param('id', validateId);
router.get('/jobs', review.list);
router.patch('/memberships/:id', review.membership);
router.patch('/jobs/:id', review.listing);

module.exports = router;
