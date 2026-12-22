const router = require('express').Router();
const { requestSignup, signup, login, logout, me, changePassword } = require('../controllers/auth.controller');
const { requireAuth } = require('../middleware/auth.middleware');
const { signupCodeLimit, signupLimit, loginLimit, passwordLimit } = require('../middleware/limits');

router.post('/signup/request', signupCodeLimit, requestSignup);
router.post('/signup', signupLimit, signup);
router.post('/login', loginLimit, login);
router.get('/me', requireAuth, me);
router.post('/password', requireAuth, passwordLimit, changePassword);
router.post('/logout', requireAuth, logout);

module.exports = router;
