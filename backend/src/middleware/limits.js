const { rateLimit } = require('express-rate-limit');
const { SharedQuota } = require('../services/shared');

const account = req => req.user.id;
const rules = {
  signupCodeLimit: [12],
  signupLimit: [12],
  loginLimit: [10, { skipSuccessfulRequests: true }],
  passwordLimit: [5, { keyGenerator: account, skipSuccessfulRequests: true }],
  bookmarkLimit: [60, { keyGenerator: account }],
  applicationLimit: [20, { keyGenerator: account }],
  downloadLimit: [30, { keyGenerator: account }],
  aiLimit: [20, { keyGenerator: account }],
  forgotLimit: [12],
  resetLimit: [20],
};

function createLimits(shared) {
  const policies = shared ? { ...rules, apiLimit: [240] } : rules;
  return Object.fromEntries(Object.entries(policies).map(([name, [limit, options]]) => [name, rateLimit({
    windowMs: 60_000, limit, standardHeaders: 'draft-8', legacyHeaders: false,
    ...(shared && { store: new SharedQuota(shared, name) }),
    message: { success: false, error: 'Too many requests. Try again in a minute.' },
    ...options,
  })]));
}
const local = createLimits(null);
module.exports = { createLimits };
for (const name of Object.keys(rules)) {
  module.exports[name] = (req, res, next) => (req.app.locals.quotas || local)[name](req, res, next);
}
