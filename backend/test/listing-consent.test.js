const assert = require('node:assert/strict');
const { applicationForm } = require('./pdf-fixtures');
const { integration, pool, request, signup, app, elevate } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');
const { cleanupNext } = require('../src/services/resumeObjects');

async function listing() {
  const owner = await signup('recruiter');
  const reviewer = await signup();
  const seeker = await signup();
  const company = 'Test transit';
  const membership = await seedCompany(owner, reviewer, company);
  const { rows: [row] } = await pool.query(
    `INSERT INTO jobs(title,company,location,type,description,requirements,recruiter_id,salary_min,salary_max)
     VALUES ('Developer',$1,'Pune','internship','Draft route','React',$2,45000,65000) RETURNING id`,
    [company, owner.profile.id]);
  const approve = () => pool.query(
    "UPDATE jobs SET review_status='approved', reviewed_at=now(), reviewed_by=$1, revision=revision+1 WHERE id=$2",
    [reviewer.profile.id, row.id]);
  await approve();
  const view = () => request('/api/jobs/' + row.id);
  const job = (await view()).body.job;
  const send = (fields = { revision: job.revision }) => request('/api/applications', {
    method: 'POST', token: seeker.token, body: applicationForm({ job_id: job.id, ...fields }),
  });
  return { job, view, send, owner, reviewer, seeker, company, membership, approve };
}

integration('the accepted revision must match the displayed terms before and after the object upload', async t => {
  const { job, view, send, approve } = await listing();
  const bucket = app().locals.resumeBucket;
  const put = bucket.put.bind(bucket);
  const upload = t.mock.method(bucket, 'put');
  for (const value of [undefined, '02', '2.0', '2e0', '0', '-1', '2147483648']) {
    assert.equal((await send(value === undefined ? {} : { revision: value })).status, 400);
  }
  await pool.query("UPDATE jobs SET salary_min=30000 WHERE id=$1", [job.id]);
  await approve();
  const outdated = await send();
  assert.equal(outdated.status, 409);
  assert.equal(outdated.body.code, 'LISTING_CHANGED');
  assert.equal(upload.mock.callCount(), 0);
  const first = (await view()).body.job;
  assert.equal(first.salary_min, 30000);
  let stored;
  upload.mock.mockImplementationOnce(async (id, bytes) => {
    stored = id;
    await put(id, bytes);
    await pool.query("UPDATE jobs SET description='Revised route' WHERE id=$1", [job.id]);
    await approve();
  });
  const interrupted = await send({ revision: first.revision });
  assert.equal(interrupted.status, 409);
  assert.equal(interrupted.body.code, 'LISTING_CHANGED');
  assert.equal((await pool.query('SELECT FROM applications WHERE job_id=$1', [job.id])).rowCount, 0);
  assert.equal((await pool.query('SELECT FROM application_notices')).rowCount, 0);
  assert.equal(await cleanupNext(app()), true);
  await assert.rejects(bucket.get(stored));
  const fresh = (await view()).body.job;
  assert.equal(fresh.description, 'Revised route');
  assert.equal((await send({ revision: fresh.revision })).status, 200);
  assert.equal((await pool.query('SELECT job_revision FROM applications WHERE job_id=$1', [job.id])).rows[0].job_revision, fresh.revision);
});

integration('expired authority blocks public access, new work and applicant reads until both reviews are renewed', async () => {
  const { job, view, send, owner, reviewer, seeker, company, membership } = await listing();
  await elevate(reviewer);
  const submission = (await send()).body.application;
  const requestFor = (person, route, method='GET', body) => request('/api/' + route, { method, body, token: person.token });
  const memberships = async () => (await requestFor(owner,'onboarding')).body.memberships[0];
  const read = person => requestFor(person,'applications/' + submission.id + '/resume');
  assert.equal((await read(owner)).status, 200);
  assert.equal((await memberships()).company_verified, true);
  await pool.query("UPDATE company_memberships SET verified_at=now()-interval '181 days' WHERE id=$1", [membership]);
  const link = await memberships();
  assert.equal(link.company_verified, false);
  assert(Date.parse(link.reverify_at) < Date.now());
  assert.equal((await view()).status, 404);
  assert.equal((await read(owner)).status, 404);
  assert.equal((await read(seeker)).status, 200);
  const { title, location, type, description, requirements } = job;
  assert.equal((await requestFor(owner, 'jobs', 'POST', { title, location, type, description, requirements, company })).status, 403);
  assert.equal((await requestFor(owner, 'onboarding', 'POST', {
    company, position: 'Manager', website: 'https://example.test', evidence: 'Updated fictional details',
  })).status, 200);
  const pending = await memberships();
  assert.equal(pending.review_status, 'pending');
  assert.equal((await requestFor(reviewer,'review/memberships/' + membership, 'PATCH', {
    review_status:'approved', revision:pending.revision, work_email:owner.profile.email, authority_verified:true,
  })).status, 200);
  assert.equal((await view()).status, 404);
  assert.equal((await read(owner)).status, 404);
  const revised = (await requestFor(owner, 'jobs/mine')).body.jobs[0];
  assert.equal(revised.review_status, 'pending');
  assert.equal((await requestFor(reviewer, 'review/jobs/' + job.id,'PATCH', {
    review_status:'approved', revision:revised.revision,
  })).status, 200);
  assert.equal((await view()).status, 200);
  assert.equal((await read(owner)).status, 200);
});
