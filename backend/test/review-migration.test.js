const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { app, integration, pool, request, schemaSql } = require('./helpers');
const { migrateResumes } = require('../src/db/migrate-resumes');
const { encryptResume } = require('../src/services/resumeStorage');
const { cleanupNext, withResumeObject, StorageUnavailable } = require('../src/services/resumeObjects');
const { issueToken } = require('../src/middleware/auth.middleware');

integration('Upgrading preserves existing applications and quarantines old listings without merging users', async t => {
  const schema = 'legacy_' + randomUUID().replaceAll('-', '');
  const client = await pool.connect();
  try {
    // Reproduce the original Node/pg column layout in another isolated schema.
    await client.query(`
      CREATE SCHEMA ${schema};
      SET search_path = ${schema};
      CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE NOT NULL, password_hash text NOT NULL,
        created_at timestamptz DEFAULT now()
      );
      CREATE TABLE profiles (
        id uuid PRIMARY KEY REFERENCES users(id), full_name text, email text, role text,
        avatar_url text, bio text, skills text[], location text, company_name text
      );
      CREATE TABLE jobs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text, company text, location text,
        type text, description text, requirements text, skills_required text[], salary_min integer,
        salary_max integer, recruiter_id uuid REFERENCES profiles(id), is_active boolean DEFAULT true,
        created_at timestamptz DEFAULT now()
      );
      CREATE TABLE applications (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_id uuid REFERENCES jobs(id),
        seeker_id uuid REFERENCES profiles(id), status text DEFAULT 'applied', cover_letter text,
        resume_text text, applied_at timestamptz DEFAULT now(), UNIQUE(job_id, seeker_id)
      );
      INSERT INTO users (email, password_hash) VALUES
        ('demo@example.test', 'demo'), (' DEMO@EXAMPLE.TEST ', 'demo2'), ('applicant@example.test', 'demo3');
    `);
    await assert.rejects(client.query(schemaSql), /Conflicting account emails/);
    await client.query('ROLLBACK');
    assert.equal((await client.query('SELECT * FROM users')).rowCount, 3);
    assert.equal((await client.query('SELECT * FROM users')).rows[0].session_version, undefined);

    await client.query(`
      UPDATE users SET email='reviewer@example.test' WHERE email=' DEMO@EXAMPLE.TEST ';
      INSERT INTO profiles (id, full_name, email, role)
        SELECT id, 'Fictional', email, CASE WHEN email='demo@example.test' THEN 'recruiter' ELSE 'seeker' END
        FROM users;
      INSERT INTO jobs (recruiter_id, title, company, is_active)
        SELECT id, 'Intern', 'Fictional Studio', true FROM profiles WHERE role='recruiter';
      INSERT INTO applications (job_id, seeker_id, resume_text)
        SELECT j.id, p.id, 'Existing text' FROM jobs j CROSS JOIN profiles p WHERE p.email='applicant@example.test';
    `);
    await client.query(schemaSql);
    assert.equal((await client.query('SELECT * FROM public_jobs')).rowCount, 0);
    assert.equal((await client.query('SELECT * FROM jobs')).rows[0].review_status, 'pending');
    assert.equal((await client.query('SELECT * FROM recruitment_links')).rows[0].company_verified, false);
    const { rows: [existing] } = await client.query('SELECT * FROM applications');
    assert.equal(existing.resume_text, 'Existing text');
    assert.equal(existing.resume_pdf, null);

    await client.query(`
      INSERT INTO reviewers (user_id) SELECT id FROM users WHERE email='reviewer@example.test';
      UPDATE users SET verified_email=email;
      UPDATE company_memberships SET review_status='approved', verified_email='demo@example.test', verified_by=(SELECT user_id FROM reviewers),
        verified_at=now();
      UPDATE jobs SET review_status='approved', reviewed_by=(SELECT user_id FROM reviewers), reviewed_at=now();
    `);
    await client.query(schemaSql);
    assert.equal((await client.query('SELECT * FROM public_jobs')).rowCount, 1);
    // Send the HTTP handlers' SQL to this same migrated schema. Every query
    // still uses PostgreSQL, including authentication and approval checks.
    const scoped = t.mock.method(pool, 'query', client.query.bind(client));
    try {
      const { rows: [job] } = await client.query('SELECT recruiter_id FROM jobs');
      for (const [user, route, field] of [
        [existing.seeker_id, 'submissions', 'submission'],
        [job.recruiter_id, 'applications', 'application'],
      ]) {
        const token = issueToken(user, 0);
        const result = await request('/api/' + route + '/' + existing.id, { token });
        assert.equal(result.status, 200);
        assert.equal(result.body[field].resume_text, existing.resume_text);
        assert.equal(result.body[field].has_resume_pdf, false);
        assert.equal((await request('/api/applications/' + existing.id + '/resume', { token })).status, 404);
      }
      // Model an installation that already had encrypted inline résumés.
      // Keep the reservation transaction on this isolated schema too.
      const scopedConnect = t.mock.method(pool, 'connect', async () => ({
        query: client.query.bind(client), release() {},
      }));
      try {
        await checkMigration(t, existing);
      } finally {
        scopedConnect.mock.restore();
      }
    } finally {
      scoped.mock.restore();
    }
    await client.query("UPDATE users SET email='changed@example.test' WHERE email='demo@example.test'");
    assert.equal((await client.query('SELECT * FROM approved_jobs')).rowCount, 0);
    await client.query("UPDATE users SET email='demo@example.test' WHERE email='changed@example.test'");
    await client.query("UPDATE jobs SET description='Changed content'");
    assert.equal((await client.query('SELECT * FROM jobs')).rows[0].review_status, 'pending');
  } finally {
    await client.query('ROLLBACK');
    await client.query('RESET search_path');
    await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    client.release();
  }
});

async function checkMigration(t, existing) {
  const bytes = Buffer.from('%PDF-1.7\nFictional rendered file\n%%EOF');
  const sealed = encryptResume(app().locals.resumeKey, existing, bytes);
  await pool.query('UPDATE applications SET resume_text=NULL, resume_pdf=$1', [sealed]);
  const read = () => request('/api/applications/' + existing.id + '/resume', {
    token: issueToken(existing.seeker_id, 0),
  });
  assert.deepEqual((await read()).body, bytes);
  const plan = { files: 1, bytes: String(sealed.length), migrated: 0 };
  assert.deepEqual(await migrateResumes(app()), plan);
  assert.equal((await pool.query('SELECT FROM resume_objects')).rowCount, 0);
  const bucket = app().locals.resumeBucket;
  const get = t.mock.method(bucket, 'get');
  get.mock.mockImplementationOnce(async () => Buffer.from('incomplete'));
  await assert.rejects(migrateResumes(app(), { apply: true }), /verification failed/);
  assert.deepEqual((await read()).body, bytes);
  assert.equal(await cleanupNext(app()), true);
  assert.deepEqual(await migrateResumes(app(), { apply: true }), { ...plan, migrated: 1 });
  const { rows: [row] } = await pool.query('SELECT * FROM applications');
  assert.equal(row.resume_pdf, null);
  assert.equal(row.status, existing.status);
  assert.deepEqual(await bucket.get(row.resume_object_id), sealed);
  assert.deepEqual((await read()).body, bytes);
  assert.deepEqual(await migrateResumes(app(), { apply: true }), { files: 0, bytes: '0', migrated: 0 });
  assert.equal((await pool.query('SELECT FROM application_notices')).rowCount, 0);
}

integration('concurrent reservations cannot overfill private storage, even with pending cleanup', async t => {
  // Leave room for just one more 100-byte object. No large test payloads.
  await pool.query(`INSERT INTO resume_objects(id,application_id,byte_count,phase)
    SELECT gen_random_uuid(),gen_random_uuid(),8000000, 'deleting' FROM generate_series(1,1124);
    INSERT INTO resume_objects(id,application_id,byte_count) VALUES (gen_random_uuid(),gen_random_uuid(),7999900)`);
  const put = t.mock.method(app().locals.resumeBucket, 'put');
  const upload = () => withResumeObject(app(), randomUUID(), Buffer.alloc(100), async () => {});
  const results = await Promise.allSettled([upload(), upload()]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert(results.find(result => result.status === 'rejected').reason instanceof StorageUnavailable);
  assert.equal(put.mock.callCount(), 1);
});
