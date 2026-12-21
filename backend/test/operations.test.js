const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { integration, pool, signup } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');
const { checkOperations, inspectOperations } = require('../src/services/operations');

const baseline = {
  cleanup_overdue: 0, cleanup_retries: 0, mail_overdue: 0, mail_retries: 0, mail_failed: 0,
  login_windows: 0, admin_failures: 0, admin_limits: 0, approvals: 0, rejections: 0,
  revocations: 0, reports_overdue: 0,
};

function syntheticDB(counts) {
  return { query: async () => ({ rows: [{ ...baseline, ...counts, extra: 'private@example.test' }] }) };
}

function configureTestSender(t) {
  const original = process.env;
  process.env = {
    ...original, NODE_ENV: 'test', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_fictional',
    RESEND_FROM: 'onboarding@resend.dev', STAGING_EMAIL_TO: 'operator@example.test',
    OPERATIONS_ALERT_TO: 'operator@example.test',
  };
  t.after(() => { process.env = original; });
}

test('an operations check returns allowlisted aggregates only and never sends mail by default', async t => {
  configureTestSender(t);
  const sendMail = t.mock.fn();
  const app = { locals: { verificationMailer: { sendMail } } };
  const report = await checkOperations(syntheticDB({ admin_limits: 1 }), { app });
  assert.deepEqual(report, {
    counts: { ...baseline, admin_limits: 1 }, alerts: ['admin_limits'], notification: 'none',
  });
  const healthy = await checkOperations(syntheticDB({ approvals: 11, rejections: 7, revocations: 2,
    admin_failures: 4 }), { app, notify: true });
  assert.deepEqual(healthy.alerts, []);
  assert.equal(sendMail.mock.callCount(), 0);
  await assert.rejects(inspectOperations(syntheticDB({ login_windows: 'private' })), /Invalid monitoring result/);
});

test('opt-in alerts share a fixed hourly key and generic body, preserve counts on failure and enforce the staging inbox', async t => {
  configureTestSender(t);
  t.mock.method(Date, 'now', () => 3600000);
  const sendMail = t.mock.fn(async mail => ({ accepted: [mail.to] }));
  const options = { app: { locals: { verificationMailer: { sendMail } } }, notify: true };
  const db = syntheticDB({ cleanup_overdue: 1 });
  assert.equal((await checkOperations(db, options)).notification, 'accepted');
  const report = await checkOperations(syntheticDB({ admin_failures: 5, approvals: 12, rejections: 8 }), options);
  assert.deepEqual(report.alerts, ['admin_failures', 'approvals', 'rejections']);
  const [first, second] = sendMail.mock.calls.map(call => call.arguments[0]);
  assert.deepEqual(first, second);
  assert.equal(first.to, process.env.STAGING_EMAIL_TO);
  assert.equal(first.headers['Resend-Idempotency-Key'], 'operations/staging/1');
  assert.doesNotMatch(first.text + first.subject, /private|cleanup|admin|approval|@|\d/);

  sendMail.mock.mockImplementationOnce(async () => { throw new Error('private provider failure'); });
  assert.deepEqual(await checkOperations(db, options), {
    counts: { ...baseline, cleanup_overdue: 1 }, alerts: ['cleanup_overdue'], notification: 'failed',
  });
  process.env.OPERATIONS_ALERT_TO = 'other@example.test';
  await assert.rejects(checkOperations(db, options), /alert configuration/);
  delete process.env.OPERATIONS_ALERT_TO;
  await assert.rejects(checkOperations(db, options), /alert configuration/);
  assert.equal(sendMail.mock.callCount(), 3);
});

test('invited staging routes operational warnings exclusively to the owner', async t => {
  configureTestSender(t);
  delete process.env.OPERATIONS_ALERT_TO;
  process.env.STAGING_TEST_USERS = JSON.stringify({ recruiter: randomUUID(), candidate: randomUUID() });
  const sendMail = t.mock.fn(async mail => ({ accepted: [mail.to] }));
  const options = { app: { locals: { verificationMailer: { sendMail } } }, notify: true };
  const db = syntheticDB({ cleanup_overdue: 1 });
  assert.equal((await checkOperations(db, options)).notification, 'accepted');
  assert.equal(sendMail.mock.calls[0].arguments[0].to, process.env.STAGING_EMAIL_TO);
  process.env.OPERATIONS_ALERT_TO = 'other@example.test';
  await assert.rejects(checkOperations(db, options), /alert configuration/);
  assert.equal(sendMail.mock.callCount(), 1);
});

function cli(database) {
  return spawnSync(process.execPath, [join(__dirname, '../src/db/check-operations.js')], {
    cwd: tmpdir(), encoding: 'utf8', timeout: 20000,
    env: { NODE_ENV: 'test', DATABASE_URL: database, PGOPTIONS: process.env.PGOPTIONS },
  });
}

test('CLI startup failures return code two without printing settings or stack traces', () => {
  const result = cli('invalid private settings');
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^Operations check unavailable/);
  assert.doesNotMatch(result.stderr, /private|DATABASE_URL|\bat\s+/);
});

integration('operator snapshot distinguishes current activity from stale activity in a read-only transaction', async () => {
  assert.deepEqual(await inspectOperations(pool), { counts: baseline, alerts: [] });
  const healthy = cli(process.env.TEST_DATABASE_URL);
  assert.equal(healthy.status, 0);
  assert.deepEqual(JSON.parse(healthy.stdout), { counts: baseline, alerts: [], notification: 'none' });
  const actor = randomUUID();
  const owner = await signup('recruiter');
  const candidate = await signup();
  const company = 'Fictional operator fixture';
  await seedCompany(owner, { profile: { id: actor } }, company);
  const { rows: [job] } = await pool.query(
    `INSERT INTO jobs (title,company,location,type,description,requirements,recruiter_id)
     VALUES ('Private role',$1,'Pune','internship','Private fixture','JS',$2) RETURNING id`,
    [company, owner.profile.id]
  );
  await pool.query("UPDATE jobs SET review_status='approved',reviewed_by=$1,reviewed_at=now() WHERE id=$2",
    [actor, job.id]);
  const file = randomUUID(), application = randomUUID();
  await pool.query('INSERT INTO resume_objects(id,application_id,byte_count) VALUES ($1,$2,512)', [file, application]);
  await pool.query(`INSERT INTO applications(id,job_id,seeker_id,resume_object_id,job_revision)
    SELECT $1,id,$3,$4,revision FROM jobs WHERE id=$2`,
    [application, job.id, candidate.profile.id, file]);
  await pool.query("UPDATE applications SET status='reviewing'");
  await pool.query(`UPDATE application_notices SET outcome='failed', due_at=NULL WHERE kind='submitted'`);
  await pool.query(`UPDATE application_notices SET due_at=now()-interval '11 minutes', attempts=3 WHERE kind='status'`);
  await pool.query(`INSERT INTO resume_objects(id,application_id,byte_count,phase,attempts,due_at)
     VALUES (gen_random_uuid(), gen_random_uuid(), 512, 'staging', 0, now()-interval '15 minutes'),
            (gen_random_uuid(), gen_random_uuid(), 512, 'deleting', 4, now()+interval '2 hours')`);
  await pool.query(`INSERT INTO job_reports(job_id,seeker_id,category,created_at,job_revision)
     SELECT id,$2,'other',now()-interval '25 hours',revision FROM jobs WHERE id=$1`, [job.id, candidate.profile.id]);
  await pool.query(`UPDATE users SET login_attempts=8,
    login_window_started_at=CASE WHEN id=$1 THEN now() ELSE now()-interval '1 hour' END`, [owner.profile.id]);
  await pool.query(`INSERT INTO admin_access_events(actor_id,action,created_at)
     VALUES ($1, 'login_failed', now()-interval '1 day'), ($1, 'rate_limited', now())`, [actor]);
  await pool.query(`INSERT INTO review_events(reviewer_id,membership_id,action,reason)
     SELECT $1,gen_random_uuid(),'company_revoked','Private fixture' FROM generate_series(1,3)`, [actor]);
  const db = await pool.connect();
  try {
    await db.query('BEGIN READ ONLY');
    const report = await inspectOperations(db);
    assert.deepEqual(report.counts, {
      ...baseline, cleanup_overdue: 1, cleanup_retries: 1, mail_overdue: 1, mail_retries: 1,
      mail_failed: 1, login_windows: 1, admin_limits: 1, revocations: 3, reports_overdue: 1,
    });
    assert.deepEqual(report.alerts, Object.keys(report.counts).filter(key => report.counts[key]));
    assert.doesNotMatch(JSON.stringify(report), /private|@|[a-f0-9]{8}-/i);
    const alert = cli(process.env.TEST_DATABASE_URL);
    assert.equal(alert.status, 1);
    assert.deepEqual(JSON.parse(alert.stdout), { ...report, notification: 'none' });
  } finally {
    await db.query('ROLLBACK');
    db.release();
  }
});
