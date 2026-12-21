const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { integration, pool, schemaSql } = require('./helpers');

integration('Upgrading preserves existing applications and quarantines old listings without merging users', async () => {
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
        id uuid PRIMARY KEY REFERENCES users(id), full_name text, email text, role text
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
    assert.equal((await client.query('SELECT * FROM applications')).rows[0].resume_text, 'Existing text');

    await client.query(`
      INSERT INTO reviewers (user_id) SELECT id FROM users WHERE email='reviewer@example.test';
      UPDATE users SET verified_email=email;
      UPDATE company_memberships SET review_status='approved', verified_email='demo@example.test', verified_by=(SELECT user_id FROM reviewers),
        verified_at=now();
      UPDATE jobs SET review_status='approved', reviewed_by=(SELECT user_id FROM reviewers), reviewed_at=now();
    `);
    await client.query(schemaSql);
    assert.equal((await client.query('SELECT * FROM public_jobs')).rowCount, 1);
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
