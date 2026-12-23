const router = require('express').Router();
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const onboarding = require('../controllers/onboarding.controller');

router.use(requireAuth, requireRole('recruiter'));
router.get('/', onboarding.list);
router.post('/', onboarding.submit);

module.exports = router;
