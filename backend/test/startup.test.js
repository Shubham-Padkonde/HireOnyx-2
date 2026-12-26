const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { EventEmitter, once } = require('node:events');
const http = require('node:http');
const { json, text } = require('node:stream/consumers');

// No .env, inherited credentials, network database or real providers.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgres://api@127.0.0.1/unused_test';
const { createApp, start } = require('../server');
const { waitForRuntime } = require('../src/db/check-hosting');
const pool = require('../src/db/pool');
const granted = { rows: [{ ready: true }] };

function launch(t, query, frontend) {
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = {
    DATABASE_URL: env.DATABASE_URL, NODE_ENV: 'production', FRONTEND_URL: 'https://app.example.test',
    JWT_SECRET: randomBytes(32).toString('hex'), RESUME_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_fictional', RESEND_FROM: 'sender@example.test',
  };
  t.mock.method(require('../src/services/resumeBucket'), 'createResumeBucket', () => ({}));
  const checks = t.mock.method(pool, 'query', query);
  const stop = t.mock.fn();
  const workers = t.mock.method(require('../src/services/notifications'), 'startNotifications', () => stop);
  const app = createApp({ frontend });
  const listen = app.listen.bind(app);
  const binding = t.mock.method(app, 'listen', () => listen(0, '127.0.0.1'));
  const signals = new EventEmitter();
  const ready = start(app, signals);
  const server = binding.mock.calls[0].result;
  t.after(() => {
    if (server.listening) server.close();
  });
  return { server, ready, workers, checks, stop, app, signals };
}

test('a failed bind releases resources even before a listening socket exists', async t => {
  const busy = http.createServer().listen(0, '127.0.0.1');
  t.after(() => busy.close());
  await once(busy, 'listening');
  for (const [port, code] of [[busy.address().port, 'EADDRINUSE'], [-1, 'ERR_SOCKET_BAD_PORT']]) {
    const signals = new EventEmitter();
    const closeServices = t.mock.fn(async () => {});
    const app = {
      locals: { ready: true, closeServices },
      listen: () => http.createServer().listen(port, '127.0.0.1'),
    };
    await assert.rejects(start(app, signals), { code });
    assert.equal(closeServices.mock.callCount(), 1);
    assert.equal(app.locals.ready, false);
    assert.equal(app.locals.startupPages, undefined);
    assert.equal(signals.listenerCount('SIGTERM'), 0);
  }
});

test('a shutdown during cold startup cannot reopen the service or start queue workers', async t => {
  const check = Promise.withResolvers();
  const { server, ready, workers, app, signals } = launch(t, () => check.promise);
  await once(server, 'listening');
  const closed = once(server, 'close');
  signals.emit('SIGTERM');
  await closed;
  check.resolve(granted);
  await ready;
  assert.equal(server.listening, false);
  assert.equal(app.locals.ready, false);
  assert.equal(workers.mock.callCount(), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
});

test('a Render shutdown stops new work, finishes a pending response and detaches exactly once', async t => {
  const pending = Promise.withResolvers();
  const { server, ready, stop, app, signals } = launch(t, async () => granted, (req, res) => pending.resolve(res));
  await ready;
  const request = http.get({ host: '127.0.0.1', port: server.address().port, path: '/', agent: false });
  const reply = once(request, 'response');
  const res = await pending.promise;
  const closed = once(server, 'close');
  signals.emit('SIGTERM');
  signals.emit('SIGTERM');
  assert.equal(app.locals.ready, false);
  assert.equal(server.listening, false);
  assert.equal(stop.mock.callCount(), 1);
  res.json({ complete: true });
  const [response] = await reply;
  assert.equal(response.statusCode, 200);
  assert.deepEqual(await json(response), { complete: true });
  await closed;
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
});

test('a stalled response is closed at the 25 second shutdown deadline', async t => {
  const pending = Promise.withResolvers();
  const { server, ready, signals } = launch(t, async () => granted, (req, res) => pending.resolve(res));
  await ready;
  const request = http.get({ host: '127.0.0.1', port: server.address().port, path: '/', agent: false });
  const failed = once(request, 'error');
  const response = await pending.promise;
  t.after(() => response.destroy());
  const closed = once(server, 'close');
  const warn = t.mock.method(console, 'warn', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  signals.emit('SIGTERM');
  t.mock.timers.tick(24_999);
  assert.equal(response.socket.destroyed, false);
  t.mock.timers.tick(1);
  await closed;
  assert.equal((await failed)[0].code, 'ECONNRESET');
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
});

test('cold startup binds early but refuses health, reads and writes until the grant check passes', async t => {
  const { promise, resolve } = Promise.withResolvers();
  const { server, ready, workers, checks, stop } = launch(t, () => promise);
  await once(server, 'listening');
  async function request(path, { method, headers, body } = {}) {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/' + path,
      method, headers, agent: false });
    req.end(body);
    const [res] = await once(req, 'response');
    return { status: res.statusCode, headers: res.headers, body: await json(res) };
  }
  const headers = { Origin: process.env.FRONTEND_URL, 'Content-Type': 'application/json' };
  assert.equal((await request('health', { headers: { Origin: 'https://other.example.test' } })).status, 403);
  for (const path of ['health', 'jobs', 'auth/login']) {
    const response = await request(path, path === 'auth/login' ? { method: 'POST', headers, body: '{' } : { headers });
    assert.equal(response.status, 503);
    assert.equal(response.headers['retry-after'], '2');
    assert.equal(response.headers['access-control-allow-origin'], headers.Origin);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.body.status, 'starting');
  }
  assert.equal(checks.mock.callCount(), 1);
  assert.equal(workers.mock.callCount(), 0);
  resolve(granted);
  await ready;
  const health = await request('health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');
  assert.equal(workers.mock.callCount(), 1);
  assert.equal(checks.mock.callCount(), 1, 'health must not keep the database awake');
  server.close();
  await once(server, 'close');
  assert.equal(stop.mock.callCount(), 1);
});

test('invalid runtime grants close the listener without retries or background work', async t => {
  const { server, ready, workers, checks } = launch(t, async () => ({ rows: [{ ready: false }] }));
  await assert.rejects(ready, /restricted API login/);
  assert.equal(server.listening, false);
  assert.equal(checks.mock.callCount(), 1);
  assert.equal(workers.mock.callCount(), 0);
});

test('startup rechecks transient connection failures only and limits delays and log content', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const delays = [];
  const pause = ms => delays.push(ms);
  const outcomes = [
    Object.assign(new Error('private details'), { code: '57P03' }),
    new Error('Connection terminated due to connection timeout'),
    granted,
  ];
  await waitForRuntime({ async query(sql) {
    assert.equal(sql.query_timeout, 10_000);
    const next = outcomes.shift();
    if (next instanceof Error) throw next;
    return next;
  } }, pause);
  assert.equal(outcomes.length, 0);
  assert.deepEqual(delays, [1000, 3000]);
  assert.equal(warn.mock.callCount(), 2);
  for (const { arguments: args } of warn.mock.calls) assert.doesNotMatch(JSON.stringify(args), /private details/);
  for (const code of ['ECONNRESET', '28P01', '42501', '42P01', 'CERT_HAS_EXPIRED', undefined]) {
    const unavailable = Object.assign(new Error('unavailable'), { code });
    const query = t.mock.fn(async () => { throw unavailable; });
    await assert.rejects(waitForRuntime({ query }, pause), unavailable);
    assert.equal(query.mock.callCount(), code === 'ECONNRESET' ? 3 : 1);
  }
});

function navigate(server, path, options = {}) {
  const req = http.request({ host: '127.0.0.1', port: server.address().port, path,
    method: options.method || 'GET', agent: false, headers: {
      'Sec-Fetch-Dest': 'document', Accept: 'text/html', ...options.headers,
    } });
  const response = once(req, 'response').then(([res]) => res);
  req.end();
  return { req, response };
}

test('a public document can wait for preflight while API calls, writes and files still fail closed', async t => {
  const check = Promise.withResolvers();
  const serve = t.mock.fn((req, res) => res.json({ path: req.originalUrl }));
  const { server, ready, app } = launch(t, () => check.promise, serve);
  await once(server, 'listening');
  const arrived = once(server, 'request');
  const page = navigate(server, '/jobs?location=Pune');
  await arrived;
  assert.equal(app.locals.startupPages.size, 1);
  for (const [path, opts] of [['/api/health'], ['/API/jobs'], ['/assets/main.js'], ['/jobs', { method: 'POST' }],
    ['/login', { headers: { Authorization: 'Bearer fictional' } }], ['/', { headers: { 'Sec-Fetch-Dest': 'empty' } }]]) {
    const rejected = await navigate(server, path, opts).response;
    assert.equal(rejected.statusCode, 503);
    assert.equal(rejected.headers['retry-after'], '2');
    rejected.resume();
  }
  assert.equal(serve.mock.callCount(), 0);
  check.resolve(granted);
  await ready;
  const res = await page.response;
  assert.equal(res.statusCode, 200);
  assert.deepEqual(await json(res), { path: '/jobs?location=Pune' });
  assert.equal(app.locals.startupPages, undefined);
  assert.equal(serve.mock.callCount(), 1);
});

test('a pending navigation times out without serving an unverified app or replaying after startup', async t => {
  const check = Promise.withResolvers();
  const serve = t.mock.fn((req, res) => res.end());
  const { server, ready, app } = launch(t, () => check.promise, serve);
  await once(server, 'listening');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const arrived = once(server, 'request');
  const page = navigate(server, '/');
  await arrived;
  t.mock.timers.tick(11_999);
  assert.equal(app.locals.startupPages.size, 1);
  t.mock.timers.tick(1);
  const res = await page.response;
  assert.equal(res.statusCode, 503);
  assert.equal(res.headers['cache-control'], 'no-store');
  res.resume();
  assert.equal(app.locals.startupPages.size, 0);
  check.resolve(granted);
  await ready;
  assert.equal(serve.mock.callCount(), 0);
});

test('only canonical discovery pages can show the startup document on a preflight timeout', async t => {
  const check = Promise.withResolvers();
  const { server, ready } = launch(t, () => check.promise, (req, res) => res.end());
  await once(server, 'listening');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [path, host, fallback] of [
    ['/jobs?location=Pune', 'app.example.test', true], ['/locations/pune', 'app.example.test', true],
    ['/jobs', 'alias.example.test', false], ['/login', 'app.example.test', false],
    ['/admin/jobs', 'app.example.test', false], ['/recruiter', 'app.example.test', false],
  ]) {
    const arrived = once(server, 'request');
    const page = navigate(server, path, { headers: { Host: host } });
    await arrived;
    t.mock.timers.tick(12_000);
    const res = await page.response;
    assert.equal(res.statusCode, 503);
    assert.equal(res.headers['cache-control'], 'no-store');
    if (!fallback) {
      assert.equal((await json(res)).status, 'starting');
      continue;
    }
    assert.match(res.headers['content-type'], /^text\/html/);
    const html = await text(res);
    const nonce = html.match(/<script nonce="([a-f0-9]{32})">/)[1];
    assert.ok(res.headers['content-security-policy'].includes("script-src 'nonce-" + nonce + "'"));
    assert.match(html, /Connecting to the job board/);
    assert.doesNotMatch(html, /pune|user|cookie|localStorage/i);
  }
  check.resolve(granted);
  await ready;
});

test('a closed browser leaves the startup queue and shutdown releases any remaining pages', async t => {
  const check = Promise.withResolvers();
  const serve = t.mock.fn((req, res) => res.end());
  const { server, ready, app, signals } = launch(t, () => check.promise, serve);
  await once(server, 'listening');
  const arrived = once(server, 'request');
  const first = navigate(server, '/login');
  const [, response] = await arrived;
  const closed = once(response, 'close');
  const rejected = assert.rejects(first.response, { code: 'ECONNRESET' });
  first.req.destroy();
  await Promise.all([rejected, closed]);
  assert.equal(app.locals.startupPages.size, 0);
  const next = once(server, 'request');
  const second = navigate(server, '/jobs');
  await next;
  const stopped = once(server, 'close');
  signals.emit('SIGTERM');
  const res = await second.response;
  assert.equal(res.statusCode, 503);
  res.resume();
  await stopped;
  check.resolve(granted);
  await ready;
  assert.equal(serve.mock.callCount(), 0);
});
