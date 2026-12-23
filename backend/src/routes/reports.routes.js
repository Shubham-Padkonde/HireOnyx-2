const router = require('express').Router();
const { requireAuth, requireRole, requireVerifiedEmail } = require('../middleware/auth.middleware');
const reports = require('../controllers/reports.controller');

router.post('/', requireAuth, requireRole('seeker'), requireVerifiedEmail, reports.create);

module.exports = router;
