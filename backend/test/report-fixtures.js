const assert = require('node:assert/strict');
const { signup, request, pool, elevate } = require('./helpers');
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
const submit = (user, id, expected, revision = 1) =>
  call(user, 'POST', '/reports', { job_id: id, revision, category: 'fraud' }, expected);
const queue = async user => (await get(user, '/review/reports')).reports;
const reason = 'Independent review of this listing.';
const revoke = { status: 'revoked', reason, revision: 1 };

module.exports = { fixture, call, get, submit, queue, reason, revoke };
