const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { integration, pool, request, signup } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');

integration('seekers alone can inspect and permanently withdraw their own applications', async () => {
  const owner = await signup('recruiter');
  const reviewer = await signup('recruiter');
  const seeker = await signup();
  const other = await signup();
  const company = 'Fictional Design Lab';
  await seedCompany(owner, reviewer, company);
  const { rows: [job] } = await pool.query(
    `INSERT INTO jobs (title, company, location, type, description, requirements, recruiter_id)
     VALUES ('Designer', $1, 'Pune', 'internship', 'Design', 'Figma', $2) RETURNING id`,
    [company, owner.profile.id]
  );
  await pool.query(
    "UPDATE jobs SET review_status='approved', reviewed_by=$1, reviewed_at=now() WHERE id=$2",
    [reviewer.profile.id, job.id]
  );

  const form = { job_id: job.id, resume_text: 'Demo résumé\nFigma', cover_letter: 'Cover letter' };
  async function call(user, path, method = 'GET', status = 200, body) {
    const response = await request('/api' + path, { method, token: user?.token, body });
    assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.body;
  }
  const apply = (status, data = form) => call(seeker, '/applications', 'POST', status, data);
  const { application } = await apply(200);
  await apply(409);
  const path = '/submissions/' + application.id;
  const recruiterPath = '/applications/' + application.id;
  const listingPath = '/jobs/' + job.id;
  const counts = async () => {
    const { jobs } = await call(owner, '/jobs/mine');
    return jobs.find(item => item.id === job.id).application_count;
  };

  for (const method of ['GET', 'DELETE']) {
    await call(null, path, method, 401);
    await call(owner, path, method, 403);
    await call(seeker, '/submissions/not-an-id', method, 400);
    const invisible = await call(other, path, method, 404);
    assert.deepEqual(invisible, await call(other, '/submissions/' + randomUUID(), method, 404));
  }
  assert.equal(await counts(), 1);
  await call(owner, recruiterPath, 'PATCH', 200, { status: 'reviewing' });
  await call(owner, listingPath, 'PATCH', 200, { is_active: false });
  const { submission } = await call(seeker, path);
  assert.deepEqual(submission, {
    ...application, ...form, status: 'reviewing',
    full_name: seeker.profile.full_name, email: seeker.profile.email,
  });
  assert.equal((await call(owner, recruiterPath)).application.resume_text, form.resume_text);

  // Two concurrent withdrawals affect one row. Neither response repeats private data.
  const withdrawals = await Promise.all([1, 2].map(() =>
    request('/api' + path, { method: 'DELETE', token: seeker.token })
  ));
  assert.deepEqual(withdrawals.map(r => r.status).sort(), [200, 404]);
  assert.deepEqual(withdrawals.find(r => r.status === 200).body, { success: true });
  assert.equal((await pool.query('SELECT FROM applications WHERE id=$1', [application.id])).rowCount, 0);

  await call(seeker, path, 'GET', 404);
  await call(owner, recruiterPath, 'GET', 404);
  await call(owner, recruiterPath, 'PATCH', 404, { status: 'selected' });
  assert.deepEqual((await call(seeker, '/applications/mine')).applications, []);
  assert.equal((await call(seeker, '/applications/check/' + job.id)).application, null);
  assert.deepEqual((await call(owner, '/applications/recruiter')).applications, []);
  assert.deepEqual((await call(owner, '/applications/recruiter?summary=true')).applications, []);
  assert.deepEqual((await call(owner, listingPath + '/applicants')).applicants, []);
  assert.equal(await counts(), 0);

  // Reapplication follows normal visibility and duplicate rules. A late retry
  // using the old ID cannot delete the replacement or another seeker's row.
  await apply(409);
  await call(owner, listingPath, 'PATCH', 200, { is_active: true });
  const replacement = (await apply(200, { job_id: job.id, resume_text: 'New résumé' })).application;
  const second = (await call(other, '/applications', 'POST', 200, form)).application;
  assert.notEqual(replacement.id, application.id);
  await call(seeker, path, 'DELETE', 404);
  await apply(409);
  assert.equal(await counts(), 2);
  const replacementPath = '/submissions/' + replacement.id;
  assert.equal((await call(seeker, replacementPath)).submission.cover_letter, null);
  await call(seeker, replacementPath, 'DELETE');
  assert.equal(await counts(), 1);
  assert.equal((await call(other, '/submissions/' + second.id)).submission.resume_text, form.resume_text);
});
