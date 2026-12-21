const { seedCompany } = require('./onboarding-fixtures');
const assert = require('node:assert/strict');
const { integration, signup, request, pool } = require('./helpers');

integration('public search returns compact, stable pages and applies filters before pagination', async () => {
  const owner = await signup('recruiter');
  const reviewer = await signup('recruiter');
  await seedCompany(owner, reviewer, 'Demo');
  const { rows } = await pool.query(
    `INSERT INTO jobs (recruiter_id, title, company, type, location, description, requirements, skills_required)
     SELECT $1, CASE n WHEN 51 THEN 'ML Developer' ELSE 'Designer' END, 'Demo', 'internship',
            'Bengaluru', 'Fictional', 'Fictional', ARRAY[null, 'Python']
       FROM generate_series(1, 51) n RETURNING id`, [owner.profile.id]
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

integration('location filters match the city names used by the job links, including work from home', async () => {
  const owner = await signup('recruiter');
  const reviewer = await signup();
  await seedCompany(owner, reviewer, 'Map Demo');
  const pairs = [
    ['Bengaluru', 'Bangalore'], ['Delhi', 'New Delhi'], ['Mumbai', 'Bombay'],
    ['Kolkata', 'Calcutta'], ['Chennai', 'Madras'], ['Remote', 'Work from home'],
  ];
  const locations = pairs.flat();
  await pool.query(
    `INSERT INTO jobs (recruiter_id, title, company, type, location, description, requirements)
      SELECT $1, 'Demo Designer', 'Map Demo', 'contract', city, 'Fictional', 'Fictional'
      FROM unnest($2::text[]) city`, [owner.profile.id, locations]
  );
  await pool.query(
    "UPDATE jobs SET review_status='approved', reviewed_by=$1, reviewed_at=now() WHERE recruiter_id=$2",
    [reviewer.profile.id, owner.profile.id]
  );
  await pool.query(
    `INSERT INTO jobs (recruiter_id, title, company, type, location, description, requirements)
     VALUES ($1, 'Pending', 'Map Demo', 'contract', 'Bombay', 'Fictional', 'Fictional')`, [owner.profile.id]
  );
  for (const pair of pairs) {
    for (const name of pair) {
      const query = new URLSearchParams({ location: name.toUpperCase(), types: 'contract' });
      const response = await request('/api/jobs?' + query);
      assert.equal(response.status, 200);
      assert.equal(response.body.total, 2, name);
      assert.deepEqual(response.body.jobs.map(job => job.location).sort(), [...pair].sort());
    }
  }
  await pool.query(
    `INSERT INTO jobs (recruiter_id, title, company, type, location, description, requirements)
     VALUES ($1, 'Regional', 'Map Demo', 'contract', 'Bengaluru, Karnataka', 'Fictional', 'Fictional')`,
    [owner.profile.id]
  );
  await pool.query(
    "UPDATE jobs SET review_status='approved', reviewed_by=$1, reviewed_at=now() WHERE recruiter_id=$2 AND title='Regional'",
    [reviewer.profile.id, owner.profile.id]
  );
  const region = await request('/api/jobs?' + new URLSearchParams({ location: ' Bangalore, Karnataka ' }));
  assert.equal(region.status, 200);
  assert.deepEqual(region.body.jobs.map(job => job.location), ['Bengaluru, Karnataka']);
});
