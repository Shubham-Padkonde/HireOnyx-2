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
  signupLimit: limit(12),
  loginLimit: limit(10, { skipSuccessfulRequests: true }),
  passwordLimit: limit(5, { keyGenerator: req => req.user.id, skipSuccessfulRequests: true }),
  aiLimit: limit(20, { keyGenerator: req => req.user.id }),
};
