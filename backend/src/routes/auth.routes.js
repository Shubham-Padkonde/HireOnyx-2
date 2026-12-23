const router = require('express').Router();
const { requestSignup, signup, login, logout, me, changePassword } = require('../controllers/auth.controller');
const { requireAuth, resumeSession } = require('../middleware/auth.middleware');
const { browserSession } = require('../middleware/browserSession');
const { signupCodeLimit, signupLimit, loginLimit, passwordLimit } = require('../middleware/limits');

router.post('/signup/request', signupCodeLimit, requestSignup);
router.post('/signup', signupLimit, browserSession, signup);
router.post('/login', loginLimit, browserSession, login);
router.post('/resume', browserSession, resumeSession);
router.get('/me', requireAuth, me);
router.post('/password', requireAuth, passwordLimit, browserSession, changePassword);
router.post('/logout', requireAuth, browserSession, logout);

module.exports = router;
