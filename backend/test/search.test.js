const { seedCompany } = require('./onboarding-fixtures');
const assert = require('node:assert/strict');
const { integration, signup, request, pool } = require('./helpers');

integration('only temporary database failures on public listing reads advertise a retry', async t => {
  const { token, profile } = await signup('recruiter');
  const origin = process.env.FRONTEND_URL;
  const failure = Object.assign(new Error('private database details'), { code: '57P03' });
  const query = t.mock.method(pool, 'query', async () => { throw failure; });
  query.mock.mockImplementationOnce(async () => { throw new Error('timeout exceeded when trying to connect'); });
  for (const path of ['/api/jobs?limit=1', '/api/jobs/locations', '/api/jobs/' + profile.id]) {
    const response = await request(path, { headers: { Origin: origin } });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('retry-after'), '2');
    assert.equal(response.headers.get('access-control-expose-headers'), 'Retry-After');
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(response.body, { success: false, error: 'Jobs are temporarily unavailable. Please try again shortly.' });
  }
  assert.equal((await request('/api/jobs?limit=invalid')).status, 400);
  assert.equal((await request('/api/jobs/mine')).status, 401);
  assert.equal(query.mock.callCount(), 3, 'no query replay or bypass of input and session checks');
  const log = t.mock.method(console, 'error', () => {});
  for (const [path, method] of [['/api/jobs/mine', 'GET'], ['/api/jobs', 'POST']]) {
    const response = await request(path, { token, method });
    assert.equal(response.status, 500);
    assert.equal(response.headers.has('retry-after'), false);
  }
  failure.code = '42501';
  const denied = await request('/api/jobs');
  assert.equal(denied.status, 500);
  assert.equal(denied.headers.has('retry-after'), false);
  assert.doesNotMatch(JSON.stringify([denied.body, log.mock.calls.map(call => call.arguments)]), /private database details/);
});

integration('job filters never accept account, contact or sign-in data as URL fields', async () => {
  const seeker = await signup();
  for (const path of ['/api/jobs', '/api/jobs/shortlist']) {
    for (const key of ['email', 'password', 'token', 'seeker_id', 'userId', 'constructor']) {
      const result = await request(path + '?location=Pune&' + key + '=private-example', { token: seeker.token });
      assert.equal(result.status, 400, key);
      assert.doesNotMatch(JSON.stringify(result.body), /private-example/);
    }
  }
});

integration('city badges and searches count exactly the same public jobs across aliases and review states', async () => {
  const path = '/api/jobs/locations';
  const empty = { Bengaluru: 0, Pune: 0, Mumbai: 0, Hyderabad: 0, Delhi: 0, Chennai: 0, Kolkata: 0, Remote: 0 };
  assert.deepEqual((await request(path)).body, { success: true, counts: empty });
  assert.equal((await request(path + '?company=private')).status, 400);
  const owner = await signup('recruiter');
  const reviewer = await signup();
  await seedCompany(owner, reviewer, 'City Samples');
  await pool.query(
    `INSERT INTO jobs (recruiter_id,title,company,type,location,description,requirements)
     VALUES ($1,'Regional','City Samples','contract','Bangalore, Karnataka','Fictional','Fictional'),
            ($1,'Distributed','City Samples','remote','Pune','Fictional','Fictional'),
            ($1,'Mixed','City Samples','remote','Work from home','Fictional','Fictional'),
            ($1,'Hidden','City Samples','contract','Mumbai','Fictional','Fictional')`, [owner.profile.id]);
  await pool.query(
    "UPDATE jobs SET review_status='approved',reviewed_by=$1,reviewed_at=now() WHERE recruiter_id=$2 AND title!='Hidden'",
    [reviewer.profile.id, owner.profile.id]);
  const result = await request(path);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { success: true, counts: { ...empty, Bengaluru: 1, Pune: 1, Remote: 2 } });
  for (const [place, count] of Object.entries(result.body.counts)) {
    assert.equal((await request('/api/jobs?location=' + place)).body.total, count);
  }
  await pool.query('UPDATE jobs SET is_active=false WHERE recruiter_id=$1', [owner.profile.id]);
  assert.deepEqual((await request(path)).body.counts, empty);
});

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

integration('salary filters and ordering apply before pagination, without hiding unpriced jobs by default', async () => {
  const owner = await signup('recruiter');
  const reviewer = await signup();
  await seedCompany(owner, reviewer, 'Payworks');
  const { rows } = await pool.query(
    `INSERT INTO jobs (recruiter_id, title, company, type, location, description, requirements,
                       salary_min, salary_max, created_at)
     SELECT $1, title, 'Payworks', 'full-time', city, 'Fictional', 'Fictional', low, high,
            now() - age * interval '1 day'
     FROM (VALUES
       ('Unlisted', 'Bombay', NULL, NULL, 0),
       ('Lower only', 'Bombay', 50000, NULL, 1),
       ('Band', 'Mumbai', 40000, 60000, 2),
       ('Upper only', 'Mumbai', NULL, 60000, 2),
       ('Older', 'Mumbai', 60000, 60000, 3),
       ('Other city', 'Pune', 100000, 2147483647, 4),
       ('Pending', 'Mumbai', 200000, 300000, 5)
     ) AS sample(title, city, low, high, age) RETURNING title,id`, [owner.profile.id]);
  await pool.query(
    "UPDATE jobs SET review_status='approved', reviewed_by=$1, reviewed_at=now() WHERE recruiter_id=$2 AND title!='Pending'",
    [reviewer.profile.id, owner.profile.id]);
  const search = async query => {
    const result = await request('/api/jobs?search=Payworks&types=full-time&' + query);
    assert.equal(result.status, 200);
    return result.body;
  };
  const newest = await search('location=Mumbai');
  assert.deepEqual(await search('location=Mumbai&sort=newest'), newest);
  assert.equal(newest.jobs[0].title, 'Unlisted');
  const ranked = await search('location=Mumbai&sort=salary');
  assert.equal(ranked.total, 5);
  const ties = rows.filter(row => ['Band', 'Upper only'].includes(row.title)).map(row => row.id).sort();
  assert.deepEqual(ranked.jobs.slice(0, 2).map(job => job.id), ties);
  assert.deepEqual(ranked.jobs.slice(2).map(job => job.title), ['Older', 'Lower only', 'Unlisted']);
  const filters = 'location=Mumbai&minSalary=50000&sort=salary&limit=1';
  for (let page = 1; page <= 5; page++) {
    const part = await search(filters + '&page=' + page);
    assert.equal(part.total, 4);
    assert.deepEqual(part.jobs, page <= 4 ? [ranked.jobs[page - 1]] : []);
  }
  assert.equal((await search('location=Mumbai&minSalary=50001')).total, 3);
  assert.equal((await search('location=Mumbai&minSalary=60001')).total, 0);
  assert.deepEqual((await search('minSalary=2147483647')).jobs.map(job => job.title), ['Other city']);
});

integration('pay thresholds and sort order reject malformed, repeated and out-of-range choices', async () => {
  for (const query of [
    'minSalary=', 'minSalary=0', 'minSalary=-1', 'minSalary=1.2', 'minSalary=1e5',
    'minSalary=2147483648', 'minSalary=1&minSalary=2', 'sort=', 'sort=high', 'sort=newest&sort=salary',
  ]) {
    assert.equal((await request('/api/jobs?' + query)).status, 400, query);
  }
});
