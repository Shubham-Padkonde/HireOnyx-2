const assert = require('node:assert/strict');
const { integration, signup, request, pool } = require('./helpers');
const { reserveCall } = require('../src/services/modelScorer');

function post(token, route, body) {
  return request('/api/ai/' + route, { token, method: 'POST', body });
}

integration('AI routes require an authenticated seeker before processing uploads or scores', async () => {
  const recruiter = await signup('recruiter');
  for (const [token, expected] of [[undefined, 401], [recruiter.token, 403]]) {
    assert.equal((await request('/api/ai/health', { token })).status, expected);
    for (const route of ['parse-resume', 'match-jobs', 'match-single']) {
      assert.equal((await post(token, route, {})).status, expected);
    }
  }
});

integration('only the current open listings can be compared, with bounded, typed input', async () => {
  const seeker = await signup('seeker');
  const owner = await signup('recruiter');
  const reviewer = await signup('recruiter');
  const profile = { skills: ['React'] };
  const { rows } = await pool.query(
    `INSERT INTO jobs (recruiter_id, title, company, type, location, description, requirements, skills_required)
     SELECT $1, 'Engineer ' || n, 'Demo Co', 'internship', 'Remote', 'Example', 'Example', ARRAY['React','CSS']
       FROM generate_series(1, 51) AS n RETURNING id`,
    [owner.profile.id]
  );
  const ids = rows.map(row => row.id);
  const jobId = ids[0];
  const single = body => post(seeker.token, 'match-single', body);
  const batch = body => post(seeker.token, 'match-jobs', body);
  assert.equal((await single({ profile, jobId })).status, 404);
  await pool.query(
    'UPDATE company_memberships SET verified_email=$1, verified_by=$2, verified_at=now() WHERE recruiter_id=$3',
    [owner.profile.email, reviewer.profile.id, owner.profile.id]
  );
  await pool.query(
    "UPDATE jobs SET review_status='approved', reviewed_by=$1, reviewed_at=now() WHERE recruiter_id=$2",
    [reviewer.profile.id, owner.profile.id]
  );
  for (const bad of [
    { profile: { skills: 'React' } }, { profile: { skills: [null] } }, { profile: { skills: [' '] } },
    { profile: { ...profile, rawText: 'Private data' } }, { jobId: 42 }, { useAI: 'false' },
    { job: { skills_required: ['React'] } },
  ]) {
    assert.equal((await single({ profile, jobId, ...bad })).status, 400);
  }
  const result = await single({ profile, jobId });
  assert.equal(result.status, 200);
  assert.equal(result.body.match.matchScore, 50);
  assert.equal(result.body.match.aiAvailable, false);
  assert.equal((await batch({ profile, jobIds: ids })).status, 400);
  assert.equal((await batch({ profile, jobIds: [jobId, jobId] })).status, 400);
  assert.equal((await batch({ profile, jobIds: [jobId], useAI: true })).status, 400);
  const page = await batch({ profile, jobIds: ids.slice(0, 50) });
  assert.equal(page.status, 200);
  assert.equal(page.body.matches.length, 50);
  assert(page.body.matches.every(item => item.matchScore === 50 && item.aiAvailable === false));

  await pool.query('UPDATE jobs SET is_active=false WHERE id=$1', [jobId]);
  assert.equal((await single({ profile, jobId })).status, 404);
  assert.equal((await batch({ profile, jobIds: ids.slice(0, 2) })).status, 404);
});

integration('concurrent model reservations share a UTC daily limit in PostgreSQL', async () => {
  const grants = await Promise.all(Array.from({ length: 12 }, () => reserveCall(3)));
  assert.equal(grants.filter(Boolean).length, 3);
  const usage = await pool.query("SELECT calls FROM ai_daily_usage WHERE usage_day=(now() AT TIME ZONE 'UTC')::date");
  assert.equal(usage.rows[0].calls, 3);
});

integration('processing quota is per seeker', async () => {
  const a = await signup('seeker');
  const b = await signup('seeker');
  const health = token => request('/api/ai/health', { token });
  for (let i = 0; i < 20; i++) assert.equal((await health(a.token)).status, 200);
  assert.equal((await health(a.token)).status, 429);
  assert.equal((await health(b.token)).status, 200);
});
