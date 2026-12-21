const assert = require('node:assert/strict');
const { integration, signup, request, pool, elevate } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');

async function fixture(count = 1) {
  const owner = await signup('recruiter');
  const reviewer = await signup();
  await elevate(reviewer);
  const membership = await seedCompany(owner, reviewer, 'Sample Co');
  const { rows } = await pool.query(
    `INSERT INTO jobs (recruiter_id,title,company,location,type,description,requirements)
     SELECT $1, 'Test intern '||n, 'Sample Co', 'Remote', 'internship', 'Demo', 'Test'
       FROM generate_series(1,$2::int) n RETURNING id`, [owner.profile.id, count]
  );
  await pool.query(
    "UPDATE jobs SET review_status='approved',reviewed_by=$1,reviewed_at=now() WHERE recruiter_id=$2",
    [reviewer.profile.id, owner.profile.id]
  );
  return { owner, reviewer, membership, ids: rows.map(row => row.id) };
}

async function call(user, method, path, body, expected = 200) {
  const response = await request('/api' + path, { token: user?.token, method, body });
  assert.equal(response.status, expected, method + ' ' + path + ' returned ' + response.status);
  return response.body;
}
const get = (user, path, expected) => call(user, 'GET', path, undefined, expected);
const submit = (user, id, expected) => call(user, 'POST', '/reports', { job_id: id, category: 'fraud' }, expected);
const queue = async user => (await get(user, '/review/reports')).reports;
const reason = 'Independent review of this listing.';
const revoke = { status: 'revoked', reason, revision: 1 };

integration('Reports omit reporter identity, require independent decisions and never auto-hide a job', async () => {
  const { owner, reviewer, membership, ids: [id] } = await fixture();
  const reporter = await signup();
  const other = await signup();
  const path = '/jobs/' + id;
  await submit(null, id, 401);
  await submit(owner, id, 403);
  await get(reporter, '/review/reports', 403);
  for (const bad of [
    { category: 'unknown' }, { details: 'x'.repeat(1001) }, { details: 'contact@example.test' },
    { job_id: 'abc' }, { seeker_id: other.profile.id }, { status: 'dismissed' },
  ]) await call(reporter, 'POST', '/reports', { job_id: id, category: 'other', ...bad }, 400);

  const details = 'A payment was requested.';
  await call(reporter, 'POST', '/reports', { job_id: id, category: 'fee_request', details });
  await submit(reporter, id, 409);
  await submit(other, id);
  assert.equal((await get(null, path)).job.id, id);
  assert(!JSON.stringify(await get(owner, '/jobs/mine')).includes(details));
  const reports = await queue(reviewer);
  assert.equal(reports.length, 2);
  assert.equal((await get(reviewer, '/review/overview')).pending_reports, 2);
  assert.equal(reports[0].details, details);
  assert.equal(reports[0].job.id, id);
  for (const privateValue of [reporter.profile.email, reporter.profile.id, other.profile.id, 'seeker_id', 'resume_text']) {
    assert(!JSON.stringify(reports).includes(privateValue));
  }

  await elevate(reporter);
  // A reporter cannot indirectly resolve their own report by suspending the employer.
  await call(reporter, 'PATCH', '/review/accounts/' + owner.profile.id, {
    disabled: true, revision: 0, reason,
  }, 403);
  await elevate(owner);
  for (const conflicted of [owner, reporter]) {
    assert.deepEqual(await queue(conflicted), []);
    await call(conflicted, 'PATCH', '/review/reports/' + reports[0].id, revoke, 403);
    assert.equal((await get(conflicted, '/review/jobs')).jobs[0].can_review, false);
    await call(conflicted, 'PATCH', '/review' + path, { review_status: 'revoked', revision: 1, reason }, 403);
    await call(conflicted, 'PATCH', '/review/memberships/' + membership, {
      review_status: 'revoked', revision: 1, reason,
    }, 403);
  }
  await get(null, path);
  const resolve = '/review/reports/' + reports[0].id;
  await call(reviewer, 'PATCH', resolve, { ...revoke, reason: '' }, 400);
  await call(reviewer, 'PATCH', resolve, { ...revoke, revision: 2 }, 409);
  await call(reviewer, 'PATCH', resolve, revoke);
  await call(reviewer, 'PATCH', resolve, revoke, 409);
  await get(null, path, 404);
  const closed = await queue(reviewer);
  assert(closed.every(report => !report.can_review && report.status === 'revoked' && report.reason === reason));
  assert.equal((await get(reviewer, '/review/overview')).pending_reports, 0);
  const history = (await get(reviewer, '/review/history')).events;
  assert.equal(history.filter(e => e.action === 'report_revoked').length, 2);
  assert(!JSON.stringify(history).includes(reporter.profile.id));
});

integration('Paused jobs cannot receive reports, but existing reports allow one concurrent disposition', async () => {
  const { owner, reviewer, ids: [id] } = await fixture();
  const seeker = await signup();
  await submit(seeker, id);
  const report = (await queue(reviewer)).find(row => row.job.id === id);
  await call(owner, 'PATCH', '/jobs/' + id, { is_active: false });
  await submit(await signup(), id, 404);
  const path = '/api/review/reports/' + report.id;
  const decide = revision => request(path, {
    token: reviewer.token, method: 'PATCH', body: { status: 'dismissed', reason, revision },
  });
  assert.equal((await decide(1)).status, 409);
  const concurrent = await Promise.all([decide(2), decide(2)]);
  assert.deepEqual(concurrent.map(item => item.status).sort(), [200, 409]);
  const history = (await get(reviewer, '/review/history')).events.filter(row => row.report_id === report.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].action, 'report_dismissed');
  await call(owner, 'PATCH', '/jobs/' + id, { is_active: true });
  await get(null, '/jobs/' + id);
});

integration('The rolling report allowance is shared across parallel requests and isolated per seeker', async () => {
  const { ids } = await fixture(6);
  const seeker = await signup();
  const responses = await Promise.all(ids.map(id => request('/api/reports', {
    token: seeker.token, method: 'POST', body: { job_id: id, category: 'other' },
  })));
  assert.equal(responses.filter(result => result.status === 200).length, 5);
  assert.equal(responses.filter(result => result.status === 429).length, 1);
  await submit(await signup(), ids[0]);
});
