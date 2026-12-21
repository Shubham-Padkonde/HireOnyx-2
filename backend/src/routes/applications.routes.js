const router = require('express').Router();
const { requireAuth, requireRole, requireVerifiedEmail } = require('../middleware/auth.middleware');
const applications = require('../controllers/applications.controller');
const { validateId } = require('../controllers/review.validation');

router.param('id', validateId);
router.param('jobId', validateId);

router.get('/mine', requireAuth, requireRole('seeker'), applications.mine);
router.get('/check/:jobId', requireAuth, requireRole('seeker'), applications.checkOne);
router.get('/recruiter', requireAuth, requireRole('recruiter'), applications.recruiterAll);
router.get('/:id', requireAuth, requireRole('recruiter'), applications.getOne);
router.post('/', requireAuth, requireRole('seeker'), requireVerifiedEmail, applications.create);
router.patch('/:id', requireAuth, requireRole('recruiter'), applications.updateStatus);

module.exports = router;
