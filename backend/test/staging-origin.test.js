const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { randomBytes, randomUUID } = require('node:crypto');

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgres://api@127.0.0.1/unused_test';
const { createApp, start } = require('../server');
const primary = 'https://app.example.test';
const alias = 'https://jobs.example.test';

function configure(t, invited) {
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = {
    NODE_ENV: 'production', DATABASE_URL: original.DATABASE_URL, FRONTEND_URL: primary,
    JWT_SECRET: randomBytes(32).toString('hex'), RESUME_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    EMAIL_PROVIDER: 'resend', RESEND_FROM: 'sender@example.test', RESEND_API_KEY: 're_fictional',
  };
  if (invited) Object.assign(process.env, {
    STAGING_EMAIL_TO: 'owner@example.test', RESEND_FROM: 'onboarding@resend.dev',
    STAGING_TEST_USERS: JSON.stringify({ recruiter: randomUUID(), candidate: randomUUID() }),
    STAGING_FRONTEND_URL: alias + '/',
  });
  t.mock.method(require('../src/services/resumeBucket'), 'createResumeBucket', () => ({}));
  t.mock.method(require('../src/db/check-hosting'), 'waitForRuntime', async () => {});
  t.mock.method(require('../src/services/notifications'), 'startNotifications', () => () => {});
}

async function listen(t) {
  const app = createApp();
  const bind = app.listen.bind(app);
  t.mock.method(app, 'listen', () => bind(0, '127.0.0.1'));
  const server = await start(app);
  t.after(() => server.close());
  return async (origin, method = 'GET') => {
    const headers = { Origin: origin };
    if (method === 'OPTIONS') {
      headers['Access-Control-Request-Method'] = 'POST';
      headers['Access-Control-Request-Headers'] = 'Authorization, Content-Type, X-Admin-Session';
    }
    const req = http.request({ host: '127.0.0.1', port: server.address().port, agent: false, method, headers,
      path: method === 'OPTIONS' ? '/api/auth/login' : '/api/health' });
    req.end();
    const [res] = await once(req, 'response');
    res.resume();
    return { status: res.statusCode, origin: res.headers['access-control-allow-origin'] };
  };
}

test('invited staging permits both exact web origins on reads and preflights', async t => {
  configure(t, true);
  const request = await listen(t);
  for (const origin of [primary, alias]) {
    assert.deepEqual(await request(origin), { status: 200, origin });
    assert.deepEqual(await request(origin, 'OPTIONS'), { status: 204, origin });
  }
  for (const origin of ['null', 'http://jobs.example.test', alias + ':8443', alias + '.example.test',
    'https://child.jobs.example.test', 'https://example.test', 'http://localhost:5173']) {
    for (const method of ['GET', 'OPTIONS']) {
      assert.deepEqual(await request(origin, method), { status: 403, origin: undefined });
    }
  }
});

test('public deployments keep a single web origin and reject a staging alias', async t => {
  configure(t, false);
  const request = await listen(t);
  assert.deepEqual(await request(primary), { status: 200, origin: primary });
  assert.deepEqual(await request(alias), { status: 403, origin: undefined });
  process.env.STAGING_FRONTEND_URL = alias;
  assert.throws(createApp, /invited staging/);
  process.env.STAGING_EMAIL_TO = 'owner@example.test';
  assert.throws(createApp, /invited staging/);
});

test('invalid or ambiguous staging origins fail at startup', t => {
  configure(t, true);
  for (const value of ['', '*', 'https://*.example.test', 'https://one,two.test', primary + '/',
    'http://jobs.example.test', 'https://user@jobs.example.test', 'https://127.0.0.1',
    alias + '/jobs', alias + '?q=1', alias + '#jobs', alias + ',https://another.test']) {
    process.env.STAGING_FRONTEND_URL = value;
    assert.throws(createApp, /frontend origin|STAGING_FRONTEND_URL/);
  }
  process.env.STAGING_FRONTEND_URL = alias;
  delete process.env.FRONTEND_URL;
  assert.throws(createApp, /Set FRONTEND_URL/);
});
