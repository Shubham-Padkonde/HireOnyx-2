const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes, randomUUID } = require('node:crypto');
const { request } = require('node:http');
const { text } = require('node:stream/consumers');
const express = require('express');

// No inherited deployment settings, database connections or provider calls.
process.env = {
  NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT,
  NODE_ENV: 'test', DATABASE_URL: 'postgres://api@127.0.0.1/unused_test',
  JWT_SECRET: randomBytes(32).toString('hex'), RESUME_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
};
const { createApp } = require('../server');
const { applicationLimit } = require('../src/middleware/limits');

async function listen(t, app = createApp()) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return async (method, path, headers = {}, body) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, method, path, agent: false, headers });
    const pending = once(req, 'response');
    req.end(body);
    const [res] = await pending;
    return { status: res.statusCode, headers: res.headers, body: await text(res) };
  };
}

test('API responses retain defensive headers and safe JSON errors across request failures', async t => {
  const call = await listen(t);
  const json = { 'Content-Type': 'application/json; charset=utf-8' };
  for (const [status, response] of [
    [200, await call('GET', '/api/health')],
    [400, await call('POST', '/api/auth/login', json, '{"fictional":')],
    [401, await call('POST', '/api/email/request')],
    [403, await call('GET', '/api/health', { Origin: 'https://fictional.example.test' })],
    [404, await call('PUT', '/api/jobs')],
    [413, await call('PATCH', '/api/jobs/example', json, JSON.stringify({ item: 'x'.repeat(256 * 1024) }))],
    [415, await call('POST', '/api/email/request', { 'Content-Type': 'text/plain' }, 'fictional')],
  ]) {
    assert.equal(response.status, status);
    const { headers } = response;
    assert.equal(headers['cache-control'], 'no-store');
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['referrer-policy'], 'no-referrer');
    assert.equal(headers['x-powered-by'], undefined);
    assert.equal(headers.etag, undefined);
    assert.match(headers['content-type'], /^application\/json; charset=utf-8$/i);
    const data = JSON.parse(response.body);
    if (status !== 200) {
      assert.deepEqual(Object.keys(data).sort(), ['error', 'success']);
      assert.equal(data.success, false);
      assert.doesNotMatch(data.error, /fictional|stack|xxx/i);
    }
  }
});

test('health identifies a ready Render build without reflecting malformed configuration', async t => {
  const original = process.env;
  t.after(() => { process.env = original; });
  const commit = '0123456789abcdef'.repeat(2) + '12345678';
  process.env = { ...original, RENDER_GIT_COMMIT: commit };
  const app = createApp();
  const call = await listen(t, app);
  const health = () => call('GET', '/api/health');

  app.locals.ready = false;
  const starting = await health();
  assert.equal(starting.status, 503);
  assert.equal(Object.hasOwn(JSON.parse(starting.body), 'release'), false);
  app.locals.ready = true;
  const ready = await health();
  assert.equal(ready.status, 200);
  assert.equal(ready.headers['cache-control'], 'no-store');
  assert.equal(JSON.parse(ready.body).release, commit);

  for (const value of [commit.slice(0, 12), 'g'.repeat(40), commit + '-private', ' ' + commit, '']) {
    process.env.RENDER_GIT_COMMIT = value;
    assert.deepEqual(Object.keys(JSON.parse((await health()).body)).sort(), ['status', 'timestamp']);
  }
  delete process.env.RENDER_GIT_COMMIT;
  assert.deepEqual(Object.keys(JSON.parse((await health()).body)).sort(), ['status', 'timestamp']);

  process.env.RENDER_GIT_COMMIT = commit;
  process.env.STAGING_TEST_USERS = JSON.stringify({ recruiter: randomUUID(), candidate: randomUUID() });
  assert.equal(JSON.parse((await health()).body).release, commit.slice(0, 12));
});

test('CORS and HEAD stay available, including preflight for authenticated edits', async t => {
  const call = await listen(t);
  const Origin = 'http://localhost:5173';
  const head = await call('HEAD', '/api/health', { Origin });
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  const preflight = await call('OPTIONS', '/api/jobs', {
    Origin, 'Access-Control-Request-Method': 'PATCH',
    'Access-Control-Request-Headers': 'Authorization, Content-Type, X-Admin-Session',
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], Origin);
  assert.deepEqual(preflight.headers['access-control-allow-methods'].split(',').sort(),
    ['DELETE', 'GET', 'HEAD', 'PATCH', 'POST']);
});

test('only PDF routes accept multipart and optional bodies cannot silently change format', async t => {
  const call = await listen(t);
  const multipart = { 'Content-Type': 'multipart/form-data; boundary=sample' };
  for (const path of ['/api/applications/', '/api/ai/parse-resume', '/api/applications?source=test']) {
    // Valid media routing still requires authentication before reading a PDF.
    assert.equal((await call('POST', path, multipart, '--sample--')).status, 401);
    assert.equal((await call('POST', path, { ...multipart, 'Content-Encoding': 'gzip' }, 'sample')).status, 415);
  }
  assert.equal((await call('PATCH', '/api/applications', multipart, '--sample--')).status, 415);
  assert.equal((await call('POST', '/api/email/request', multipart, '--sample--')).status, 415);
  assert.equal((await call('POST', '/api/email/request', {}, 'sample')).status, 415);
  assert.equal((await call('POST', '/api/email/request', { 'Transfer-Encoding': 'chunked' }, 'sample')).status, 415);
  assert.equal((await call('POST', '/api/email/request', { 'Content-Type': 'application/json' }, '{}')).status, 401);
  assert.equal((await call('DELETE', '/api/submissions/example', { 'Content-Type': 'application/json' }, '{}')).status, 400);
});

test('application quota uses account identity, supplies a retry interval and omits identifiers', async t => {
  const app = express();
  let account = randomUUID();
  app.post('/', (req, res, next) => { req.user = { id: account }; next(); },
    applicationLimit, (req, res) => res.sendStatus(204));
  const call = await listen(t, app);
  for (let n = 0; n < 20; n++) assert.equal((await call('POST', '/')).status, 204);
  const blocked = await call('POST', '/');
  assert.equal(blocked.status, 429);
  assert.equal(JSON.parse(blocked.body).success, false);
  assert.match(blocked.headers.ratelimit, /\br=0\b/);
  assert.match(blocked.headers['ratelimit-policy'], /\bq=20\b/);
  assert.equal(blocked.headers['x-ratelimit-limit'], undefined);
  assert.ok(Number(blocked.headers['retry-after']) > 0);
  assert.equal(JSON.stringify(blocked).includes(account), false);
  account = randomUUID();
  assert.equal((await call('POST', '/')).status, 204);
});

test('readiness checks and normal routes enforce independent local request budgets', async t => {
  const call = await listen(t);
  for (let n = 0; n < 180; n++) assert.equal((await call('GET', '/api/health')).status, 200);
  assert.equal((await call('GET', '/api/health')).status, 429);
  for (let n = 0; n < 240; n++) assert.equal((await call('GET', '/api/unknown')).status, 404);
  assert.equal((await call('GET', '/api/unknown')).status, 429);
});
