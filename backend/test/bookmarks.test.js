const assert = require('node:assert/strict');
const { integration, signup, request, pool } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');

integration('private bookmarks respect current visibility, ownership, pagination and concurrent retries', async () => {
  const [owner, reviewer, first, other] = await Promise.all([signup('recruiter'), signup(), signup(), signup()]);
  const membership = await seedCompany(owner, reviewer, 'Peak');
  const { rows } = await pool.query(
    `INSERT INTO jobs (recruiter_id, title, company, location, type, skills_required, salary_min, description, requirements)
     SELECT $1, 'Designer ' || n, 'Peak', 'Bengaluru', 'contract', ARRAY['React',NULL], n*1000, 'Example','Example'
     FROM generate_series(1,14) n RETURNING id`, [owner.profile.id]);
  const [low, high, hidden] = [rows[0].id, rows[12].id, rows[13].id];
  await pool.query("UPDATE jobs SET review_status='approved',reviewed_by=$1,reviewed_at=now() WHERE id<>$2",
    [reviewer.profile.id, hidden]);
  const list = '/api/jobs/shortlist';
  const path = id => '/api/jobs/' + id + '/saved';
  const visit = (url, method = 'GET', who = first) => request(url, { token: who.token, method });
  for (const [url, method] of [[list, 'GET'], [path(low), 'GET'], [path(low), 'POST'], [path(low), 'DELETE']]) {
    assert.equal((await request(url, { method })).status, 401);
    assert.equal((await visit(url, method, owner)).status, 403);
  }
  assert.equal((await visit(path(low) + '?seeker_id=' + other.profile.id, 'POST')).status, 400);
  assert.equal((await request(path(low), { token: first.token, method: 'POST', body: { id: other.profile.id } })).status, 400);
  assert.equal((await visit(path(hidden), 'POST')).status, 404);
  assert.equal((await visit(list + '?view=private')).status, 400);
  assert.equal((await request('/api/jobs?view=saved')).status, 400);
  assert.equal((await request('/api/jobs?match=incorrect')).status, 400);
  const saves = await Promise.all([low, high, low].map(id => visit(path(id), 'POST')));
  for (const res of saves) assert.deepEqual(res.body, { success: true, saved: true });
  assert.equal((await pool.query('SELECT FROM saved_jobs')).rowCount, 2);
  const page = await visit(list + '?limit=1&page=2&view=saved&sort=salary');
  assert.match(page.headers.get('cache-control'), /no-store/);
  assert.equal(page.body.open_total, 13);
  assert.equal(page.body.saved_total, 2);
  assert.equal(page.body.total, 2);
  assert.deepEqual(page.body.jobs.map(j => [j.id, j.saved]), [[low, true]]);
  assert.equal((await visit(list + '?view=saved&minSalary=12000')).body.total, 1);
  assert.equal((await visit(list + '?view=saved', 'GET', other)).body.total, 0);
  assert.equal((await visit(path(low), 'DELETE', other)).body.saved, false);
  assert.equal((await visit(path(low))).body.saved, true);
  const multi = await request('/api/jobs?search=React+Bengaluru+contract&match=all');
  assert.equal(multi.body.total, 13);
  assert.ok(multi.body.jobs.every(j => !('saved' in j)));
  assert.equal((await request('/api/jobs?search=React+Bengaluru')).body.total, 0);
  assert.equal((await request('/api/jobs?search=React+%25&match=all')).body.total, 0);
  await pool.query('UPDATE jobs SET is_active=false WHERE id=$1', [low]);
  assert.equal((await visit(path(low))).body.saved, false);
  assert.equal((await visit(list + '?view=saved')).body.total, 1);
  assert.equal((await visit(path(low), 'POST')).status, 404);
  for (let i = 0; i < 2; i++) assert.equal((await visit(path(low), 'DELETE')).body.saved, false);
  await pool.query("UPDATE company_memberships SET review_status='revoked',review_reason='Authority withdrawn' WHERE id=$1", [membership]);
  assert.equal((await visit(list)).body.total, 0);
  assert.equal((await visit(path(high))).body.saved, false);
  await pool.query('DELETE FROM users WHERE id=$1', [first.profile.id]);
  assert.equal((await pool.query('SELECT FROM saved_jobs')).rowCount, 0);
});
