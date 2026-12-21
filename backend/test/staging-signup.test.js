const assert = require('node:assert/strict');
const { integration, pool, request } = require('./helpers');

integration('owner-only staging rejects external signups without storing profiles or passwords', async t => {
  process.env.STAGING_EMAIL_TO = 'tester@example.test';
  t.after(() => { delete process.env.STAGING_EMAIL_TO; });
  const register = (email,role) => request('/api/auth/signup', {
    method: 'POST', body: { email, role, fullName: 'Demo tester', password: 'temporary-demo-pass' },
  });
  for (const role of ['seeker', 'recruiter']) {
    const result = await register('unrelated@example.test', role);
    assert.equal(result.status, 403);
    assert(!result.body.error.includes(process.env.STAGING_EMAIL_TO));
  }
  assert.equal((await pool.query('SELECT id FROM users')).rowCount, 0);
  assert.equal((await register('Tester@example.test', 'seeker')).status, 200);
  delete process.env.STAGING_EMAIL_TO;
  assert.equal((await register('unrelated@example.test', 'recruiter')).status, 200);
});
