// Separate entry point for a public single-origin deployment. The API-only
// service and invited builds never serve files from the frontend directory.
const express = require('express');
const { brotliCompressSync, constants } = require('node:zlib');
const { readFileSync, readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { productionPolicy, checkPublicBundle } = require('../frontend/scripts/deployment-policy.mjs');

// The combined public service must use the strict worker at runtime as well
// as during verification. Set this before any server or PDF module is loaded.
function publicRuntime(env, checkOnly, run = execFileSync) {
  if (env.PDF_ISOLATION !== undefined && env.PDF_ISOLATION !== 'strict') {
    throw new Error('Public PDF isolation cannot be downgraded.');
  }
  env.PDF_ISOLATION = 'strict';
  if (env.REGISTRATION_REVIEWER_EMAIL === undefined && !env.OPERATIONS_ALERT_TO) {
    throw new Error('Configure the monitored operations mailbox before public registration.');
  }
  if (checkOnly) {
    // This process generates its own document and receives no app secrets.
    run(process.execPath, [join(__dirname, 'scripts/check-pdf-isolation.js')], {
      env: { PDF_ISOLATION: 'strict' }, stdio: 'inherit', timeout: 60000, killSignal: 'SIGKILL',
    });
  }
}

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
const file = /^\/(?:images\/[A-Za-z0-9_-]+\.webp|favicon\.svg|appearance\.js|(?:font|component)-licenses\.txt)$/;
const page = /^\/(?:index\.html|[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/?)?$/i;
const renderHost = 'hireonyx-public.onrender.com';
// Each build accepts bookmarks from its predecessors only, including on rollback.
const previousHosts = new Map([
  ['https://jobs.vellnorth.com', [renderHost]],
  ['https://hireonyx.vellnorth.com', [renderHost, 'jobs.vellnorth.com']],
]);
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
  "img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'; frame-ancestors 'none'";

// The HTML can survive a partial artifact copy or a change to the pairing
// settings between build and launch. Check the actual local files before
// declaring the service ready. Never fetch or execute an asset to check it.
function checkPublicFiles(dist, index, initialSetup) {
  checkPublicBundle([{ type: 'asset', fileName: 'index.html', source: index }], initialSetup);
  if (!index.includes('<div id="root"></div>') ||
      !/<script\b[^>]*\btype="module"[^>]*\bsrc="\/assets\/[\w-]+\.js"/.test(index)) {
    throw new Error('Public build has no application entry point.');
  }
  const required = new Set();
  for (const [, path] of index.matchAll(/<(?:link|script)\b[^>]*\b(?:src|href)="([^"]+)"/g)) {
    if (!asset.test(path) && !file.test(path)) throw new Error('Unsupported public build asset.');
    required.add(path);
  }
  let pairing = false;
  for (const fileName of readdirSync(join(dist, 'assets'))) {
    if (!/^[\w-]+\.js$/.test(fileName)) continue;
    const code = readFileSync(join(dist, 'assets', fileName), 'utf8');
    checkPublicBundle([{ type: 'chunk', fileName, code }], initialSetup);
    if (code.includes('/api/admin/setup')) pairing = true;
    // Vite's lazy dependency list includes the admin JS and CSS, which
    // aren't linked in index.html. Only match complete local asset names.
    for (const [, name] of code.matchAll(/["'`]assets\/([\w-]+\.(?:css|js|woff2))["'`]/g)) {
      required.add('/assets/' + name);
    }
  }
  if (initialSetup && !pairing) throw new Error('Rebuild the public UI for reviewer pairing.');
  for (const path of required) {
    const item = statSync(join(dist, path), { throwIfNoEntry: false });
    if (!item?.isFile() || item.size === 0) throw new Error('Missing or empty public build asset.');
  }
}

function publicFrontend(env, dist = join(__dirname, '../frontend/dist')) {
  const origin = configureOrigin(env);
  const host = new URL(origin).host;
  // Only the existing public service can forward old bookmarks after cutover.
  // Keep the API, sessions, mail and CORS pinned to the one canonical origin.
  const bookmarkHosts = env.RENDER_EXTERNAL_URL === 'https://' + renderHost
    ? previousHosts.get(origin) : undefined;
  if (readFileSync(join(dist, '.hireonyx-origin'), 'utf8').trim() !== origin) {
    throw new Error('Build the public UI for this exact origin.');
  }
  const index = readFileSync(join(dist, 'index.html'), 'utf8');
  checkPublicFiles(dist, index, Boolean(env.REGISTRATION_REVIEWER_EMAIL?.trim() && env.INITIAL_REVIEWER_ID?.trim()));
  // Encode the small, checked set of immutable scripts and styles once per
  // release process. Never compress a credentialed response or an upload.
  const compressed = new Map();
  for (const name of readdirSync(join(dist, 'assets'))) {
    const path = '/assets/' + name;
    if (!asset.test(path) || !/\.(?:js|css)$/.test(name)) continue;
    const bytes = readFileSync(join(dist, path));
    if (bytes.length < 1024) continue;
    const encoded = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });
    if (encoded.length < bytes.length) compressed.set(path, encoded);
  }
  const startupWorker = readFileSync(join(__dirname, 'src/services/publicStartup.js'), 'utf8');
  const files = express.static(dist, {
    index: false, dotfiles: 'deny', redirect: false,
    setHeaders(res) {
      if (res.req.path === '/appearance.js') {
        res.set('Cache-Control', 'no-cache');
        return;
      }
      res.set('Cache-Control', asset.test(res.req.path)
        ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
    },
  });
  return (req, res, next) => {
    if (/^\/api(?:\/|$)/i.test(req.path)) return next();
    const requested = req.get('Host')?.toLowerCase();
    if (requested !== host) {
      if (bookmarkHosts?.includes(requested) &&
          (req.method === 'GET' || req.method === 'HEAD') && page.test(req.path) &&
          !/^\/(?:assets|images)(?:\/|$)/i.test(req.path) && req.accepts('html')) {
        // Keep paths and search parameters, never derive the target host from the request.
        const query = req.originalUrl.indexOf('?');
        return res.status(302).location(origin + req.path + (query < 0 ? '' : req.originalUrl.slice(query))).end();
      }
      return res.status(421).end();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    res.set('Content-Security-Policy', csp);
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.path === '/hireonyx-startup.js') {
      return res.set('Cache-Control', 'no-store').type('js').send(startupWorker);
    }
    if (compressed.has(req.path)) {
      res.vary('Accept-Encoding');
      if (!req.get('Range') && req.acceptsEncodings('br', 'identity') === 'br') {
        return res.set('Cache-Control', 'public, max-age=31536000, immutable')
          .set('Content-Encoding', 'br').type(req.path.endsWith('.js') ? 'js' : 'css')
          .send(compressed.get(req.path));
      }
    }
    if (asset.test(req.path) || file.test(req.path)) return files(req, res, next);
    if (!page.test(req.path) || /^\/(?:assets|images)(?:\/|$)/i.test(req.path) || !req.accepts('html')) return next();
    return res.type('html').send(index);
  };
}

if (require.main === module) {
  (async () => {
    require('dotenv').config({ quiet: true });
    const checkOnly = process.argv[2] === '--check';
    if (process.argv.length !== (checkOnly ? 3 : 2)) throw new Error('Unknown public service command.');
    configureResumeKey(process.env);
    const frontend = publicFrontend(process.env);
    const { checkPublicSettings, checkPublicData } = require('./src/db/check-production');
    const { REGISTRATION_REVIEWER_EMAIL: bootstrap, ...settings } = process.env;
    checkPublicSettings(settings);
    publicRuntime(process.env, checkOnly);
    const { createApp, start } = require('./server');
    const app = createApp({ frontend });
    if (checkOnly) {
      // Run once before deployment, never on each cold start. This command
      // must not serve traffic, trigger notifications or enroll a reviewer.
      const pool = require('./src/db/pool');
      const { waitForRuntime, checkBucket } = require('./src/db/check-hosting');
      try {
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
        await Promise.all([pool.end(), app.locals.closeServices()]);
      }
    } else {
      // Keep external opportunities out of invited staging and reviewer setup.
      if (bootstrap === undefined) app.locals.employerJobs = require('./src/services/employerJobs').employerJobs;
      await start(app);
    }
  })().catch(() => {
    console.error('Public startup failed. Check the command, public build, strict PDF host, alert mailbox, production settings, database and grants.');
    process.exitCode = 1;
  });
}

module.exports = { configureOrigin, configureResumeKey, publicFrontend, publicRuntime };
