const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
if (process.env.NODE_ENV !== 'test') require('dotenv').config({ quiet: true });
const { requireAuth } = require('./src/middleware/auth.middleware');
const { requireAdmin } = require('./src/middleware/admin.middleware');
const { apiLimit } = require('./src/middleware/limits');

function createApp() {
  const secret = process.env.JWT_SECRET || '';
  if (Buffer.byteLength(secret.trim()) < 32 || secret === 'replace_with_a_long_random_string') {
    throw new Error('Set JWT_SECRET to a new, random secret of at least 32 bytes.');
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const production = process.env.NODE_ENV === 'production';
  const origins = new Set(production ? [] : ['http://localhost:5173', 'http://localhost:4173']);
  if (process.env.FRONTEND_URL) {
    const url = new URL(process.env.FRONTEND_URL);
    if (!['http:', 'https:'].includes(url.protocol) || (production && url.protocol !== 'https:')) {
      throw new Error('Invalid frontend origin.');
    }
    origins.add(url.origin);
  } else if (production) {
    throw new Error('Set FRONTEND_URL to the production HTTPS origin.');
  }

  const app = express();
  app.locals.resumeKey = require('./src/services/resumeStorage').loadResumeKey();
  // Configure only for a known, fixed-length proxy chain with no direct access.
  if (process.env.TRUST_PROXY_HOPS) {
    if (!/^[0-5]$/.test(process.env.TRUST_PROXY_HOPS)) throw new Error('Invalid TRUST_PROXY_HOPS.');
    app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));
  }
  app.disable('x-powered-by');
  app.disable('etag');
  app.use(helmet());
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('Origin');
    if (origin && !origins.has(origin)) return res.status(403).json({ success: false, error: 'Origin not allowed.' });
    return next();
  });
  app.use(cors({ origin: [...origins], methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Authorization', 'Content-Type', 'X-Admin-Session'] }));
  app.use('/api/health', require('./src/routes/health.routes'));
  app.use(apiLimit);
  app.use(express.json({ limit: '256kb', inflate: false }));
  app.use('/api/auth', require('./src/routes/auth.routes'), require('./src/routes/recovery.routes'));
  app.use('/api/ai', require('./src/routes/matching.routes'));
  app.use('/api/jobs', require('./src/routes/jobs.routes'));
  app.use('/api/applications', require('./src/routes/applications.routes'));
  app.use('/api/email', require('./src/routes/email.routes'));
  app.use('/api/onboarding', require('./src/routes/onboarding.routes'));
  app.use('/api/reports', require('./src/routes/reports.routes'));
  app.use('/api/submissions', require('./src/routes/submissions.routes'));
  app.use('/api/admin', requireAuth, require('./src/routes/admin.routes'));
  app.use('/api/review', requireAuth, requireAdmin, require('./src/routes/accounts.routes'), require('./src/routes/review.routes'));
  app.use((req, res) => res.status(404).json({ success: false, error: 'Route not found.' }));
  app.use(require('./src/middleware/error.middleware'));
  return app;
}

if (require.main === module) {
  const port = process.env.PORT || 5000;
  const app = createApp();
  const { startNotifications } = require('./src/services/notifications');
  const server = app.listen(port, () => console.log(`HireOnyx API listening on ${port}`));
  const stopNotifications = startNotifications(app);
  server.once('close', stopNotifications);
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
}

module.exports = { createApp };
