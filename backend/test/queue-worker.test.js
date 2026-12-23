const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: flush } = require('node:timers/promises');
const { app, integration, pool } = require('./helpers');
const { startNotifications, wakeNotifications, wakeOnTraffic } = require('../src/services/notifications');

function setup(t, overrides = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10000 });
  const app = {};
  const due = { mail: [], cleanup: [] };
  const calls = [];
  const take = async key => {
    calls.push(key);
    due[key].shift();
    return true;
  };
  const readDeadlines = t.mock.fn(async () => ({
    mail: due.mail.length ? due.mail[0] - Date.now() : null,
    cleanup: due.cleanup.length ? due.cleanup[0] - Date.now() : null,
  }));
  const stop = startNotifications(app, {
    readDeadlines,
    mail: () => take('mail'),
    cleanup: () => take('cleanup'),
    ...overrides,
  });
  t.after(stop);
  return {
    app, stop, due, calls,
    reads: () => readDeadlines.mock.callCount(),
    tick: async ms => { t.mock.timers.tick(ms); await flush(); },
  };
}

test('empty startup reads once, sleeps indefinitely and recovers once after an idle traffic gap', async t => {
  const { app, stop, reads, tick } = setup(t);
  assert.equal(startNotifications(app), stop);
  await flush();
  assert.equal(reads(), 1);
  await tick(86400000);
  assert.equal(reads(), 1);
  wakeOnTraffic(app);
  await flush();
  assert.equal(reads(), 2);
  for (let i = 0; i < 10; i++) {
    await tick(60000);
    wakeOnTraffic(app);
  }
  await flush();
  assert.equal(reads(), 2);
  stop();
  wakeNotifications(app);
  await tick(86400000);
  wakeOnTraffic(app);
  await flush();
  assert.equal(reads(), 2);
});

test('a committed write preempts a later retry, then the worker sleeps until each deadline', async t => {
  const { app, due, calls, reads, tick } = setup(t);
  due.mail.push(Date.now() + 60000);
  due.cleanup.push(Date.now() + 120000);
  await flush();
  await tick(10000);
  assert.equal(reads(), 1);
  due.cleanup.unshift(Date.now());
  wakeNotifications(app);
  await flush();
  assert.deepEqual(calls, ['cleanup']);
  await tick(49999);
  assert.equal(reads(), 3);
  await tick(1);
  assert.deepEqual(calls, ['cleanup', 'mail']);
  await tick(60000);
  assert.deepEqual(calls, ['cleanup', 'mail', 'cleanup']);
  const settled = reads();
  await tick(86400000);
  assert.equal(reads(), settled);
});

test('bursts coalesce without overlapping a read or losing a wake during a stale snapshot', async t => {
  const first = Promise.withResolvers();
  let mail = true;
  const read = t.mock.fn(async () => ({ mail: mail ? 0 : null, cleanup: null }));
  read.mock.mockImplementationOnce(() => first.promise);
  const { app, calls, tick } = setup(t, {
    readDeadlines: read,
    mail: async () => { calls.push('mail'); mail = false; return true; },
  });
  await flush();
  for (let i = 0; i < 100; i++) wakeNotifications(app);
  await flush();
  assert.equal(read.mock.callCount(), 1);
  first.resolve({ mail: null, cleanup: null });
  await flush();
  assert.deepEqual(calls, ['mail']);
  await tick(60000);
  assert.equal(read.mock.callCount(), 3);
});

test('a long queue yields between turns, leaves room for the other queue and stops cleanly', async t => {
  const { due, calls, tick, stop } = setup(t);
  due.mail.push(Date.now(), Date.now(), Date.now());
  due.cleanup.push(Date.now(), Date.now());
  await flush();
  assert.deepEqual(calls, ['mail', 'cleanup']);
  await tick(1000);
  assert.deepEqual(calls, ['mail', 'cleanup', 'mail', 'cleanup']);
  stop();
  await tick(100000);
  assert.equal(calls.length, 4);
});

test('shutdown during a claim prevents later claims, follow-up reads and timers', async t => {
  const active = Promise.withResolvers();
  const { due, calls, stop, tick, reads } = setup(t, { mail: () => active.promise });
  due.mail.push(Date.now());
  due.cleanup.push(Date.now());
  await flush();
  stop();
  active.resolve(true);
  await flush();
  await tick(60000);
  assert.deepEqual(calls, []);
  assert.equal(reads(), 1);
});

test('queue errors are isolated, bounded and recoverable on a future wake', async t => {
  const log = t.mock.method(console, 'error', () => {});
  let offline = true;
  const { due, calls, tick, app, reads } = setup(t, {
    mail: async () => {
      if (offline) throw new Error('Sensitive provider detail');
      due.mail.shift();
      return true;
    },
  });
  due.mail.push(Date.now());
  due.cleanup.push(Date.now());
  await flush();
  assert.deepEqual(calls, ['cleanup']);
  for (const delay of [1000, 5000, 30000, 120000]) await tick(delay);
  const attempts = reads();
  await tick(86400000);
  assert.equal(reads(), attempts);
  assert.equal(log.mock.callCount(), 5);
  assert.doesNotMatch(JSON.stringify(log.mock.calls.map(call => call.arguments)), /Sensitive/);
  offline = false;
  wakeNotifications(app);
  await flush();
  assert.equal(due.mail.length, 0);
});

test('database outages back off and end without a permanent retry timer', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const { tick } = setup(t, { readDeadlines: async () => { throw new Error('private'); } });
  await flush();
  await tick(4999);
  assert.equal(log.mock.callCount(), 1);
  for (const delay of [1, 30000, 120000, 86400000]) await tick(delay);
  assert.equal(log.mock.callCount(), 4);
});

test('a locked row cannot hide another queue’s future deadline', async t => {
  const { due, calls, tick } = setup(t, { cleanup: async () => false });
  due.cleanup.push(Date.now());
  due.mail.push(Date.now() + 300000);
  await flush();
  for (const delay of [5000, 30000, 120000, 144999]) await tick(delay);
  assert.deepEqual(calls, []);
  await tick(1);
  assert.deepEqual(calls, ['mail']);
});

test('steady traffic recovers after database retries run out, then stays quiet', async t => {
  t.mock.method(console, 'error', () => {});
  let offline = true;
  const readDeadlines = t.mock.fn(async () => {
    if (offline) throw new Error('offline');
    return { mail: null, cleanup: null };
  });
  const { app, tick } = setup(t, { readDeadlines });
  await flush();
  for (const delay of [5000, 30000, 120000, 60000, 60000, 60000, 60000, 59999]) {
    await tick(delay);
    wakeOnTraffic(app);
  }
  assert.equal(readDeadlines.mock.callCount(), 4);
  offline = false;
  await tick(1);
  assert.equal(readDeadlines.mock.callCount(), 4);
  for (let i = 0; i < 10; i++) wakeOnTraffic(app);
  await flush();
  assert.equal(readDeadlines.mock.callCount(), 5);
  for (let i = 0; i < 6; i++) {
    await tick(60000);
    wakeOnTraffic(app);
  }
  await flush();
  assert.equal(readDeadlines.mock.callCount(), 5);
});

test('traffic retries stalled cleanup even with a later mail deadline', async t => {
  let locked = true;
  const { app, due, calls, tick } = setup(t, {
    cleanup: async () => {
      if (locked) return false;
      due.cleanup.shift();
      calls.push('cleanup');
      return true;
    },
  });
  due.cleanup.push(Date.now());
  due.mail.push(Date.now() + 600000);
  await flush();
  for (const delay of [5000, 30000, 120000, 60000, 60000, 60000, 60000]) {
    await tick(delay);
    wakeOnTraffic(app);
  }
  locked = false;
  await tick(60000);
  assert.deepEqual(calls, []);
  wakeOnTraffic(app);
  await flush();
  assert.deepEqual(calls, ['cleanup']);
  await tick(145000);
  assert.deepEqual(calls, ['cleanup', 'mail']);
});

integration('startup sees pending object cleanup in PostgreSQL and runs it when due', async t => {
  const { rows: [file] } = await pool.query(
    `INSERT INTO resume_objects(id, application_id, byte_count, due_at)
     VALUES (gen_random_uuid(), gen_random_uuid(), 100, now() + interval '100 milliseconds')
     RETURNING id`
  );
  const done = Promise.withResolvers();
  const stop = startNotifications(app(), {
    cleanup: async () => {
      const result = await pool.query('DELETE FROM resume_objects WHERE id=$1 AND due_at <= now()', [file.id]);
      done.resolve(result.rowCount);
      return true;
    },
  });
  const deadline = setTimeout(() => done.reject(new Error('Cleanup missed its deadline')), 10000);
  t.after(() => { clearTimeout(deadline); stop(); });
  assert.equal(await done.promise, 1);
});
