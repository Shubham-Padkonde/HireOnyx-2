const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { request } = require('node:http');
const { text } = require('node:stream/consumers');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { configureOrigin, configureResumeKey, publicFrontend } = require('../serve-public');

const origin = 'https://public.example.org';
const settings = () => ({ NODE_ENV: 'production', RENDER_EXTERNAL_URL: origin });
const index = '<!doctype html><script src="/appearance.js"></script>' +
  '<script type="module" crossorigin src="/assets/index-Ab1_cd.js"></script><div id="root"></div>';
function fixture(t) {
  const dist = mkdtempSync(join(tmpdir(), 'hireonyx-web-'));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  mkdirSync(join(dist, 'assets'));
  mkdirSync(join(dist, 'images'));
  for (const [path, data] of Object.entries({
    '.hireonyx-origin': origin, 'index.html': index, 'assets/index-Ab1_cd.js': 'const x=1',
    'assets/index-Ab1_cd.js.map': '{}', 'images/team.webp': 'picture', 'font-licenses.txt': 'license',
    'component-licenses.txt': 'components', 'appearance.js': '/* initial theme */', 'private.js': 'private',
    'favicon.svg': '<svg/>', 'vercel.json': '{}', 'assets/data.json': '{}', '.env': 'private',
  })) writeFileSync(join(dist, path), data);
  return dist;
}

test('public startup pins the canonical frontend and mail origin and refuses invited or mismatched builds', t => {
  const env = settings();
  assert.equal(configureOrigin(env), origin);
  assert.equal(env.FRONTEND_URL, origin);
  const custom = { ...env, FRONTEND_URL: 'https://other.example.org' };
  assert.equal(configureOrigin(custom), custom.FRONTEND_URL);
  for (const bad of [
    { NODE_ENV: 'test' }, { STAGING_ADMIN_ID: '' }, { VITE_STAGING_ACCESS: 'false' },
    { FRONTEND_URL: 'http://public.example.org' }, { FRONTEND_URL: 'https://hireonyx-staging.onrender.com' },
    { FRONTEND_URL: 'https://public.example.org/path' }, { VITE_BACKEND_URL: 'https://other.example.org' },
    { RENDER_EXTERNAL_URL: undefined },
  ]) assert.throws(() => configureOrigin({ ...settings(), ...bad }));
  const dist = fixture(t);
  assert.throws(() => publicFrontend(custom, dist), /exact origin/);
  writeFileSync(join(dist, 'index.html'), '<aside>Invited testers only</aside>');
  assert.throws(() => publicFrontend(env, dist), /Staging-only/);
});

test('public startup detects incomplete entry points and missing lazy assets before serving', t => {
  const dist = fixture(t);
  const verify = () => publicFrontend(settings(), dist);
  verify();
  writeFileSync(join(dist, 'index.html'), '<div id="root"></div>');
  assert.throws(verify, /entry point/);
  writeFileSync(join(dist, 'index.html'), index.replace('/appearance.js', 'https://other.example.org/appearance.js'));
  assert.throws(verify, /Unsupported public build asset/);
  writeFileSync(join(dist, 'index.html'), index);
  const entry = join(dist, 'assets/index-Ab1_cd.js');
  rmSync(entry);
  assert.throws(verify, /Missing or empty/);
  writeFileSync(entry, '');
  assert.throws(verify, /Missing or empty/);
  writeFileSync(entry, 'const deps = ["assets/Admin-A1.js", "assets/Admin-A2.css"]');
  assert.throws(verify, /Missing or empty/);
  writeFileSync(join(dist, 'assets/Admin-A1.js'), 'const admin = true');
  assert.throws(verify, /Missing or empty/);
  writeFileSync(join(dist, 'assets/Admin-A2.css'), '.admin { color: blue }');
  verify();
});

test('a public release requires the correct reviewer pairing build and checks lazy chunks', t => {
  const dist = fixture(t);
  const restricted = { ...settings(), REGISTRATION_REVIEWER_EMAIL: 'operator@company.org' };
  const pairing = { ...restricted, INITIAL_REVIEWER_ID: 'fixture' };
  publicFrontend(restricted, dist);
  assert.throws(() => publicFrontend(pairing, dist), /Rebuild.*pairing/);
  const admin = join(dist, 'assets/Admin-A1.js');
  writeFileSync(admin, 'const endpoint = "/api/admin/setup"');
  publicFrontend(pairing, dist);
  for (const env of [settings(), restricted, { ...settings(), INITIAL_REVIEWER_ID: pairing.INITIAL_REVIEWER_ID }]) {
    assert.throws(() => publicFrontend(env, dist), /Reviewer setup content/);
  }
  writeFileSync(admin, 'const endpoint = "/api/admin/enrollment"');
  assert.throws(() => publicFrontend(pairing, dist), /Staging-only/);
});

test('operator checks normalize the Render service origin and generated key exactly once', t => {
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = { NODE_ENV: 'test', DATABASE_URL: 'postgres://api@127.0.0.1/unused_test' };
  const { configureCheckEnvironment } = require('../src/db/check-hosting');
  const key = randomBytes(32);
  const env = { ...settings(), RESUME_KEY_BASE64: key.toString('base64') };
  assert.throws(() => configureCheckEnvironment({ ...env, STAGING_TEST_USERS: '{}' }), /production/);
  assert.throws(() => configureCheckEnvironment({ ...env, RESUME_ENCRYPTION_KEY: '' }), /only one/);
  configureCheckEnvironment(env);
  configureCheckEnvironment(env);
  assert.equal(env.FRONTEND_URL, origin);
  assert.equal(env.RESUME_KEY_BASE64, undefined);
  assert.ok(env.RESUME_ENCRYPTION_KEY === key.toString('hex'));
  const split = { ...settings(), FRONTEND_URL: 'https://app.company.org', STAGING_EMAIL_TO: 'test@company.org' };
  configureCheckEnvironment(Object.freeze(split));
});

test('generated key conversion preserves the normal hex contract and rejects ambiguity or shared keys', () => {
  const bytes = randomBytes(32);
  const encoded = bytes.toString('base64');
  const hex = bytes.toString('hex');
  const env = { RESUME_KEY_BASE64: encoded, JWT_SECRET: randomBytes(32).toString('base64') };
  configureResumeKey(env);
  assert.ok(env.RESUME_ENCRYPTION_KEY === hex);
  assert.equal(env.RESUME_KEY_BASE64, undefined);
  configureResumeKey(env);
  assert.ok(env.RESUME_ENCRYPTION_KEY === hex);
  const badPadding = encoded.slice(0, -2) + 'B=';
  for (const invalid of ['', encoded + '\n', encoded.slice(0, -1), encoded + '=', badPadding,
    randomBytes(31).toString('base64'), randomBytes(33).toString('base64')]) {
    assert.throws(() => configureResumeKey({ RESUME_KEY_BASE64: invalid }), /base64/);
  }
  assert.throws(() => configureResumeKey({ RESUME_KEY_BASE64: encoded, RESUME_ENCRYPTION_KEY: '' }), /only one/);
  for (const secret of [encoded, hex, hex.toUpperCase()]) {
    assert.throws(() => configureResumeKey({ RESUME_KEY_BASE64: encoded, JWT_SECRET: secret }), /separate/);
    assert.throws(() => configureResumeKey({ RESUME_ENCRYPTION_KEY: hex, JWT_SECRET: secret }), /separate/);
  }
});

test('single deployment serves public HTML and limited built assets, leaving API and startup guards intact', async t => {
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = { NODE_ENV: 'test', JWT_SECRET: randomBytes(32).toString('hex'),
    RESUME_ENCRYPTION_KEY: randomBytes(32).toString('hex'), FRONTEND_URL: origin,
    DATABASE_URL: 'postgres://api@127.0.0.1/unused_test' };
  const { createApp } = require('../server');
  const app = createApp({ frontend: publicFrontend(settings(), fixture(t)) });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  async function get(path, headers = {}, method = 'GET') {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method, agent: false,
      headers: { host: 'public.example.org', accept: 'text/html', ...headers } });
    req.end();
    const [res] = await once(req, 'response');
    return { status: res.statusCode, headers: res.headers, body: await text(res) };
  }
  app.locals.ready = false;
  assert.equal((await get('/signup')).status, 503);
  app.locals.ready = true;
  for (const path of ['/', '/signup', '/admin/jobs', '/recruiter/onboarding', '/jobs/abc-123?q=hello']) {
    const res = await get(path);
    assert.equal(res.status, 200);
    assert.equal(res.body, index);
    assert.match(res.headers['content-type'], /^text\/html/);
    assert.match(res.headers['content-security-policy'], /connect-src 'self';/);
    assert.match(res.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['referrer-policy'], 'no-referrer');
    assert.match(res.headers['permissions-policy'], /camera=\(\)/);
    assert.equal(res.headers['cache-control'], 'no-store');
  }
  assert.equal((await get('/signup', {}, 'HEAD')).body, '');
  assert.equal((await get('/signup', { host: 'alias.example.org', 'x-forwarded-host': 'public.example.org' })).status, 421);
  assert.equal((await get('/signup', { origin: 'https://other.example.org' })).status, 403);
  assert.equal((await get('/signup', { accept: 'application/json' })).status, 404);
  assert.equal((await get('/signup', {}, 'POST')).status, 404);
  const script = await get('/assets/index-Ab1_cd.js');
  assert.equal(script.body, 'const x=1');
  assert.match(script.headers['cache-control'], /immutable/);
  assert.equal((await get('/images/team.webp')).body, 'picture');
  assert.equal((await get('/font-licenses.txt')).body, 'license');
  assert.equal((await get('/component-licenses.txt')).body, 'components');
  const worker = await get('/hireonyx-startup.js');
  assert.equal(worker.status, 200);
  assert.match(worker.headers['content-type'], /javascript/);
  assert.equal(worker.headers['cache-control'], 'no-store');
  assert.match(worker.body, /ServiceWorkerGlobalScope/);
  assert.equal((await get('/hireonyx-startup.js', { host: 'alias.example.org' })).status, 421);
  assert.equal((await get('/src/services/publicStartup.js')).status, 404);
  const theme = await get('/appearance.js');
  assert.equal(theme.body, '/* initial theme */');
  assert.equal(theme.headers['cache-control'], 'no-cache');
  assert.match(theme.headers['content-type'], /javascript/);
  assert.match(theme.headers['content-security-policy'], /script-src 'self';/);
  assert.equal((await get('/private.js')).status, 404);
  assert.equal((await get('/favicon.svg')).body, '<svg/>');
  for (const path of ['/.env', '/.hireonyx-origin', '/vercel.json', '/assets/index-Ab1_cd.js.map',
    '/assets/missing.js', '/assets/data.json', '/images/unknown', '/api', '/api/missing']) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
    assert.equal(JSON.parse(res.body).success, false);
  }
  const health = await get('/api/health', { host: '127.0.0.1' });
  assert.equal(JSON.parse(health.body).status, 'ok');
  assert.equal(health.headers['cache-control'], 'no-store');
});

const renderHost = 'hireonyx-public.onrender.com';
const jobsHost = 'jobs.vellnorth.com';
const brandedHost = 'hireonyx.vellnorth.com';

async function bookmarkServer(t, canonical, service = renderHost) {
  const custom = 'https://' + canonical;
  const env = { ...settings(), FRONTEND_URL: custom, RENDER_EXTERNAL_URL: 'https://' + service };
  const dist = fixture(t);
  writeFileSync(join(dist, '.hireonyx-origin'), custom);
  const app = require('express')();
  app.use(publicFrontend(env, dist));
  app.use((req, res) => res.status(204).end());
  assert.equal(env.FRONTEND_URL, custom);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return async function visit(path, host, method = 'GET', accept = 'text/html') {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method, agent: false,
      headers: { host, accept } });
    req.end();
    const [res] = await once(req, 'response');
    return { status: res.statusCode, location: res.headers.location, body: await text(res) };
  };
}

for (const [canonical, previous] of [[jobsHost, [renderHost]], [brandedHost, [renderHost, jobsHost]]]) {
  test(`only old page bookmarks redirect to ${canonical}, preserving paths and queries`, async t => {
    const visit = await bookmarkServer(t, canonical);
    for (const path of ['/', '/login', '/jobs/role-456?city=New%20Delhi&sort=new', '/recruiter/onboarding']) {
      assert.equal((await visit(path, canonical)).body, index);
      for (const host of previous) {
        for (const method of ['GET', 'HEAD']) {
          assert.deepEqual(await visit(path, host, method), {
            status: 302, location: 'https://' + canonical + path, body: '',
          });
        }
      }
    }
    for (const host of previous) {
      assert.equal((await visit('/login', host, 'POST')).status, 421);
      assert.equal((await visit('/login', host, 'GET', 'application/json')).status, 421);
      assert.equal((await visit('/assets/index-Ab1_cd.js', host)).status, 421);
      assert.equal((await visit('/images/team', host)).status, 421);
      assert.equal((await visit('/api/health', host)).status, 204);
      assert.equal((await visit('/api/auth/login', host, 'POST')).status, 204);
      assert.equal((await visit('/login', host + '.example.org')).status, 421);
    }
    if (canonical === jobsHost) assert.equal((await visit('/login', brandedHost)).status, 421);
    const other = await bookmarkServer(t, canonical, 'other.example.org');
    for (const host of previous) assert.equal((await other('/login', host)).status, 421);
  });
}

test('an unrelated public origin cannot receive bookmarks from either production address', async t => {
  const visit = await bookmarkServer(t, 'other.example.org');
  for (const host of [renderHost, jobsHost, brandedHost]) {
    assert.equal((await visit('/login', host)).status, 421);
  }
});

test('Brotli negotiates immutable scripts and styles without changing API or HTML bytes', async t => {
  const dist = fixture(t);
  const js = '/* HireOnyx fixture */\n'.repeat(140);
  const css = '.job { display: grid }\n'.repeat(140);
  writeFileSync(join(dist, 'assets/index-Ab1_cd.js'), js);
  writeFileSync(join(dist, 'assets/card-123.css'), css);
  const app = require('express')();
  app.use(publicFrontend(settings(), dist));
  app.use((req,res) => res.json({ status:'ok' }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  async function visit(path, value) {
    const req = request({ host:'127.0.0.1', port:server.address().port, path, agent:false,
      headers:{ host:'public.example.org', 'accept-encoding':value } });
    req.end();
    const [res] = await once(req, 'response');
    return { headers:res.headers, bytes:await require('node:stream/consumers').buffer(res) };
  }
  for (const [path, original] of [['/assets/index-Ab1_cd.js', js], ['/assets/card-123.css', css]]) {
    const { headers, bytes } = await visit(path, 'gzip, br');
    assert.equal(headers['content-encoding'], 'br');
    assert.match(headers.vary, /Accept-Encoding/);
    assert.match(headers['cache-control'], /immutable/);
    assert.ok(bytes.length < original.length);
    assert.equal(require('node:zlib').brotliDecompressSync(bytes).toString(), original);
    const plain = await visit(path, 'br;q=0,identity');
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(plain.bytes.toString(), original);
    assert.match(plain.headers.vary, /Accept-Encoding/);
  }
  for (const path of ['/api/health','/login','/images/team.webp']) {
    assert.equal((await visit(path, 'br')).headers['content-encoding'], undefined);
  }
});
