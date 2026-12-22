// Separate entry point for a public single-origin deployment. The API-only
// service and invited builds never serve files from the frontend directory.
const express = require('express');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { productionPolicy, checkPublicBundle } = require('../frontend/scripts/deployment-policy.mjs');

function configureOrigin(env) {
  if (env.NODE_ENV !== 'production' || Object.keys(env).some(key =>
    key.startsWith('STAGING_') || key === 'VITE_STAGING_ACCESS')) {
    throw new Error('Use production settings without any staging options.');
  }
  const origin = env.FRONTEND_URL ?? env.RENDER_EXTERNAL_URL;
  productionPolicy(origin); // Same strict HTTPS and hostname checks as the public build.
  if (env.VITE_BACKEND_URL !== undefined && env.VITE_BACKEND_URL !== origin) {
    throw new Error('The frontend and API must share one origin.');
  }
  env.FRONTEND_URL = origin; // Canonical email links and CORS, never a request header.
  return origin;
}

// Render can generate a 256-bit secret in standard base64. Preserve the API's
// normal hex-only key contract and never replace an existing key implicitly.
function configureResumeKey(env) {
  const encoded = env.RESUME_KEY_BASE64;
  if (encoded !== undefined) {
    if (env.RESUME_ENCRYPTION_KEY !== undefined) throw new Error('Set only one Resume key.');
    if (typeof encoded !== 'string' || encoded.length !== 44 ||
        !/^[A-Za-z0-9+/]{43}=$/.test(encoded) || Buffer.from(encoded, 'base64').toString('base64') !== encoded) {
      throw new Error('Expected a canonical base64-encoded 32-byte key.');
    }
    env.RESUME_ENCRYPTION_KEY = Buffer.from(encoded, 'base64').toString('hex');
    delete env.RESUME_KEY_BASE64;
  }
  const hex = env.RESUME_ENCRYPTION_KEY;
  if (hex && (env.JWT_SECRET?.toLowerCase() === hex.toLowerCase() ||
      env.JWT_SECRET === Buffer.from(hex, 'hex').toString('base64'))) {
    throw new Error('Use separate Resume and session keys.');
  }
  // createApp also checks length, format, and repeated-byte keys.
}

const asset = /^\/assets\/[A-Za-z0-9_-]+\.(?:css|js|woff2)$/;
const file = /^\/(?:images\/[A-Za-z0-9_-]+\.webp|favicon\.svg|font-licenses\.txt)$/;
const page = /^\/(?:index\.html|[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/?)?$/i;
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
  "img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'; frame-ancestors 'none'";

function publicFrontend(env, dist = join(__dirname, '../frontend/dist')) {
  const origin = configureOrigin(env);
  const host = new URL(origin).host;
  if (readFileSync(join(dist, '.hireonyx-origin'), 'utf8').trim() !== origin) {
    throw new Error('Build the public UI for this exact origin.');
  }
  const index = readFileSync(join(dist, 'index.html'), 'utf8');
  checkPublicBundle([{ type: 'asset', fileName: 'index.html', source: index }]);
  const files = express.static(dist, {
    index: false, dotfiles: 'deny', redirect: false,
    setHeaders(res) {
      res.set('Cache-Control', asset.test(res.req.path)
        ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
    },
  });
  return (req, res, next) => {
    if (/^\/api(?:\/|$)/i.test(req.path)) return next();
    if (req.get('Host')?.toLowerCase() !== host) return res.status(421).end();
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    res.set('Content-Security-Policy', csp);
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (asset.test(req.path) || file.test(req.path)) return files(req, res, next);
    if (!page.test(req.path) || /^\/(?:assets|images)(?:\/|$)/i.test(req.path) || !req.accepts('html')) return next();
    return res.type('html').send(index);
  };
}

if (require.main === module) {
  (async () => {
    require('dotenv').config({ quiet: true });
    configureResumeKey(process.env);
    const frontend = publicFrontend(process.env);
    const { createApp, start } = require('./server');
    const app = createApp({ frontend });
    if (process.argv[2] === '--check') {
      // Run once before deployment, never on each cold start. This command
      // must not serve traffic, trigger notifications or enroll a reviewer.
      const pool = require('./src/db/pool');
      const { waitForRuntime, checkBucket } = require('./src/db/check-hosting');
      const { checkPublicSettings, checkPublicData } = require('./src/db/check-production');
      try {
        const { REGISTRATION_REVIEWER_EMAIL: bootstrap, ...settings } = process.env;
        checkPublicSettings(settings);
        console.log('Verifying database role and deployment isolation.');
        await waitForRuntime();
        if (bootstrap === undefined) {
          console.log('Checking reviewer and public data.');
          await checkPublicData(pool);
        } else {
          console.log('Initial reviewer registration only. Public registration is restricted.');
        }
        console.log('Verifying private storage with one encrypted probe.');
        await checkBucket(app);
        console.log('Service checks passed.');
      } finally {
        await pool.end();
      }
    } else {
      await start(app);
    }
  })().catch(() => {
    console.error('Public startup failed. Check the public build, origin, production settings, database and grants.');
    process.exitCode = 1;
  });
}

module.exports = { configureOrigin, configureResumeKey, publicFrontend };
