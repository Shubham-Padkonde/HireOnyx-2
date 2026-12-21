const router = require('express').Router();
const { signup, login, logout, me, changePassword } = require('../controllers/auth.controller');
const { requireAuth } = require('../middleware/auth.middleware');
const { signupLimit, loginLimit, passwordLimit } = require('../middleware/limits');

router.post('/signup', signupLimit, signup);
router.post('/login', loginLimit, login);
router.get('/me', requireAuth, me);
router.post('/password', requireAuth, passwordLimit, changePassword);
router.post('/logout', requireAuth, logout);

module.exports = router;
