const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { randomUUID, randomBytes } = require('node:crypto');
const { setImmediate: flush } = require('node:timers/promises');
const { resume } = require('./pdf-fixtures');

process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
const pool = require('../src/db/pool');
const { startNotifications } = require('../src/services/notifications');
const { withResumeObject } = require('../src/services/resumeObjects');
const applications = require('../src/controllers/applications.controller');

function reservation(t, onQuery) {
  const commands = [];
  t.mock.method(pool, 'connect', async () => ({
    async query(sql) {
      commands.push(sql.split(' ')[0]);
      onQuery?.(sql);
      return { rowCount: 1 };
    },
    release() {},
  }));
  return commands;
}

test('cancelled reservation does not upload and rolls back or releases the unused quota', async t => {
  let cancel;
  let stage;
  const commands = reservation(t, sql => { if (sql.startsWith(stage)) cancel.abort(); });
  const release = t.mock.method(pool, 'query', async () => ({}));
  const put = t.mock.fn();
  const attach = t.mock.fn();
  const app = { locals: { resumeBucket: { put } } };
  for (stage of ['INSERT', 'COMMIT']) {
    cancel = new AbortController();
    await assert.rejects(withResumeObject(app, randomUUID(), randomBytes(64), attach, cancel.signal),
      { name: 'AbortError' });
  }
  assert.deepEqual(commands, ['BEGIN', 'SELECT', 'INSERT', 'ROLLBACK', 'BEGIN', 'SELECT', 'INSERT', 'COMMIT']);
  assert.equal(release.mock.callCount(), 1);
  assert.match(release.mock.calls[0].arguments[0], /DELETE FROM resume_objects.*phase='staging'/);
  assert.equal(put.mock.callCount(), 0);
  assert.equal(attach.mock.callCount(), 0);
});

test('a lost reservation acknowledgement wakes the idle cleanup scheduler without uploading', async t => {
  reservation(t, sql => { if (sql === 'COMMIT') throw new Error('Connection closed'); });
  const put = t.mock.fn();
  const app = { locals: { resumeBucket: { put } } };
  const readDeadlines = t.mock.fn(async () => ({ mail: null, cleanup: null }));
  t.after(startNotifications(app, { readDeadlines }));
  await flush();
  assert.equal(readDeadlines.mock.callCount(), 1);
  await assert.rejects(withResumeObject(app, randomUUID(), randomBytes(64), t.mock.fn()), /Connection closed/);
  await flush();
  assert.equal(readDeadlines.mock.callCount(), 2);
  assert.equal(put.mock.callCount(), 0);
});

test('a completed upload following cancellation queues cleanup and never submits the application', async t => {
  const cancel = new AbortController();
  const buffer = Buffer.from(resume);
  const put = t.mock.fn(async () => cancel.abort());
  const app = { locals: { resumeBucket: { put }, resumeKey: randomBytes(32) } };
  const req = {
    app, body: { job_id: randomUUID(), revision: '1' }, user: { id: randomUUID() }, file: { buffer },
    expiresAt: Math.floor(Date.now() / 1000) + 600,
  };
  let originalErased;
  reservation(t, () => { originalErased = buffer.every(value => value === 0); });
  const query = t.mock.method(pool, 'query', async () => ({ rows: [{ applied: false, revision: 1 }] }));
  await applications.create(req, {}, cancel.signal);
  assert.equal(originalErased, true);
  assert.equal(put.mock.callCount(), 1);
  const [id, , signal] = put.mock.calls[0].arguments;
  assert.equal(signal, cancel.signal);
  assert.equal(query.mock.callCount(), 2);
  const [sql, args] = query.mock.calls[1].arguments;
  assert.match(sql, /SET phase='deleting', due_at=now\(\).*phase='staging'/);
  assert.deepEqual(args, [id]);
});

test('closing the response cancels the bucket read and avoids additional work', async t => {
  const res = new EventEmitter();
  let readSignal;
  const app = { locals: { resumeBucket: {
    async get(id, signal) {
      readSignal = signal;
      res.destroyed = true;
      res.emit('close');
      return randomBytes(64);
    },
  } } };
  const query = t.mock.method(pool, 'query', async () => ({ rows: [{ resume_object_id: randomUUID() }] }));
  const req = { app, params: { id: randomUUID() }, user: { id: randomUUID(), role: 'seeker' },
    expiresAt: Math.floor(Date.now() / 1000) + 600 };
  await applications.download(req, res);
  assert.equal(readSignal.aborted, true);
  assert.equal(query.mock.callCount(), 1);
  assert.equal(res.listenerCount('close'), 0);
});
