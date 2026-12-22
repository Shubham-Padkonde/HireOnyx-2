const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { integration, app, pool, request, signup } = require('./helpers');
const { requestReset } = require('../src/services/passwordRecovery');

const password = () => randomBytes(20).toString('hex');
const post = (path, body) => request('/api/auth/' + path, { method: 'POST', body });
const login = user => post('login', { email: user.profile.email, password: user.password });
const me = user => request('/api/auth/me', { token: user.token });

function invite(t, owner, users) {
  const env = {
    STAGING_TEST_USERS: JSON.stringify(users), STAGING_ADMIN_ID: owner.profile.id,
    STAGING_ADMIN_KEY: randomBytes(32).toString('hex'), STAGING_EMAIL_TO: owner.profile.email,
    EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_' + randomUUID(), RESEND_FROM: 'onboarding@resend.dev',
  };
  Object.assign(process.env, env);
  t.after(() => { for (const key of Object.keys(env)) delete process.env[key]; });
}

integration('invitation mode excludes old accounts and sessions without changing passwords, attempts or reset challenges', async t => {
  const owner = await signup();
  const outside = await signup('recruiter');
  const { id, email } = outside.profile;
  const messages = [];
  app().locals.verificationMailer = {
    async sendMail(message) {
      messages.push(message);
      return { accepted: [message.to] };
    },
  };
  t.after(() => { delete app().locals.verificationMailer; });
  await requestReset(app(), email);
  const code = messages[0].text.match(/\b\d{8}\b/)[0];
  // An already issued code can be consumed, but the next send would also be due.
  await pool.query("UPDATE password_challenges SET sent_at=ARRAY[now()-interval '2 minutes'] WHERE user_id=$1", [id]);
  const before = await pool.query('SELECT challenge_id FROM password_challenges WHERE user_id=$1', [id]);
  invite(t, owner, { recruiter: randomUUID(), candidate: randomUUID() });

  const denied = await login(outside);
  assert.equal(denied.status, 401);
  assert.deepEqual(denied.body, (await post('login', { email: 'unknown@example.test', password: password() })).body);
  assert.equal((await me(outside)).status, 403);
  assert.equal((await request('/api/auth/logout', { token: outside.token, method: 'POST' })).status, 403);
  const reset = await post('reset-password', { email, code, newPassword: password() });
  assert.equal(reset.status, 400);
  assert.match(reset.body.error, /Invalid or expired/);
  await requestReset(app(), email);
  assert.equal(messages.length, 1);
  const { rows: [state] } = await pool.query(
    `SELECT login_attempts, session_version, attempts_left, challenge_id=$2 AS unchanged
     FROM users JOIN password_challenges ON user_id=id WHERE id=$1`, [id, before.rows[0].challenge_id]
  );
  assert.deepEqual(state, { login_attempts: 0, session_version: 0, attempts_left: 5, unchanged: true });
  assert.equal((await login(owner)).status, 200);
  assert.equal((await me(owner)).status, 200);
  assert.equal((await me(owner)).body.profile.is_reviewer, false);
  // Single-inbox staging without invitations and normal deployments are unchanged.
  delete process.env.STAGING_TEST_USERS;
  delete process.env.STAGING_ADMIN_ID;
  delete process.env.STAGING_ADMIN_KEY;
  assert.equal((await login(outside)).status, 200);
  assert.equal((await me(outside)).status, 200);
});

integration('invited login and existing sessions match the complete UUID, role and mailbox', async t => {
  const owner = await signup();
  const recruiter = await signup('recruiter');
  const id = recruiter.profile.id;
  const alias = 'recruiter-' + id.slice(0, 8) + '@hireonyx.test';
  const users = { recruiter: id, candidate: randomUUID() };
  invite(t, owner, users);
  assert.equal((await login(recruiter)).status, 401);
  assert.equal((await me(recruiter)).status, 403);
  await pool.query('UPDATE users SET email=$2 WHERE id=$1', [id, alias]);
  await pool.query('UPDATE profiles SET email=$2 WHERE id=$1', [id, alias]);
  recruiter.profile.email = alias;
  assert.equal((await login(recruiter)).status, 200);
  assert.equal((await me(recruiter)).status, 200);
  // The eight-character prefix shown in the alias is not the full identity.
  process.env.STAGING_TEST_USERS = JSON.stringify({ ...users, recruiter: id.slice(0, 8) + randomUUID().slice(8) });
  assert.equal((await login(recruiter)).status, 401);
  assert.equal((await me(recruiter)).status, 403);
  process.env.STAGING_TEST_USERS = JSON.stringify(users);
  await pool.query("UPDATE profiles SET role='seeker' WHERE id=$1", [id]);
  assert.equal((await login(recruiter)).status, 401);
  assert.equal((await me(recruiter)).status, 403);
  process.env.STAGING_ADMIN_ID = randomUUID();
  assert.equal((await login(owner)).status, 401);
  assert.equal((await me(owner)).status, 403);
});
