const { rateLimit } = require('express-rate-limit');

function limit(count, options = {}) {
  return rateLimit({
    windowMs: 60_000,
    limit: count,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests. Try again in a minute.' },
    ...options,
  });
}

module.exports = {
  apiLimit: limit(240),
  signupCodeLimit: limit(12),
  signupLimit: limit(12),
  loginLimit: limit(10, { skipSuccessfulRequests: true }),
  passwordLimit: limit(5, { keyGenerator: req => req.user.id, skipSuccessfulRequests: true }),
  bookmarkLimit: limit(60, { keyGenerator: req => req.user.id }),
  applicationLimit: limit(20, { keyGenerator: req => req.user.id }),
  downloadLimit: limit(30, { keyGenerator: req => req.user.id }),
  aiLimit: limit(20, { keyGenerator: req => req.user.id }),
};
