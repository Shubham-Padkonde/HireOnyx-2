const assert = require('node:assert/strict');
const { integration, pool, request, signupProof } = require('./helpers');

integration('owner-only staging rejects external signups without storing profiles or passwords', async t => {
  process.env.STAGING_EMAIL_TO = 'tester@example.test';
  t.after(() => { delete process.env.STAGING_EMAIL_TO; });
  const register = (email, role, proof) => request('/api/auth/signup', {
    method: 'POST', body: { email, role, fullName: 'Demo tester', password: 'temporary-demo-pass', ...proof },
  });
  for (const role of ['seeker', 'recruiter']) {
    const send = await request('/api/auth/signup/request', {
      method: 'POST', body: { email: 'unrelated@example.test', role },
    });
    assert.equal(send.status, 403);
    assert(!send.body.error.includes(process.env.STAGING_EMAIL_TO));
    const result = await register('unrelated@example.test', role);
    assert.equal(result.status, 403);
    assert(!result.body.error.includes(process.env.STAGING_EMAIL_TO));
  }
  assert.equal((await pool.query('SELECT id FROM users')).rowCount, 0);
  assert.equal((await pool.query('SELECT FROM signup_challenges')).rowCount, 0);
  const owner = await signupProof({ email: 'Tester@example.test', role: 'seeker' });
  assert.equal((await register('Tester@example.test', 'seeker', owner)).status, 200);
  delete process.env.STAGING_EMAIL_TO;
  const other = await signupProof({ email: 'unrelated@example.test', role: 'recruiter' });
  assert.equal((await register('unrelated@example.test', 'recruiter', other)).status, 200);
});
