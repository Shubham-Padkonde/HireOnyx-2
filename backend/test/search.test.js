const assert = require('node:assert/strict');
const { integration, signup, request, pool } = require('./helpers');

integration('public search returns compact, stable pages and applies filters before pagination', async () => {
  const owner = await signup('recruiter');
  const reviewer = await signup('recruiter');
  const { rows } = await pool.query(
    `INSERT INTO jobs (recruiter_id, title, company, type, location, description, requirements, skills_required)
     SELECT $1, CASE n WHEN 51 THEN 'ML Developer' ELSE 'Designer' END, 'Demo', 'internship',
            'Bengaluru', 'Fictional', 'Fictional', ARRAY[null, 'Python']
       FROM generate_series(1, 51) n RETURNING id`, [owner.profile.id]
  );
  await pool.query(
    'UPDATE company_memberships SET verified_email=$1, verified_by=$2, verified_at=now() WHERE recruiter_id=$3',
    [owner.profile.email, reviewer.profile.id, owner.profile.id]
  );
  await pool.query(
    "UPDATE jobs SET review_status='approved', reviewed_by=$1, reviewed_at=now() WHERE recruiter_id=$2",
    [reviewer.profile.id, owner.profile.id]
  );
  const search = async query => {
    const response = await request('/api/jobs?' + query);
    assert.equal(response.status, 200);
    return response.body;
  };
  const first = await search('limit=50');
  const second = await search('limit=50&page=2');
  assert.equal(first.total, 51);
  assert.equal(first.jobs.length, 50);
  assert.equal(second.jobs.length, 1);
  assert.deepEqual([...first.jobs, ...second.jobs].map(j => j.id), rows.map(j => j.id).sort());
  for (const field of ['description', 'requirements', 'recruiter_id']) assert(!(field in first.jobs[0]));
  for (const role of ['data', 'engineer']) {
    const result = await search('role=' + role + '&types=internship,contract&location=bangalore&search=python');
    assert.equal(result.total, 1);
    assert.equal(result.jobs[0].title, 'ML Developer');
  }
  assert.equal((await search('search=%25')).total, 0);
  assert.equal((await search('types=remote')).total, 0);
  for (const invalid of ['limit=51', 'page=-1', 'types=unknown', 'role=x', 'page=1&page=2']) {
    assert.equal((await request('/api/jobs?' + invalid)).status, 400);
  }
});
