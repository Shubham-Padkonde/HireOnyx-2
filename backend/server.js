const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { once } = require('node:events');
if (process.env.NODE_ENV !== 'test') require('dotenv').config({ quiet: true });
const { requireAuth } = require('./src/middleware/auth.middleware');
const { requireAdmin } = require('./src/middleware/admin.middleware');
const { wakeOnTraffic } = require('./src/services/notifications');
const { rateLimit } = require('express-rate-limit');
const { createLimits } = require('./src/middleware/limits');
const { apiContract, methods } = require('./src/middleware/apiContract');
const { browserRoutes, header: sessionHeader } = require('./src/middleware/browserSession');
const { isDiscovery, startingPage } = require('./src/services/publicStartup');
const { hostname, transport } = require('./src/services/mailer');

function frontendOrigin(value, httpsOnly) {
  const url = URL.parse(value);
  if (!url || (url.protocol !== 'https:' && (httpsOnly || url.protocol !== 'http:')) ||
      /[*,]/.test(url.hostname) || ![url.origin, url.origin + '/'].includes(value)) {
    throw new Error('Invalid frontend origin.');
  }
  return url;
}

function createApp({ frontend } = {}) {
  const secret = process.env.JWT_SECRET || '';
  if (Buffer.byteLength(secret.trim()) < 32 || secret !== secret.trim() ||
      /^(.{1,16})\1+$/su.test(secret) || secret === 'replace_with_a_long_random_string') {
    throw new Error('Set JWT_SECRET to a new, random secret of at least 32 bytes.');
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const production = process.env.NODE_ENV === 'production';
  if (production && process.env.ADMIN_DATABASE_URL) throw new Error('Remove owner credentials from the API.');
  require('./src/services/signupCodes').signupSettings(process.env);
  const alias = process.env.STAGING_FRONTEND_URL;
  const mail = production || alias !== undefined ? transport(process.env) : null;
  if (production && !mail) {
    throw new Error('Configure the transactional email sender. Custom owner-only delivery requires invited staging.');
  }
  require('./src/services/stagingAdmin').stagingAdmin(); // Validate before serving traffic.
  require('./src/services/initialReviewer').initialReviewer();
  const origins = new Set(production ? [] : ['http://localhost:5173', 'http://localhost:4173']);
  let canonicalHost;
  if (process.env.FRONTEND_URL) {
    const canonical = frontendOrigin(process.env.FRONTEND_URL, production || alias !== undefined);
    canonicalHost = canonical.host;
    origins.add(canonical.origin);
  } else if (production || alias !== undefined) {
    throw new Error('Set FRONTEND_URL to the production HTTPS origin.');
  }
  // Permit one extra domain only in a validated, invitation-only demo.
  // FRONTEND_URL remains the canonical address used in email links.
  if (alias !== undefined) {
    const url = frontendOrigin(alias, true);
    if (!mail?.testUsers || !hostname(url.hostname) || origins.has(url.origin)) {
      throw new Error('STAGING_FRONTEND_URL requires a distinct HTTPS domain and invited staging accounts.');
    }
    origins.add(url.origin);
  }

  const app = express();
  app.locals.resumeKey = require('./src/services/resumeStorage').loadResumeKey();
  app.locals.resumeBucket = process.env.NODE_ENV === 'test' && require.main !== module
    ? require('./test/memory-bucket')()
    : require('./src/services/resumeBucket').createResumeBucket();
  // Configure only for a known, fixed-length proxy chain with no direct access.
  if (process.env.TRUST_PROXY_HOPS) {
    if (!/^[0-5]$/.test(process.env.TRUST_PROXY_HOPS)) throw new Error('Invalid TRUST_PROXY_HOPS.');
    app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));
  }
  app.disable('x-powered-by');
  app.disable('etag');
  app.use(helmet());
  const { sharedState, locationCache } = require('./src/services/shared');
  const telemetry = production || process.env.API_TELEMETRY === '1'
    ? require('./src/services/telemetry').observe(process.env) : null;
  if (telemetry) app.use('/api', telemetry.middleware);
  app.locals.telemetry = telemetry;
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('Origin');
    if (origin && !origins.has(origin)) return res.status(403).json({ success: false, error: 'Origin not allowed.' });
    return next();
  });
  const common = { origin: [...origins], methods, allowedHeaders: ['Authorization', 'Content-Type', 'X-Admin-Session', 'Idempotency-Key'] };
  const browser = { ...common, methods: ['POST'], credentials: true, allowedHeaders: [...common.allowedHeaders, sessionHeader] };
  app.use(cors((req, done) => done(null, browserRoutes.test(req.path) && origins.has(req.get('origin')) ? browser : common)));
  // A listening port lets the host find us while PostgreSQL wakes. Nothing
  // (including health, queue wakeups and uploads) may pass before preflight.
  app.locals.ready = !production;
  app.use((req, res, next) => {
    if (app.locals.ready) return next();
    const unavailable = () => res.status(503).set('Retry-After', '2').json({
      status: 'starting', success: false, error: 'HireOnyx is starting. Please try again shortly.',
    });
    // A browser opening the public site has no client-side recovery code yet.
    // Hold only a bounded number of document navigations while grants are checked.
    // Never queue an API call, credential submission, upload or health probe.
    const waiting = app.locals.startupPages;
    if (!frontend || !waiting || waiting.size >= 32 || req.method !== 'GET' ||
        req.get('Sec-Fetch-Dest') !== 'document' || !req.accepts('html') ||
        !/^\/(?!api(?:\/|$)|assets(?:\/|$)|images(?:\/|$))[a-z0-9_/-]*$/i.test(req.path) ||
        req.get('Authorization') || req.get('Transfer-Encoding') || req.get('Content-Length')) {
      return unavailable();
    }
    const timer = setTimeout(finish, 12_000);
    function leave() {
      clearTimeout(timer);
      waiting.delete(finish);
      res.off('close', leave);
    }
    function finish() {
      leave();
      if (res.destroyed || res.writableEnded) return;
      if (app.locals.ready) return next();
      if (canonicalHost && req.get('Host')?.toLowerCase() === canonicalHost && isDiscovery(req.path)) {
        const { headers, html } = startingPage();
        return res.status(503).set(headers).send(html);
      }
      return unavailable();
    }
    res.once('close', leave);
    waiting.add(finish);
  });
  // Optional same-origin UI. Assets observe the same readiness gate but
  // loading fonts, scripts and images should not use the API request quota.
  if (frontend) app.use(frontend);
  // Enforce local admission before an inbound request can consume shared
  // Redis capacity. Keep readiness probes independent of the user budget.
  const localPolicy = {
    windowMs: 60_000, legacyHeaders: false,
    message: { success: false, error: 'Too many requests. Try again in a minute.' },
  };
  app.use('/api/health', rateLimit({ ...localPolicy, limit: 180, standardHeaders: 'draft-8' }),
    require('./src/routes/health.routes'));
  app.use(rateLimit({ ...localPolicy, limit: 240,
    standardHeaders: process.env.REPLICA_MODE === 'shared' ? false : 'draft-8' }));
  if (process.env.REPLICA_MODE === 'shared') {
    app.use((req, res, next) => app.locals.quotas.apiLimit(req, res, next));
  }
  app.use('/api', apiContract);
  const maintain = production
    ? require('./src/services/maintenance').maintenance(app, require('./src/db/pool'), process.env)
    : null;
  app.use('/api', (req, res, next) => {
    // An unexpected maintenance failure must not reject the foreground request
    // or expose provider details in a detached rejection.
    if (maintain) void maintain().catch(() => console.error('Background maintenance failed.'));
    wakeOnTraffic(app);
    next();
  });
  app.use('/api', (req, res, next) => app.locals.locationCache(req, res, next));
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
  // Wait until all local configuration and routes have been validated
  // before opening Redis connections that might keep a failed command alive.
  app.locals.closeServices = async () => {
    app.locals.shared?.close();
    app.locals.pdfQueue?.close();
    await telemetry?.close();
  };
  try {
    const shared = app.locals.shared = sharedState(process.env);
    app.locals.pdfQueue = require('./src/services/pdfQueue').pdfQueue(process.env);
    if (process.env.REPLICA_MODE === 'shared') app.locals.quotas = createLimits(shared);
    app.locals.locationCache = locationCache(shared, process.env.RENDER_GIT_COMMIT || 'local');
  } catch (error) {
    void app.locals.closeServices().catch(() => {});
    throw error;
  }
  return app;
}

async function start(app = createApp(), signals = process) {
  async function closeServices() {
    app.locals.ready = false;
    try { await app.locals.closeServices?.(); }
    catch { console.warn('Service cleanup incomplete.'); }
  }
  let server;
  try {
    server = app.listen(process.env.PORT || 5000, process.env.REPLICA_MODE === 'shared' ? '127.0.0.1' : undefined);
    await once(server, 'listening');
  } catch (error) {
    // A rejected bind can leave no listener to emit close. Release Redis and
    // tracing resources so a supervisor can replace the failed process.
    await closeServices();
    throw error;
  }
  const pending = app.locals.startupPages = new Set();
  function finishStartup() {
    delete app.locals.startupPages;
    for (const finish of pending) finish();
  }
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  let stopping = false;
  let stopWorker;
  let drainTimer;
  function stopBackgroundWork() {
    stopWorker?.();
    stopWorker = undefined;
  }
  function shutdown() {
    if (stopping) return;
    stopping = true;
    app.locals.ready = false;
    finishStartup();
    stopBackgroundWork();
    // Stop accepting connections, but let requests already in progress finish.
    // Leave time before Render's default 30s termination deadline. In-flight
    // mail and maintenance can still use the pool, which closes idle clients.
    server.close();
    drainTimer = setTimeout(() => {
      console.warn('HTTP shutdown deadline reached. Closing outstanding connections.');
      server.closeAllConnections();
    }, 25_000).unref();
  }
  try {
    signals.on('SIGTERM', shutdown);
    server.once('close', () => {
      signals.off('SIGTERM', shutdown);
      clearTimeout(drainTimer);
      stopBackgroundWork();
      void closeServices();
    });
    if (process.env.NODE_ENV === 'production') await require('./src/db/check-hosting').waitForRuntime();
    if (stopping || !server.listening) return server;
    if (process.env.REPLICA_MODE === 'shared') {
      const client = app.locals.shared.client;
      if (!client.isReady) await once(client, 'ready', { signal: AbortSignal.timeout(8000) });
      await app.locals.shared.call(['PING']);
    }
    if (stopping || !server.listening) return server;
    const { startNotifications } = require('./src/services/notifications');
    stopWorker = startNotifications(app);
    app.locals.ready = true;
    finishStartup();
    console.log('HireOnyx API ready.');
    return server;
  } catch (error) {
    if (stopping) return server;
    finishStartup();
    server.close();
    server.closeAllConnections();
    throw error;
  }
}

if (require.main === module) {
  start().catch(() => {
    console.error('Startup failed. Verify backend settings, database connectivity and runtime grants in LAUNCH.md.');
    process.exitCode = 1;
    require('./src/db/pool').end().catch(() => {});
  });
}

module.exports = { createApp, start };
