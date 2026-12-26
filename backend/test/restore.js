// Standalone recovery drill. Run as an unprivileged user with initdb and
// pg_ctl in PATH: node --test backend/test/restore.js
// Set RESTORE_FORMAT=custom to exercise pg_dump/pg_restore instead.
// Never connects to an existing database, object store or email provider.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const http = require('node:http');
const { buffer } = require('node:stream/consumers');
const { disposableDatabase, host } = require('./disposable-pg');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { recoveredKey, verifyRestoredFiles } = require('../src/db/check-restore');
const { resume } = require('./pdf-fixtures');
const { loadResumeKey, encryptResume } = require('../src/services/resumeStorage');

async function seed(owner, root, { recruiter, reviewer, candidate }) {
  const row = { id: randomUUID(), job_id: randomUUID(), seeker_id: candidate };
  await owner.query(
    `INSERT INTO jobs(id,recruiter_id,company,title,location,type,description,requirements)
     VALUES ($1,$2,'Example Studio','Designer','Pune','internship','Demo job','Design')`, [row.job_id, recruiter]);
  await owner.query("UPDATE jobs SET review_status='approved',reviewed_by=$1,reviewed_at=now() WHERE id=$2",
    [reviewer, row.job_id]);

  await owner.query('INSERT INTO saved_jobs (seeker_id,job_id) VALUES ($1,$2)', [candidate, row.job_id]);
  const bucket = require('./memory-bucket')();
  async function attach(id) {
    const object = randomUUID();
    const encrypted = encryptResume(loadResumeKey(), { ...row, id }, resume);
    await bucket.put(object, encrypted);
    await owner.query('INSERT INTO resume_objects(id,application_id,byte_count) VALUES ($1,$2,$3)',
      [object, id, encrypted.length]);
    await owner.query(
      'INSERT INTO applications(id,job_id,seeker_id,resume_object_id,job_revision) VALUES ($1,$2,$3,$4,1)',
      [id, row.job_id, row.seeker_id, object]);
    return object;
  }
  // One candidate withdrew, then applied again. The deletion of the first
  // document was still queued when the synthetic backup was taken.
  const withdrawn = randomUUID(), pending = await attach(withdrawn);
  await owner.query('DELETE FROM applications WHERE id=$1', [withdrawn]);
  const object = await attach(row.id);
  for (const id of [pending, object]) {
    writeFileSync(join(root, id), await bucket.get(id), { mode: 0o600 });
    await bucket.remove(id);
  }
  return { ...row, recruiter, reviewer, object, pending };
}

async function verify(root, fixture) {
  const pool = require('../src/db/pool');
  const { issueToken } = require('../src/middleware/auth.middleware');
  const { checkRuntime } = require('../src/db/check-hosting');
  const { cleanupNext } = require('../src/services/resumeObjects');
  const app = require('../server').createApp();
  const bucket = app.locals.resumeBucket;
  let server;
  try {
    assert.equal((await pool.query('SELECT current_user')).rows[0].current_user, 'hireonyx_api');
    await checkRuntime(pool);
    const { rows: [stored] } = await pool.query(
      `SELECT r.id,r.byte_count FROM applications a JOIN resume_objects r ON a.resume_object_id=r.id
       WHERE r.phase='live' AND r.application_id=a.id AND a.id=$1`, [fixture.id]);
    assert.equal(stored.id, fixture.object);

    server = app.listen(0, host);
    await once(server, 'listening');
    const request = async (user, path, method = 'GET') => {
      const req = http.request({
        host, port: server.address().port, path: '/api/' + path, method, agent: false,
        headers: { Authorization: 'Bearer ' + issueToken(user, 0) },
      });
      req.end();
      const [res] = await once(req, 'response');
      return { status: res.statusCode, headers: res.headers, bytes: await buffer(res) };
    };
    const saved = await request(fixture.seeker_id, 'jobs/shortlist?view=saved');
    assert.equal(saved.status, 200);
    assert.deepEqual(JSON.parse(saved.bytes).jobs.map(job => job.id), [fixture.job_id]);
    const download = user => request(user, 'applications/' + fixture.id + '/resume');
    // A database snapshot without its external object cannot serve this PDF.
    assert.equal((await download(fixture.seeker_id)).status, 503);
    const verifyFiles = (count = 1) => verifyRestoredFiles(pool, bucket, app.locals.resumeKey, count);
    await assert.rejects(verifyFiles(0), /expected count/);
    await assert.rejects(verifyFiles(2), /inventory/);
    assert.deepEqual(await verifyFiles(), { expected: 1, verified: 0, failed: 1 });
    const bytes = readFileSync(join(root, stored.id));
    assert.equal(bytes.length, stored.byte_count);
    // A matching database reference and length are insufficient for recovery.
    const damaged = Buffer.from(bytes);
    damaged[damaged.length - 1] ^= 1;
    await bucket.put(stored.id, damaged);
    assert.deepEqual(await verifyFiles(), { expected: 1, verified: 0, failed: 1 });
    // Authentication failures are internal errors. Never send partial PDF bytes.
    const rejected = await download(fixture.seeker_id);
    assert.equal(rejected.status, 500);
    assert.deepEqual(JSON.parse(rejected.bytes), { success: false, error: 'Unable to complete the request.' });
    await bucket.remove(stored.id);
    await bucket.put(stored.id, bytes);
    const wrongKey = recoveredKey({ RESUME_KEY_BASE64: randomBytes(32).toString('base64') });
    assert.deepEqual(await verifyRestoredFiles(pool, bucket, wrongKey, 1), { expected: 1, verified: 0, failed: 1 });
    assert.deepEqual(await verifyFiles(), { expected: 1, verified: 1, failed: 0 });
    await bucket.put(fixture.pending, readFileSync(join(root, fixture.pending)));
    assert.equal(await cleanupNext(app), true);
    await assert.rejects(bucket.get(fixture.pending), /unavailable/);
    assert.equal(await cleanupNext(app), false);
    for (const user of [fixture.seeker_id, fixture.recruiter]) {
      const response = await download(user);
      assert.equal(response.status, 200);
      assert.equal(response.headers['content-type'], 'application/pdf');
      assert(response.bytes.equals(resume), 'Restored PDF must match the source');
    }
    assert.equal((await download(fixture.reviewer)).status, 404);
    assert.equal((await request(fixture.seeker_id, 'submissions/' + fixture.id, 'DELETE')).status, 200);
    assert.equal((await download(fixture.recruiter)).status, 404);
    await assert.rejects(verifyFiles(), /inventory/);
    assert.equal(await cleanupNext(app), true);
    await assert.rejects(bucket.get(stored.id), /unavailable/);
    for (const table of ['applications', 'application_notices', 'resume_objects']) {
      assert.equal((await pool.query('SELECT 1 FROM ' + table)).rowCount, 0);
    }
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await pool.end();
  }
}

test('restore a synthetic database and private PDF with a restricted API login', async t => {
  const restore = process.env.RESTORE_FORMAT || 'cold';
  assert(['cold', 'custom'].includes(restore));
  t.diagnostic(restore === 'custom' ? 'Custom SQL archive into a fresh cluster' : 'Full cold PostgreSQL cluster copy');
  // Keep the synthetic recovery key outside both the database and object
  // directories. Drop the original setting before the backup is taken.
  const keyDir = mkdtempSync(join(tmpdir(), 'hireonyx-key-'));
  t.after(() => rmSync(keyDir, { recursive: true, force: true }));
  const keyFile = join(keyDir, 'recovery');
  await disposableDatabase({
    restore,
    seed: async (db, root, users) => {
      const fixture = await seed(db, root, users);
      const encoded = Buffer.from(process.env.RESUME_ENCRYPTION_KEY, 'hex').toString('base64');
      writeFileSync(keyFile, encoded, { mode: 0o600, flag: 'wx' });
      delete process.env.RESUME_ENCRYPTION_KEY;
      return fixture;
    },
    verify: async (root, fixture) => {
      assert.throws(require('../server').createApp, /RESUME_ENCRYPTION_KEY/);
      process.env.RESUME_KEY_BASE64 = readFileSync(keyFile, 'utf8');
      require('../serve-public').configureResumeKey(process.env);
      await verify(root, fixture);
    },
  });
});

test('private owner provisioning requires one verified production reviewer and invalidates old sessions once', async () => {
  await disposableDatabase({
    async seed(db, root, { reviewer }, grant) {
      const email = "o'connor@example.org";
      const hash = await require('bcryptjs').hash(randomUUID(), 12);
      const verify = async expected => {
        const { rows: [state] } = await db.query(
          'SELECT session_version, EXISTS (SELECT FROM reviewers WHERE user_id=$1) AS granted FROM users WHERE id=$1',
          [reviewer]);
        assert.deepEqual(state, { session_version: Number(expected), granted: expected });
      };
      await db.query('UPDATE users SET email=$2,verified_email=$2,password_hash=$3 WHERE id=$1', [reviewer, email, hash]);
      await db.query('UPDATE profiles SET email=$2 WHERE id=$1', [reviewer, email]);
      assert.throws(() => grant(reviewer, email), /No eligible/); // other staging accounts
      await db.query('DELETE FROM company_memberships');
      await db.query('DELETE FROM users WHERE id <> $1', [reviewer]);
      assert.throws(() => grant(randomUUID(), email), /No eligible/);
      assert.throws(() => grant(reviewer, 'different@example.org'), /No eligible/);
      for (const change of [
        "UPDATE users SET disabled_at=now()", "UPDATE users SET verified_email=NULL",
        "UPDATE users SET password_hash='placeholder'", "UPDATE profiles SET email='other@example.org'",
        "UPDATE profiles SET role='recruiter'",
      ]) {
        await db.query(change);
        assert.throws(() => grant(reviewer, email), /No eligible/);
        await db.query('UPDATE users SET disabled_at=NULL,verified_email=email,password_hash=$1', [hash]);
        await db.query("UPDATE profiles SET role='seeker',email=$1", [email]);
      }
      await verify(false);
      // Exercise the owner grant on a freshly registered Argon2id reviewer.
      const argonHash = await require('../src/services/passwordHashes').hashPassword(randomUUID());
      await db.query('UPDATE users SET password_hash=$2 WHERE id=$1', [reviewer, argonHash]);
      grant(reviewer, email);
      await verify(true);
      assert.throws(() => grant(reviewer, email), /duplicate key/);
      await verify(true);
    },
    async verify() {},
  });
});
