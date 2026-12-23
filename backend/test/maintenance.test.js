const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { integration, signup, pool } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');
const { maintenance, retainApplications, retentionPolicy } = require('../src/services/maintenance');

test('hosted policy counts decisions older than 180 days and rejects destructive settings', async () => {
  const publicEnv = { NODE_ENV: 'production' };
  const report = { mode: 'report', days: 180 };
  assert.deepEqual(retentionPolicy(publicEnv), report);
  assert.deepEqual(retentionPolicy({ ...publicEnv, APPLICATION_RETENTION_MODE: 'report', APPLICATION_RETENTION_DAYS: '180' }), report);
  const invited = { ...publicEnv, STAGING_TEST_USERS: '[]' };
  assert.equal(retentionPolicy(invited), null);
  for (const env of [publicEnv, invited]) {
    for (const [mode, days] of [['purge','180'],['report','90'],['report',undefined],[undefined,'180']]) {
      assert.throws(() => retentionPolicy({ ...env, APPLICATION_RETENTION_MODE: mode, APPLICATION_RETENTION_DAYS: days }));
    }
  }
  let queries = 0;
  const db = { async query(sql, args) {
    queries++;
    assert.match(sql, /^SELECT count/);
    assert.doesNotMatch(sql, /\b(?:DELETE|UPDATE|INSERT)\b/i);
    assert.deepEqual(args, [180]);
    return { rows: [{ eligible: 3 }] };
  } };
  assert.deepEqual(await retainApplications(db, retentionPolicy(publicEnv)), { eligible: 3, removed: 0 });
  assert.equal(queries, 1);
});

test('automatic deletion needs both an explicit mode and a bounded duration', () => {
  assert.equal(retentionPolicy({}), null);
  for (const [mode, days] of [['purge', '0'], ['purge', '29'], [undefined, '180'], ['report', '3651'], ['purge'], ['yes', '90']]) {
    assert.throws(() => retentionPolicy({ APPLICATION_RETENTION_MODE: mode, APPLICATION_RETENTION_DAYS: days }));
  }
  assert.deepEqual(retentionPolicy({ APPLICATION_RETENTION_MODE: 'report', APPLICATION_RETENTION_DAYS: '180' }),
    { mode: 'report', days: 180 });
});

test('operations runs on traffic once per interval, does not overlap and does not print database errors', async t => {
  let clock = 1;
  const log = { warn:t.mock.fn(), error:t.mock.fn() };
  const inspect = t.mock.fn(async () => ({ alerts: ['login_windows'] }));
  const run = maintenance({}, {}, {}, { now: () => clock, log, inspect });
  await Promise.all([run(), run()]);
  clock += 899999;
  await run();
  assert.equal(inspect.mock.callCount(), 1);
  assert.equal(log.warn.mock.callCount(), 1);
  assert.equal(inspect.mock.calls[0].arguments[1].notify, false);
  inspect.mock.mockImplementationOnce(async () => { throw new Error('private diagnostic'); });
  clock++;
  await run();
  assert.equal(inspect.mock.callCount(), 2);
  assert.deepEqual(log.error.mock.calls[0].arguments, ['Operations check failed.']);
});

integration('retention uses decision age, skips reopened jobs, removes notices and queues the linked object', async () => {
  const owner = await signup('recruiter'), reviewer = await signup(), seeker = await signup();
  await seedCompany(owner, reviewer, 'Test studio');
  const id = randomUUID(), object = randomUUID();
  const { rows: [job] } = await pool.query(`INSERT INTO jobs(recruiter_id,company,title,location,type,description,requirements)
     VALUES ($1,'Test studio','Designer','Pune','internship','Example','Design') RETURNING id`, [owner.profile.id]);
  await pool.query("UPDATE jobs SET review_status='approved',reviewed_at=now(),reviewed_by=$1 WHERE id=$2", [reviewer.profile.id,job.id]);
  await pool.query('INSERT INTO resume_objects(id, application_id, byte_count) VALUES ($1,$2,100)', [object,id]);
  await pool.query('INSERT INTO applications(id,job_id,seeker_id,resume_object_id,job_revision) VALUES ($1,$2,$3,$4,1)',
    [id,job.id,seeker.profile.id,object]);
  const decide = status => pool.query('UPDATE applications SET status=$2 WHERE id=$1', [id,status]);
  const age = () => pool.query("UPDATE applications SET decided_at=now()-interval '91 days' WHERE id=$1",[id]);
  const policy = { mode: 'purge', days: 90 };
  await decide('selected');
  await age();
  await decide('reviewing');
  assert.deepEqual(await retainApplications(pool, policy), { removed: 0 });
  await decide('rejected');
  assert.deepEqual(await retainApplications(pool, policy), { removed: 0 });
  await age();
  await decide('rejected');
  assert.deepEqual(await retainApplications(pool, { ...policy, mode: 'report' }), { removed:0, eligible:1 });
  assert.equal(await retainApplications(pool, null), null);
  assert.deepEqual(await retainApplications(pool, policy), { removed: 1 });
  assert.deepEqual(await retainApplications(pool, policy), { removed: 0 });
  assert.equal((await pool.query('SELECT FROM application_notices WHERE application_id=$1',[id])).rowCount, 0);
  assert.equal((await pool.query('SELECT phase FROM resume_objects WHERE id=$1',[object])).rows[0].phase, 'deleting');
});

test('invalid alert settings keep monitoring active without sending or logging addresses', async t => {
  const log = { warn: t.mock.fn(), error: t.mock.fn() };
  const inspect = t.mock.fn(async () => ({ alerts: ['cleanup_overdue'], notification: 'none' }));
  const env = {
    EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_synthetic', RESEND_FROM: 'onboarding@resend.dev',
    STAGING_EMAIL_TO: 'owner@example.test', OPERATIONS_ALERT_TO: 'wrong@example.test',
  };
  await maintenance({}, {}, env, { inspect, log })();
  assert.equal(inspect.mock.callCount(), 1);
  assert.equal(inspect.mock.calls[0].arguments[1].notify, false);
  assert.equal(log.warn.mock.callCount(), 1);
  assert.equal(log.error.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(log.error.mock.calls[0].arguments), /@|re_synthetic/);
  await maintenance({}, {}, { ...env, OPERATIONS_ALERT_TO: env.STAGING_EMAIL_TO }, { inspect, log })();
  assert.equal(inspect.mock.calls[1].arguments[1].notify, true);
  assert.equal(log.error.mock.callCount(), 1);
});
