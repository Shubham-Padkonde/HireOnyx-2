const router = require('express').Router();
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const reports = require('../controllers/reports.controller');

router.post('/', requireAuth, requireRole('seeker'), reports.create);

module.exports = router;
