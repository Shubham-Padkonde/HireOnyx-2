const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { randomUUID } = require('node:crypto');
const { integration, signup, signupProof, pool, request } = require('./helpers');
const { createApp } = require('../server');

const post = (path, body, token) => request('/api/auth/' + path, { method: 'POST', body, token });
const me = token => request('/api/auth/me', { token });

test('remote database connections verify certificates even with conflicting URL options', () => {
  const remote = pool.connectionOptions('postgres://localhost:password@db.example.test/db?sslmode=disable&host=localhost');
  assert.deepEqual(remote.ssl, { rejectUnauthorized: true });
  assert.equal(remote.host, 'db.example.test');
  assert.equal(pool.connectionOptions('postgres://postgres@127.0.0.1/db').ssl, false);
  const neon = pool.connectionOptions('postgres://app:example@ep-app.aws.neon.tech/db?sslmode=disable');
  assert.deepEqual(neon.ssl, { rejectUnauthorized: true });
  assert.equal(neon.enableChannelBinding, true);
  assert.equal(neon.max, 4);
  assert.equal(neon.idleTimeoutMillis, 10000);
  assert.throws(() => pool.connectionOptions('postgres://app@ep-app-pooler.aws.neon.tech/db'), /direct Neon/);
  assert.throws(() => pool.connectionOptions('postgres://app:secret@host name/db'),
    err => !('input' in err) && !err.message.includes('secret'));
});

test('startup rejects missing or sample JWT secrets', () => {
  const previous = process.env.JWT_SECRET;
  try {
    for (const secret of ['', 'short', 'replace_with_a_long_random_string', 'ab'.repeat(32), ' ' + previous]) {
      process.env.JWT_SECRET = secret;
      assert.throws(createApp, /JWT_SECRET/);
    }
  } finally { process.env.JWT_SECRET = previous; }
});

integration('signup enforces role, typed fields, password limits and normalized uniqueness', async () => {
  const account = { email: '  Demo@Example.test ', password: 'New fictional password', fullName: ' Demo User ', role: 'seeker' };
  const proof = await signupProof(account);
  for (const bad of [
    { role: 'reviewer' }, { is_reviewer: true }, { fullName: ' ' }, { fullName: 'A\u202eB' },
    { email: ['demo@example.test'] }, { password: 'short' }, { password: 'é'.repeat(37) },
  ]) assert.equal((await post('signup', { ...account, ...proof, ...bad })).status, 400);

  const { body, status } = await post('signup', { ...account, ...proof });
  assert.equal(status, 200);
  assert.equal(body.profile.email, 'demo@example.test');
  assert.equal(body.profile.full_name, 'Demo User');
  assert.equal(body.profile.is_reviewer, false);
  assert.equal(body.profile.email_verified, true);
  assert.equal((await me(body.token)).body.profile.email_verified, true);
  assert.equal(body.profile.password_hash, undefined);
  // Don't disclose an existing account until a new code proves mailbox control.
  await pool.query("UPDATE signup_challenges SET sent_at=ARRAY[now()-interval '2 minutes'] WHERE challenge_id=$1",
    [proof.challengeId]);
  const duplicate = { ...account, email: 'demo@example.test', role: 'recruiter', password: randomUUID(), fullName: 'Other' };
  const next = await signupProof(duplicate);
  assert.notEqual(next.challengeId, proof.challengeId);
  assert.equal((await post('signup', { ...duplicate, ...next, code: next.code === '00000000' ? '11111111' : '00000000' })).status, 400);
  assert.equal((await post('signup', { ...duplicate, ...next })).status, 409);
  assert.equal((await post('signup', { ...duplicate, ...next })).status, 400);
  const original = await post('login', { email: account.email, password: account.password });
  assert.equal(original.body.profile.role, 'seeker');
  assert.equal(original.body.profile.full_name, 'Demo User');
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id=$1', [body.profile.id]);
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].password_hash, account.password);
});

integration('login, live reviewer removal and server-side logout of all sessions', async () => {
  const { token, profile, password } = await signup('recruiter');
  await pool.query('INSERT INTO reviewers(user_id) VALUES ($1)', [profile.id]);
  const { body, status } = await post('login', { email: profile.email.toUpperCase(), password });
  assert.equal(status, 200);
  assert.equal(body.profile.is_reviewer, true);
  assert.equal(body.profile.password_hash, undefined);
  assert.equal((await me(token)).body.profile.is_reviewer, true);
  await pool.query('DELETE FROM reviewers WHERE user_id=$1', [profile.id]);
  assert.equal((await me(body.token)).body.profile.is_reviewer, false);
  assert.equal((await post('logout', undefined, body.token)).status, 200);
  assert.equal((await me(token)).status, 401);
  assert.equal((await me(body.token)).status, 401);
  const fresh = await post('login', { email: profile.email, password });
  assert.equal((await me(fresh.body.token)).status, 200);
  await pool.query('DELETE FROM users WHERE id=$1', [profile.id]);
  assert.equal((await me(fresh.body.token)).status, 401);
});

integration('rejects expired tokens, inconsistent scope, invalid signatures and stale token format', async () => {
  const { profile } = await signup();
  const settings = { subject: profile.id, issuer: 'hireonyx-api', audience: 'hireonyx-web', expiresIn: '1h' };
  const secret = process.env.JWT_SECRET;
  for (const token of [
    undefined, 'invalid',
    jwt.sign({ version: 0 }, secret, { ...settings, expiresIn: -5 }),
    jwt.sign({ version: 0 }, secret, { ...settings, audience: 'other' }),
    jwt.sign({ version: 0 }, secret, { ...settings, algorithm: 'HS384' }),
    jwt.sign({ version: 0 }, randomUUID(), settings),
    jwt.sign({ id: profile.id, role: profile.role }, secret),
  ]) assert.equal((await me(token)).status, 401);
});

integration('CORS, no-store, malformed and large requests fail safely', async () => {
  const path = '/api/health';
  const denied = await request(path, { headers: { Origin: 'https://other.example.test' } });
  assert.equal(denied.status, 403);
  const allowed = await request(path, { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal(allowed.headers.get('cache-control'), 'no-store');
  const malformed = await post('login', '{"secret":');
  assert.equal(malformed.status, 400);
  assert(!JSON.stringify(malformed.body).includes('secret'));
  assert.equal((await post('login', { value: 'z'.repeat(270000) })).status, 413);
});

integration('rate limits repeated invalid sign-ins', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await post('login', {})).status, 401);
  const limited = await post('login', {});
  assert.equal(limited.status, 429);
  assert(limited.headers.has('retry-after'));
});
