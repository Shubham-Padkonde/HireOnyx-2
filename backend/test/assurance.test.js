const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { app, elevate, integration, pool, request, signup } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');
const { applicationForm } = require('./pdf-fixtures');
const { call, fixture, get, submit } = require('./report-fixtures');

integration('review sessions and a shared employer do not confer applicant access', async t => {
  const owner = await signup('recruiter');
  const colleague = await signup('recruiter');
  const reviewer = await signup();
  const candidate = await signup();
  const listing = {
    company: 'Example Transit', title: 'Designer', type: 'contract', location: 'Pune',
    description: 'Design route maps', requirements: 'Typography',
  };
  const staff = [[reviewer, await elevate(reviewer)], [colleague, await elevate(colleague)]];
  async function publish(user) {
    await seedCompany(user, reviewer, listing.company);
    const { job } = await call(user, 'POST', '/jobs', listing);
    await call(reviewer, 'PATCH', '/review/jobs/' + job.id, {
      review_status: 'approved', revision: job.revision,
    });
    return (await get(null, '/jobs/' + job.id)).job;
  }
  const job = await publish(owner);
  const other = await publish(colleague);
  const { application } = await call(candidate, 'POST', '/applications',
    applicationForm({ job_id: job.id, revision: job.revision }));
  const detail = '/applications/' + application.id;
  const submission = '/submissions/' + application.id;
  const applicants = id => '/jobs/' + id + '/applicants';
  const read = t.mock.method(app().locals.resumeBucket, 'get');

  for (const [actor, adminToken] of staff) {
    // Include the actual unlocked session even on ordinary application routes.
    const asStaff = async (path, expected, method = 'GET', body) => {
      const result = await request('/api' + path, {
        method, body, token: actor.token, headers: { 'X-Admin-Session': adminToken },
      });
      assert.equal(result.status, expected, method + ' ' + path);
      assert.equal(result.headers.get('cache-control'), 'no-store');
      if (expected !== 200) {
        assert.deepEqual(Object.keys(result.body).sort(), ['error', 'success']);
        assert.equal(result.body.success, false);
        assert.ok(!result.body.error.includes(candidate.profile.email));
      }
      return result.body;
    };
    const queue = await asStaff('/review/jobs', 200);
    assert.ok(queue.jobs.some(item => item.id === job.id));
    if (actor === colleague) assert.equal(queue.jobs.find(item => item.id === other.id).can_review, false);
    const recruiterStatus = actor === colleague ? 404 : 403;
    const seekerStatus = actor === reviewer ? 404 : 403;
    await asStaff(applicants(job.id), recruiterStatus);
    await asStaff(detail, recruiterStatus);
    await asStaff(detail, recruiterStatus, 'PATCH', { status: 'selected' });
    await asStaff(detail + '/resume', 404);
    await asStaff(submission, seekerStatus);
    await asStaff(submission, seekerStatus, 'DELETE');
  }
  assert.equal(read.mock.callCount(), 0);
  assert.deepEqual((await get(colleague, applicants(other.id))).applicants, []);
  assert.deepEqual((await get(colleague, '/applications/recruiter')).applications, []);
  assert.deepEqual((await get(colleague, '/applications/recruiter?summary=true')).applications, []);
  assert.deepEqual((await get(reviewer, '/applications/mine')).applications, []);
  assert.equal((await get(candidate, submission)).submission.status, 'applied');
  assert.equal((await get(owner, detail)).application.id, application.id);
  assert.ok(Buffer.isBuffer(await get(owner, detail + '/resume')));
  assert.equal(read.mock.callCount(), 1);
});

integration('review queues, public listings and mail records omit applicant contact and document data', async () => {
  const { owner, reviewer, ids: [jobId] } = await fixture();
  const candidate = await signup();
  const fullName = 'Fictional Applicant';
  const letter = 'Private cover letter ' + randomUUID();
  const bio = 'Fictional profile ' + randomUUID();
  await pool.query('UPDATE profiles SET full_name=$1, bio=$2 WHERE id=$3', [fullName, bio, candidate.profile.id]);
  const { application } = await call(candidate, 'POST', '/applications',
    applicationForm({ job_id: jobId, revision: 1, cover_letter: letter }));
  const { id, applied_at } = application;
  const receipt = { id, job_id: jobId, status: 'applied', applied_at };
  assert.deepEqual(application, receipt);
  const profile = { full_name: fullName, email: candidate.profile.email };
  const path = '/jobs/' + jobId;
  const list = await get(owner, path + '/applicants');
  assert.deepEqual(list.applicants, [{ ...receipt, profiles: profile }]);
  assert.deepEqual((await get(owner, '/applications/recruiter')).applications,
    [{ ...receipt, profiles: profile, job_title: list.job.title }]);
  assert.deepEqual((await get(owner, '/applications/recruiter?summary=true')).applications,
    [{ job_id: jobId, status: 'applied', applied_at }]);
  assert.equal((await get(owner, '/applications/' + id)).application.cover_letter, letter);

  // Put the same candidate in both workflows. A reviewer may need the safety
  // report, but that workflow must not join or expose the application.
  await submit(candidate, jobId);
  const { rows: [stored] } = await pool.query(
    'SELECT resume_object_id FROM applications WHERE id=$1', [id]);
  assert.ok(stored.resume_object_id);
  const privateValues = [candidate.profile.id, profile.email, fullName, bio, letter,
    stored.resume_object_id, 'private-candidate.pdf', 'Private fictional applicant'];
  function checkProjection(label, value, omitted) {
    const json = JSON.stringify(value);
    for (const marker of omitted) assert.ok(!json.includes(marker), label + ' contained private information');
  }
  const review = async route => {
    const result = await get(reviewer, '/review/' + route);
    checkProjection(route, result, [...privateValues, id]);
    return result;
  };
  const report = (await review('reports')).reports.find(item => item.job.id === jobId);
  assert.ok(report?.can_review);
  await call(reviewer, 'PATCH', '/review/reports/' + report.id, {
    status: 'dismissed', revision: 1, reason: 'Fictional report review.',
  });
  assert.ok((await review('history')).events.some(event => event.report_id === report.id));
  for (const route of ['overview', 'recruiters', 'jobs', 'reports', 'account-events']) await review(route);
  for (const route of ['/jobs', path]) {
    checkProjection(route, await get(null, route), [...privateValues, id, owner.profile.email]);
  }
  await call(owner, 'PATCH', '/applications/' + id, { status: 'reviewing' });
  const { rows } = await pool.query('SELECT * FROM application_notices WHERE application_id=$1', [id]);
  assert.deepEqual(rows.map(row => row.kind).sort(), ['status', 'submitted']);
  for (const row of rows) {
    assert.equal(row.recipient_digest.length, 32);
    assert.deepEqual(Object.keys(row).sort(), [
      'application_id', 'attempts', 'created_at', 'due_at', 'event_id', 'kind',
      'last_attempt_at', 'outcome', 'recipient_digest', 'status',
    ]);
  }
  checkProjection('notice queue', rows, privateValues);
});

integration('the runtime role has only the expected write columns for applications and reviewer grants', async t => {
  const client = await pool.connect();
  try {
    const { rows: [user] } = await client.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user');
    if (!user.rolsuper) return t.skip('Use a disposable local PostgreSQL superuser for the grant rehearsal.');
    // Match the grant fixture in access-policy.test.js. The temporary role
    // cannot log in, and all changes stay within one rolled-back transaction.
    const role = 'assurance_' + randomUUID().replaceAll('-', '');
    const grants = readFileSync(join(__dirname, '../src/db/runtime-grants.sql'), 'utf8')
      .replaceAll('hireonyx_runtime', role).replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '');
    assert.doesNotMatch(grants, /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im);
    await client.query('BEGIN');
    await client.query('CREATE ROLE ' + role + ' NOLOGIN');
    await client.query(grants);
    await client.query('SET LOCAL ROLE ' + role);
    // FOR SHARE requires an update grant on at least one reviewer column.
    const policy = {
      reviewers: { insert: [], update: ['granted_at'], canDelete: false },
      write_receipts: { insert: ['fingerprint', 'request_key', 'result_id'], update: [], canDelete: true },
      admin_sessions: {
        insert: ['user_id'],
        update: ['attempts', 'expires_at', 'last_counter', 'login_id', 'token_digest', 'window_start'],
        canDelete: false,
      },
      applications: {
        insert: ['cover_letter', 'id', 'job_id', 'job_revision', 'resume_object_id', 'seeker_id'],
        update: ['status'], canDelete: true,
      },
      resume_objects: {
        insert: ['application_id', 'byte_count', 'id'], update: ['attempts', 'due_at', 'phase'], canDelete: true,
      },
      saved_jobs: { insert: ['job_id', 'seeker_id'], update: [], canDelete: true },
    };
    for (const [table, { insert, update, canDelete }] of Object.entries(policy)) {
      const { rows } = await client.query(
        `SELECT attname, has_column_privilege(attrelid,attnum,'INSERT') AS writable,
                has_column_privilege(attrelid,attnum,'UPDATE') AS editable
           FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped`, [table]);
      assert.deepEqual(rows.filter(row => row.writable).map(row => row.attname).sort(), insert, table);
      assert.deepEqual(rows.filter(row => row.editable).map(row => row.attname).sort(), update, table);
      const result = await client.query(
        "SELECT has_table_privilege($1,'DELETE') AS remove, has_table_privilege($1,'TRUNCATE') AS truncate", [table]);
      assert.deepEqual(result.rows[0], { remove: canDelete, truncate: false }, table);
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
