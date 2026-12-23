const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { integration, pool, request, signup, verifyMailbox, elevate, schemaSql } = require('./helpers');

// Minimal pre-onboarding database. Retain the original view signatures, audit
// constraints and manual attestations so a fresh install cannot mask an upgrade
// failure. No Git checkout, live credentials or external mail service required.
const manualReviewFixture = `
  CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE NOT NULL,
    password_hash text NOT NULL, session_version integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now()
  );
  CREATE TABLE profiles (id uuid PRIMARY KEY REFERENCES users(id), full_name text, email text, role text);
  CREATE TABLE reviewers (user_id uuid PRIMARY KEY REFERENCES users(id), granted_at timestamptz DEFAULT now());
  CREATE TABLE company_memberships (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recruiter_id uuid REFERENCES profiles(id),
    company text, verified_email text, verified_by uuid, verified_at timestamptz,
    UNIQUE (recruiter_id, company), CHECK (num_nonnulls(verified_email, verified_by, verified_at) IN (0,3))
  );
  CREATE TABLE jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text, company text, location text,
    type text, description text, requirements text, skills_required text[], salary_min integer,
    salary_max integer, recruiter_id uuid REFERENCES profiles(id), is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz DEFAULT now(), review_status text NOT NULL DEFAULT 'pending'
      CHECK (review_status IN ('pending','approved','rejected')), reviewed_by uuid, reviewed_at timestamptz,
    CONSTRAINT jobs_membership_fk FOREIGN KEY (recruiter_id, company)
      REFERENCES company_memberships (recruiter_id, company),
    CONSTRAINT jobs_review_metadata CHECK (
      (review_status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL) OR
      (review_status<>'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
  );
  CREATE TABLE applications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_id uuid REFERENCES jobs(id),
    seeker_id uuid REFERENCES profiles(id), status text, resume_text text, cover_letter text,
    applied_at timestamptz DEFAULT now(), UNIQUE (job_id, seeker_id)
  );
  CREATE TABLE review_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, reviewer_id uuid NOT NULL,
    membership_id uuid NOT NULL, job_id uuid, action text NOT NULL
      CHECK (action IN ('company_verified','company_revoked','job_approved','job_rejected')),
    mailbox_verified boolean NOT NULL DEFAULT false, authority_verified boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((job_id IS NOT NULL) = (action IN ('job_approved','job_rejected'))),
    CHECK (mailbox_verified = (action='company_verified') AND authority_verified=mailbox_verified)
  );
  CREATE VIEW recruitment_links AS
    SELECT m.id AS membership_id, m.recruiter_id, m.company,
           u.email AS recruiter_email, p.full_name AS recruiter_name,
           (p.role='recruiter' AND m.verified_email=u.email) IS TRUE AS company_verified
      FROM company_memberships m JOIN users u ON u.id=m.recruiter_id JOIN profiles p ON p.id=m.recruiter_id;
  CREATE VIEW approved_jobs AS
    SELECT j.* FROM jobs j JOIN recruitment_links r USING (recruiter_id, company)
     WHERE r.company_verified AND j.review_status='approved';
  CREATE VIEW public_jobs AS
    SELECT id,title,company,location,type,description,requirements,skills_required,
           salary_min,salary_max,created_at,is_active FROM approved_jobs WHERE is_active;

  INSERT INTO users (email,password_hash) VALUES
    ('owner@example.test','fixture'), ('admin@example.test','fixture'), ('applicant@example.test','fixture');
  INSERT INTO profiles SELECT id,'Fictional',email,
    CASE WHEN email='owner@example.test' THEN 'recruiter' ELSE 'seeker' END FROM users;
  INSERT INTO reviewers (user_id) SELECT id FROM users WHERE email='admin@example.test';
  INSERT INTO company_memberships (recruiter_id,company,verified_email,verified_by,verified_at)
    SELECT id,'Example Studio',email,(SELECT user_id FROM reviewers),now() FROM profiles WHERE role='recruiter';
  INSERT INTO jobs (title,recruiter_id,company,review_status,reviewed_by,reviewed_at)
    SELECT 'Demo engineer',recruiter_id,company,'approved',verified_by,now() FROM company_memberships;
  INSERT INTO applications (job_id,seeker_id,status,resume_text)
    SELECT j.id,u.id,'reviewing','Fictional Resume' FROM jobs j CROSS JOIN users u WHERE u.email='applicant@example.test';
  INSERT INTO review_events (reviewer_id,membership_id,action,mailbox_verified,authority_verified)
    SELECT verified_by,id,'company_verified',true,true FROM company_memberships;
  INSERT INTO review_events (reviewer_id,membership_id,job_id,action)
    SELECT reviewed_by,m.id,j.id,decision FROM jobs j JOIN company_memberships m USING (recruiter_id,company)
    CROSS JOIN (VALUES ('job_rejected'),('job_approved')) actions(decision);
`;

integration('upgrading manual approvals requires new verification and preserves prior decisions and applications', async () => {
  const schema = 'manual_' + randomUUID().replaceAll('-', '');
  const db = await pool.connect();
  try {
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path = ' + schema);
    await db.query(manualReviewFixture);
    assert.equal((await db.query('SELECT FROM public_jobs')).rowCount, 1);
    const history = 'SELECT id,reviewer_id,membership_id,job_id,action,created_at FROM review_events ORDER BY id';
    const events = (await db.query(history)).rows;
    const original = (await db.query('SELECT * FROM applications')).rows;
    await db.query(schemaSql);
    const { rows: [link] } = await db.query('SELECT * FROM recruitment_links');
    assert.equal(link.email_verified, false);
    assert.equal(link.company_verified, false);
    assert.equal(link.review_status, 'rejected');
    assert(link.review_reason);
    assert.deepEqual((await db.query('SELECT review_status,reviewed_by,reviewed_at FROM jobs')).rows,
      [{ review_status: 'pending', reviewed_by: null, reviewed_at: null }]);
    assert.equal((await db.query('SELECT FROM approved_jobs')).rowCount, 0);
    await db.query("UPDATE users SET verified_email=email WHERE email='owner@example.test'");
    assert.equal((await db.query('SELECT FROM public_jobs')).rowCount, 0);
    await db.query(schemaSql);
    const { rows: [again] } = await db.query('SELECT * FROM recruitment_links');
    assert.deepEqual(again, { ...link, email_verified: true });
    assert.deepEqual((await db.query(history)).rows, events);
    assert.deepEqual((await db.query('SELECT * FROM applications')).rows,
      original.map(row => ({ ...row, resume_pdf: null, resume_object_id: null, job_revision: null, decided_at: null })));
  } finally {
    await db.query('ROLLBACK');
    await db.query('RESET search_path');
    await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    db.release();
  }
});

integration('a resumed job needs a fresh decision and later edits cannot rewrite its review history', async () => {
  const owner = await signup('recruiter');
  const admin = await signup();
  await elevate(admin);
  const company = {
    company: 'Fictional Studio', position: 'Hiring lead', website: 'https://studio.example.test',
    evidence: 'Fictional hiring directory',
  };
  const listing = {
    company: company.company, title: 'Original role', type: 'internship', location: 'Remote',
    description: 'Build examples', requirements: 'Testing',
  };
  async function call(user, method, path, body, expected = 200) {
    const result = await request('/api' + path, { method, token: user?.token, body });
    assert.equal(result.status, expected, method + ' ' + path + ' returned ' + result.status);
    return result.body;
  }
  await call(owner, 'POST', '/onboarding', company, 403);
  await verifyMailbox(owner);
  const { membership_id } = await call(owner, 'POST', '/onboarding', company);
  await call(admin, 'PATCH', '/review/memberships/' + membership_id, {
    review_status: 'approved', revision: 1, authority_verified: true, work_email: owner.profile.email,
  });
  const { job } = await call(owner, 'POST', '/jobs', listing);
  const path = '/jobs/' + job.id;
  const toggle = active => call(owner, 'PATCH', path, { is_active: active });
  const approve = (revision, expected) =>
    call(admin, 'PATCH', '/review' + path, { review_status: 'approved', revision }, expected);
  const snapshot = async () => (await call(admin, 'GET', '/review/jobs')).jobs.find(row => row.id === job.id);

  await toggle(false);
  const paused = await snapshot();
  assert.equal(paused.is_active, false);
  await toggle(true);
  await approve(paused.revision, 409);
  await call(null, 'GET', path, undefined, 404);
  const resumed = await snapshot();
  assert.equal(resumed.review_status, 'pending');
  assert.equal(resumed.is_active, true);
  await approve(resumed.revision);
  await call(null, 'GET', path);
  await call(admin, 'PATCH', '/review' + path, {
    review_status: 'revoked', revision: (await snapshot()).revision, reason: 'Correct the title.',
  });
  await call(null, 'GET', path, undefined, 404);
  assert.equal((await call(owner, 'GET', '/onboarding')).memberships[0].company_verified, true);
  const { job: updated } = await call(owner, 'POST', path + '/resubmit', { ...listing, title: 'Revised role' });
  assert.equal(updated.review_status, 'pending');
  assert.equal(updated.title, 'Revised role');
  const history = (await call(admin, 'GET', '/review/history')).events.filter(event => event.job_id === job.id);
  assert.deepEqual(history.map(event => [event.action, event.job_title]), [
    ['job_revoked', listing.title], ['job_approved', listing.title],
  ]);
});
