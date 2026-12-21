const assert = require('node:assert/strict');
const { applicationForm } = require('./pdf-fixtures');
const { integration, pool, request, signup, elevate, verifyMailbox } = require('./helpers');

const listing = {
  title: 'Junior engineer', company: 'Fictional Studio', type: 'internship',
  location: 'Remote', description: 'Maintain our demo.', requirements: 'React and CSS',
  skills_required: ['React', 'CSS'], salary_min: 0, salary_max: 10000,
};

integration('Only open, independently approved listings for that exact employer accept applications', async () => {
  const owner = await signup('recruiter');
  const reviewer = await signup('recruiter');
  const seeker = await signup('seeker');
  const second = await signup('seeker');

  async function call(user, method, path, body, expected = 200) {
    const response = await request('/api' + path, { token: user?.token, method, body });
    assert.equal(response.status, expected, method + ' ' + path + ' returned ' + response.status + ' ' + (response.body.error || ''));
    return response.body;
  }
  const post = (body, status) => call(owner, 'POST', '/jobs', body, status);
  const patch = (user, path, body, status) => call(user, 'PATCH', path, body, status);
  const get = (user, path, status) => call(user, 'GET', path, undefined, status);


  await get(null, '/review/jobs', 401);
  await get(owner, '/review/jobs', 403);
  await call(seeker, 'POST', '/jobs', listing, 403);
  for (const bad of [
    { title: ' ' }, { requirements: true }, { company: 'X\0Y' }, { salary_min: -1 },
    { salary_min: 10001 }, { salary_max: 2147483648 }, { skills_required: [''] },
    { skills_required: Array(51).fill('CSS') }, { skills_required: [[]] },
    { type: 'unknown' }, { review_status: 'approved' }, { recruiter_id: reviewer.profile.id },
  ]) await post({ ...listing, ...bad }, 400);

  const company = {
    company: listing.company, position: 'Hiring lead', website: 'https://studio.example.test',
    evidence: 'Fictional hiring authorization',
  };
  await post(listing, 403);
  await verifyMailbox(owner);
  const { membership_id } = await call(owner, 'POST', '/onboarding', company);
  await post(listing, 403);
  await elevate(owner);
  await elevate(reviewer);
  const membership = '/review/memberships/' + membership_id;
  const checked = {
    review_status: 'approved', revision: 1, authority_verified: true, work_email: owner.profile.email,
  };
  await patch(owner, membership, checked, 403);
  await patch(reviewer, membership, { ...checked, authority_verified: false }, 400);
  await patch(reviewer, membership, { ...checked, work_email: 'other@example.test' }, 409);
  await patch(reviewer, membership, checked);
  const { job } = await post(listing);
  assert.equal(job.review_status, 'pending');
  assert.equal(job.salary_min, 0);
  const mine = (await get(owner, '/jobs/mine')).jobs.find(j => j.id === job.id);
  assert.equal(mine.company_verified, true);
  assert.equal(mine.review_status, 'pending');
  const path = '/jobs/' + job.id;
  const reviewPath = '/review' + path;
  const approve = { review_status: 'approved', revision: job.revision };
  const fields = { job_id: job.id, revision: job.revision, cover_letter: 'Example.' };
  const apply = (user, status) => call(user, 'POST', '/applications', applicationForm(fields), status);
  const count = async () => (await pool.query(
    'SELECT COUNT(*)::int AS n FROM applications WHERE job_id = $1', [job.id]
  )).rows[0].n;
  async function unavailable(existingCount = 0) {
    assert.equal((await get(null, '/jobs')).jobs.some(j => j.id === job.id), false);
    await get(null, path, 404);
    await apply(second, 409);
    assert.equal(await count(), existingCount);
  }

  await unavailable();
  await patch(owner, reviewPath, approve, 403);
  await patch(owner, path, { ...approve, is_active: true }, 400);
  await patch(owner, path, { is_active: 'true' }, 400);
  await patch(reviewer, path, { is_active: true }, 404);

  // Neither another company nor another account inherits this link.
  await post({ ...listing, company: 'Other Studio' }, 403);
  await verifyMailbox(reviewer);
  await call(reviewer, 'POST', '/jobs', listing, 403);
  await patch(reviewer, reviewPath, { review_status: 'rejected', revision: 1 }, 400);
  await patch(reviewer, reviewPath, { review_status: 'rejected', revision: 1, reason: 'Clarify the role.' });
  await patch(owner, path, { is_active: false });
  await patch(owner, path, { is_active: true });
  await unavailable();

  await patch(reviewer, reviewPath, approve, 409);
  const { job: revised } = await call(owner, 'POST', path + '/resubmit', { ...listing, description: 'Updated' });
  assert.equal(revised.review_status, 'pending');
  await patch(reviewer, reviewPath, approve, 409);
  await patch(reviewer, reviewPath, { ...approve, revision: revised.revision });
  assert.equal((await get(null, '/jobs')).jobs.some(j => j.id === job.id), true);
  const visible = (await get(null, path)).job;
  assert.equal(visible.id, job.id);
  assert.equal(visible.revision, revised.revision + 1);
  fields.revision = visible.revision;
  assert(!('recruiter_id' in visible));
  assert(!('recruiter_email' in visible));
  await patch(owner, path, { is_active: false }); // form was already open
  await unavailable();
  await patch(owner, path, { is_active: true });
  const expired = await apply(seeker, 409);
  assert.equal(expired.code, 'LISTING_CHANGED');
  fields.revision = (await get(null, path)).job.revision;

  for (const bad of [
    { job_id: 'not-a-uuid' }, { resume_text: {} }, { resume_text: '   ' },
    { resume_text: 'x'.repeat(30001) }, { cover_letter: 'x'.repeat(5001) },
    { status: 'selected' }, { seeker_id: second.profile.id },
  ]) {
    const invalid = { ...fields, ...bad };
    await call(seeker, 'POST', '/applications', applicationForm(invalid), 400);
    await call(seeker, 'POST', '/applications', { resume_text: 'A fictional applicant.', ...invalid }, 400);
  }
  const submitted = (await apply(seeker)).application;
  assert.equal(submitted.status, 'applied');
  await apply(seeker, 409);
  assert.equal(await count(), 1);

  const detail = '/applications/' + submitted.id;
  await get(reviewer, detail, 404);
  await get(reviewer, detail + '/resume', 404);
  await get(reviewer, path + '/applicants', 404);
  await patch(reviewer, detail, { status: 'selected' }, 404);
  await get(second, detail, 403);
  assert.equal((await get(second, '/applications/check/' + job.id)).application, null);
  assert.deepEqual((await get(owner, '/applications/recruiter?summary=true')).applications,
    [{ job_id: job.id, status: 'applied', applied_at: submitted.applied_at }]);
  for (const row of [
    submitted,
    (await get(owner, path + '/applicants')).applicants[0],
    (await get(owner, '/applications/recruiter')).applications[0],
    (await get(seeker, '/applications/mine')).applications[0],
    (await get(seeker, '/applications/check/' + job.id)).application,
  ]) {
    assert.equal(row.id, submitted.id);
    assert(!('resume_text' in row || 'resume_pdf' in row || 'cover_letter' in row));
  }

  await patch(owner, path, { is_active: false });
  const { application } = await get(owner, detail);
  assert.equal(application.resume_text, null);
  assert.equal(application.has_resume_pdf, true);
  assert.equal(application.cover_letter, fields.cover_letter);
  assert(!('resume_pdf' in application));
  const resume = await get(owner, detail + '/resume');
  assert(Buffer.isBuffer(resume));
  await patch(owner, detail, { status: 'reviewing' });
  assert.equal((await get(seeker, '/applications/mine')).applications[0].jobs.available, false);
  await patch(owner, path, { is_active: true });
  await patch(reviewer, membership, { review_status: 'revoked', revision: 2, reason: 'Authorization withdrawn.' });
  await unavailable(1);
  await get(owner, detail, 404);
  await get(owner, detail + '/resume', 404);
  assert.deepEqual(await get(seeker, detail + '/resume'), resume);
  await get(owner, path + '/applicants', 404);
  await patch(owner, detail, { status: 'selected' }, 404);
  assert.deepEqual((await get(owner, '/applications/recruiter')).applications, []);

  const events = await pool.query(
    'SELECT action, reviewer_id FROM review_events WHERE membership_id = $1 ORDER BY id',
    [membership_id]
  );
  assert.deepEqual(events.rows.map(row => row.action),
    ['company_verified', 'job_rejected', 'job_approved', 'company_revoked', 'job_revoked']);
  assert(events.rows.every(row => row.reviewer_id === reviewer.profile.id));

  await call(owner, 'POST', '/onboarding', company);
  await patch(reviewer, membership, { ...checked, revision: 4 });
  // Restoring company approval never restores old listings or résumé access.
  await unavailable(1);
  await get(owner, detail, 404);
  await get(owner, detail + '/resume', 404);
  assert.deepEqual(await get(seeker, detail + '/resume'), resume);
  await call(owner, 'POST', path + '/resubmit', listing, 409);
  const fresh = (await post(listing)).job;
  await patch(reviewer, '/review/jobs/' + fresh.id, approve);
  // Confirm that both the listing row and the membership backing public_jobs
  // are locked when a concurrent application reaches the database.
  const applyDirectly = (client, id) => client.query(
    'INSERT INTO applications (job_id, seeker_id, resume_text) VALUES ($1, $2, $3)',
    [fresh.id, id, 'Test']
  );
  await assert.rejects(applyDirectly(pool, owner.profile.id), { code: 'HX001' });
  await checkConcurrentClosure(
    'UPDATE jobs SET is_active = false WHERE id = $1', fresh.id,
    client => applyDirectly(client, second.profile.id)
  );
  await patch(owner, '/jobs/' + fresh.id, { is_active: true });
  await checkConcurrentClosure(
    `SELECT revoke_recruiter_memberships(recruiter_id, verified_by, 'Testing revocation.', id)
     FROM company_memberships WHERE id = $1`, membership_id,
    client => applyDirectly(client, second.profile.id)
  );
  assert.equal(await count(), 1);
  assert.equal((await pool.query('SELECT FROM applications WHERE job_id=$1', [fresh.id])).rowCount, 0);
  await pool.query('DELETE FROM reviewers WHERE user_id=$1', [reviewer.profile.id]);
  await get(reviewer, '/review/jobs', 403);
});

async function checkConcurrentClosure(sql, targetId, submit) {
  const writer = await pool.connect();
  const applicant = await pool.connect();
  try {
    const { rows: [{ pid }] } = await applicant.query('SELECT pg_backend_pid() AS pid');
    await writer.query('BEGIN');
    await writer.query(sql, [targetId]);
    const submission = submit(applicant).catch(error => error);
    let waiting = false;
    for (let i = 0; i < 50 && !waiting; i++) {
      const { rows } = await writer.query(
        'SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS waiting', [pid]
      );
      waiting = rows[0].waiting;
      if (!waiting) await new Promise(resolve => setTimeout(resolve, 10));
    }
    await writer.query('COMMIT');
    assert.equal((await submission).code, 'HX001');
    assert(waiting, 'application should have waited for the change to commit');
  } finally {
    await writer.query('ROLLBACK');
    writer.release();
    applicant.release();
  }
}
