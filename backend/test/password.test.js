const assert = require('node:assert/strict');
const { integration, signup, request, pool, elevate } = require('./helpers');

const change = (token, body) => request('/api/auth/password', { method: 'POST', body, token });
const login = (user, password) => request('/api/auth/login', {
  method: 'POST', body: { email: user.profile.email, password },
});
const me = token => request('/api/auth/me', { token });

integration('changing a password requires the current password and revokes all logins', async () => {
  const user = await signup('recruiter');
  await elevate(user);
  const other = await login(user, user.password);
  assert.equal(other.status, 200);
  const body = { currentPassword: user.password, newPassword: 'fictional replacement phrase' };
  assert.equal((await change(undefined, body)).status, 401);
  assert.equal((await change(user.token, { ...body, currentPassword: 'wrong password' })).status, 403);
  assert.equal((await change(user.token, { ...body, newPassword: user.password })).status, 400);
  assert.equal((await me(user.token)).status, 200);

  const success = await change(user.token, body);
  assert.equal(success.status, 200);
  assert.deepEqual(success.body, { success: true });
  assert.equal((await me(user.token)).status, 401);
  assert.equal((await me(other.body.token)).status, 401);
  assert.equal((await request('/api/review/jobs', { token: user.token })).status, 401);
  assert.equal((await login(user, user.password)).status, 401);
  const fresh = await login(user, body.newPassword);
  assert.equal(fresh.status, 200);
  assert.equal((await me(fresh.body.token)).status, 200);
  const { rows: [account] } = await pool.query('SELECT password_hash, session_version FROM users WHERE id=$1', [user.profile.id]);
  assert.notEqual(account.password_hash, body.newPassword);
  assert.equal(account.session_version, 1);
});

integration('invalid new passwords and unexpected account fields are rejected before an update', async () => {
  const user = await signup();
  for (const payload of [
    { newPassword: 'x'.repeat(14) }, { newPassword: 'é'.repeat(37) }, { newPassword: ' '.repeat(18) },
    { newPassword: 'fictional password\0' }, { newPassword: 'fictional password', id: user.profile.id },
  ]) {
    assert.equal((await change(user.token, { currentPassword: user.password, ...payload })).status, 400);
  }
  assert.equal((await me(user.token)).status, 200);
});

integration('failed changes share a limit across the account but leave other accounts available', async () => {
  const user = await signup();
  const other = await signup();
  const second = await login(user, user.password);
  const bad = { currentPassword: 'incorrect', newPassword: 'another fictional phrase' };
  for (let i = 0; i < 5; i++) assert.equal((await change(user.token, bad)).status, 403);
  const limited = await change(second.body.token, bad);
  assert.equal(limited.status, 429);
  assert(limited.headers.has('retry-after'));
  assert.equal((await change(other.token, bad)).status, 403);
});

integration('concurrent changes cannot overwrite a newer password', async () => {
  const user = await signup();
  const choices = ['Fictional choice one', 'Fictional choice two'];
  const results = await Promise.all(choices.map(newPassword =>
    change(user.token, { currentPassword: user.password, newPassword })
  ));
  const winner = results.findIndex(result => result.status === 200);
  assert.notEqual(winner, -1);
  // A late second request may already have failed the initial session check.
  assert([401, 409].includes(results[1 - winner].status));
  assert.equal((await login(user, choices[winner])).status, 200);
  assert.equal((await login(user, choices[1 - winner])).status, 401);
});
