const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { createServer } = require('node:net');
const { join } = require('node:path');
const { pool, signup } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');
const { applicationForm, resume } = require('./pdf-fixtures');
const { createApp } = require('../server');
const { pdfQueue } = require('../src/services/pdfQueue');

async function eventually(fn) {
  for (let i = 0; i < 100; i++) {
    const value = await fn();
    if (value) return value;
    await delay(100);
  }
  assert.fail('Timed out waiting for the local service');
}
async function redis(t) {
  // Never connect to an environment-provided Redis service.
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = String(probe.address().port);
  await new Promise(resolve => probe.close(resolve));
  const instance = spawn('redis-server', ['--bind','127.0.0.1','--port',port,
    '--save','','--appendonly','no','--databases','1'], { stdio:['ignore','pipe','inherit'] });
  t.after(() => instance.kill());
  await new Promise((resolve, reject) => {
    instance.stdout.on('data', data => {
      if (/ready to accept connections/i.test(data.toString())) resolve();
    });
    instance.on('error', reject);
    instance.on('exit', () => reject(new Error('Disposable Redis stopped.')));
  });
  return 'redis://127.0.0.1:' + port;
}

test('PDF readiness follows successful polling and renews during a claimed job', { timeout: 30000 }, async t => {
  const settings = { CACHE_NAMESPACE:'heartbeat-test', PDF_QUEUE_URL:await redis(t),
    PDF_QUEUE_KEY:randomBytes(32).toString('hex') };
  const worker = pdfQueue(settings), reader = pdfQueue(settings);
  const stop = new AbortController();
  const release = Promise.withResolvers();
  let task, denied = true, failures = 0, beats = 0, claimed = false;
  try {
    await eventually(() => worker.client.isReady && reader.client.isReady);
    const send = worker.client.sendCommand.bind(worker.client);
    // Keep SET functional while the queue consumer alone loses access.
    t.mock.method(worker.client, 'sendCommand', async (args, options) => {
      if (args[0] === 'BLPOP' && denied) {
        failures++;
        throw new Error('Polling unavailable');
      }
      if (args[0] === 'SET') beats++;
      if (args[0] === 'GET') {
        claimed = true;
        await release.promise;
      }
      return send(args, options);
    });
    t.mock.timers.enable({ apis:['setInterval'] });
    task = worker.work(stop.signal);
    await eventually(() => failures >= 2);
    t.mock.timers.tick(4000);
    assert.equal(beats, 0);
    assert.equal(await reader.ready(), false);
    denied = false;
    await eventually(() => reader.ready());

    // An expired ticket exercises the claim without processing any documents.
    await reader.client.rPush(reader.prefix + 'waiting', 'render-' + randomUUID());
    await eventually(() => claimed);
    const previous = beats;
    t.mock.timers.tick(12000);
    assert.ok(beats > previous);
    denied = true;
    const previousFailures = failures;
    release.resolve();
    await eventually(() => failures >= previousFailures + 2);
    const suspended = beats;
    t.mock.timers.tick(12000);
    assert.equal(beats, suspended);
    // Simulate TTL expiry and verify that polling recovery restores readiness.
    await reader.client.del(reader.prefix + 'ready');
    assert.equal(await reader.ready(), false);
    denied = false;
    await eventually(() => reader.ready());
  } finally {
    stop.abort();
    release.resolve();
    await task;
    worker.close();
    reader.close();
  }
});

test('two replicas share a public cache, limits, session, job, PDF worker and withdrawal', { timeout: 90000 }, async t => {
  assert.ok(process.env.TEST_DATABASE_URL, 'Set a disposable TEST_DATABASE_URL');
  const url = await redis(t);
  const settings = { CACHE_NAMESPACE:'test-' + randomBytes(8).toString('hex'),
    PDF_QUEUE_URL:url, PDF_QUEUE_KEY:randomBytes(32).toString('hex') };
  Object.assign(process.env, settings, { REDIS_URL:url, REPLICA_MODE:'shared' });
  const apps = [createApp(), createApp()];
  apps[1].locals.resumeBucket = apps[0].locals.resumeBucket;
  const origins = [];
  for (const app of apps) {
    const server = app.listen(0, '127.0.0.1');
    const { shared, pdfQueue: queue } = app.locals;
    t.after(() => { server.close(); shared.close(); queue.close(); });
    await once(server, 'listening');
    origins.push('http://127.0.0.1:' + server.address().port + '/api');
    await eventually(() => shared.client.isReady && queue.client.isReady);
  }
  const api = (replica, path, opts) => fetch(origins[replica] + path, opts);
  const queue = apps[0].locals.pdfQueue;
  const info = apps[0].locals.shared;
  assert.equal((await api(0, '/health')).status, 503);
  await assert.rejects(queue.run('render', resume), { code:'isolation' });
  const wrongKey = pdfQueue({ ...settings, PDF_QUEUE_KEY:randomBytes(32).toString('hex') });
  t.after(() => wrongKey.close());
  await eventually(() => wrongKey.client.isReady);
  await queue.client.set(queue.prefix + 'ready', '1', { EX: 12 });
  const controller = new AbortController();
  const work = assert.rejects(queue.run('render', resume, controller.signal), { code:'isolation' });
  const ticket = await eventually(() => queue.client.lIndex(queue.prefix + 'waiting', 0));
  const pending = await queue.client.get(queue.prefix + ticket);
  assert.doesNotMatch(Buffer.from(pending, 'base64').toString('latin1'), /%PDF|fictional applicant/);
  assert.ok(await queue.client.ttl(queue.prefix + ticket) > 0);
  assert.equal(await wrongKey.ready(), false);
  const waiting = Array.from({ length:7 }, () => assert.rejects(
    queue.run('render', resume, controller.signal), { code:'isolation' }));
  await eventually(async () => await queue.client.lLen(queue.prefix + 'waiting') === 8);
  await assert.rejects(queue.run('render', resume), { code:'busy' });
  controller.abort();
  await Promise.all(waiting);
  await work;
  assert.equal(await queue.client.exists(queue.prefix + ticket), 0);
  assert.equal(await queue.client.lLen(queue.prefix + 'waiting'), 0);
  await queue.client.del(queue.prefix + 'ready');
  const worker = spawn(process.execPath, [join(__dirname, '../scripts/pdf-worker.js')], {
    env:{ PATH:process.env.PATH, NODE_ENV:'production', PDF_ISOLATION:'strict', ...settings },
    stdio:['ignore','ignore','inherit'],
  });
  t.after(() => worker.kill());
  await eventually(() => queue.ready());
  assert.equal((await api(1, '/health')).status, 200);
  await assert.rejects(queue.run('render', Buffer.from('invalid')), { code:'invalid' });

  const totals = async (idx, headers = {}) => (await (await api(idx, '/jobs/locations', { headers })).json()).counts;
  assert.equal((await totals(0)).Pune, 0);
  const [cacheKey] = await eventually(async () => {
    const keys = await info.client.keys(info.prefix + 'counts:*');
    return keys.length && keys;
  });
  assert.ok(await info.client.ttl(cacheKey) > 0);
  const owner = await signup('recruiter'), reviewer = await signup(), candidate = await signup();
  await seedCompany(owner, reviewer, 'Test transit');
  const { rows:[job] } = await pool.query(
    `INSERT INTO jobs(title,company,location,type,description,requirements,recruiter_id)
     VALUES ('QA Engineer','Test transit','Pune','internship','Test rail service','React',$1) RETURNING id`,
    [owner.profile.id]);
  const { rows:[approved] } = await pool.query(
    "UPDATE jobs SET review_status='approved', reviewed_at=now(), reviewed_by=$1, revision=revision+1 WHERE id=$2 RETURNING revision",
    [reviewer.profile.id, job.id]);
  const auth = person => ({ Authorization:'Bearer ' + person.token });
  assert.equal((await totals(1)).Pune, 0); // SQL-only fixture insert did not call the API invalidator.
  await info.client.set(cacheKey, 'malformed', { EX:15 });
  assert.equal((await totals(1)).Pune, 1);
  await info.client.set(cacheKey, JSON.stringify({ Pune:99 }), { EX:15 });
  assert.equal((await totals(1)).Pune, 1);
  assert.equal((await totals(1, { 'X-HireOnyx-Fresh':'1' })).Pune, 1);
  assert.equal((await totals(1, auth(candidate))).Pune, 1);
  await info.invalidate();
  assert.equal((await totals(1)).Pune, 1);
  const parsed = await api(0, '/ai/parse-resume', { method:'POST', headers:auth(candidate), body:applicationForm({}) });
  assert.ok((await parsed.json()).profile.skills.includes('React'));
  const submit = { ...auth(candidate), 'Idempotency-Key':randomUUID() };
  const apply = idx => api(idx, '/applications', { method:'POST', headers:submit,
    body:applicationForm({ job_id:job.id, revision:approved.revision }) });
  const created = await apply(0);
  assert.equal(created.status, 200);
  const application = (await created.json()).application;
  const replay = await apply(1);
  assert.equal(replay.headers.get('Idempotency-Replayed'), 'true');
  assert.equal((await replay.json()).application.id, application.id);
  const download = idx => api(idx, '/applications/' + application.id + '/resume', { headers:auth(owner) });
  const file = await download(1);
  assert.equal(file.status, 200);
  assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0,5).toString(), '%PDF-');
  assert.equal((await api(1, '/submissions/' + application.id, { method:'DELETE', headers:auth(candidate) })).status, 200);
  assert.equal((await download(0)).status, 404);
  assert.equal((await apply(0)).status, 409);
  const previous = await info.version();
  const pause = await api(0, '/jobs/' + job.id, { method:'PATCH',
    headers:{ ...auth(owner), 'Content-Type':'application/json' }, body:JSON.stringify({ is_active:false }) });
  assert.equal(pause.status, 200);
  await eventually(async () => await info.version() !== previous);
  assert.equal((await totals(1)).Pune, 0);
  for (let i = 0; i < 11; i++) {
    const response = await api(i % 2, '/auth/login', {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:'{}',
    });
    assert.equal(response.status, i === 10 ? 429 : 401);
  }
  const keys = await info.client.keys('*');
  assert.equal(keys.some(k => k.includes(candidate.profile.id) || k.includes('127.0.0.1')), false);
  assert.deepEqual(keys.filter(k => k.startsWith(queue.prefix)), [queue.prefix + 'ready']);
  // A single instance with cache only continues serving fresh SQL during a
  // cache outage. Shared quota mode must instead fail closed.
  delete process.env.REPLICA_MODE;
  delete process.env.PDF_QUEUE_URL;
  delete process.env.PDF_QUEUE_KEY;
  const single = createApp();
  const local = single.listen(0, '127.0.0.1');
  t.after(() => { local.close(); return single.locals.closeServices(); });
  await once(local, 'listening');
  await eventually(() => single.locals.shared.client.isReady);
  single.locals.shared.close();
  const fallback = await fetch('http://127.0.0.1:' + local.address().port + '/api/jobs/locations');
  assert.equal(fallback.status, 200);
  assert.equal((await fallback.json()).counts.Pune, 0);
  info.close();
  assert.equal((await api(0, '/health')).status, 503);
  assert.equal((await api(0, '/jobs')).status, 503);
  assert.equal((await api(1, '/jobs')).status, 200);
});
