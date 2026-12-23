const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { integration, pool, request, signup } = require('./helpers');
const { checkRuntime } = require('../src/db/check-hosting');
const { passwordError } = require('../src/controllers/auth.controller');
const { lockReviewer } = require('../src/middleware/admin.middleware');
const { createApp } = require('../server');

test('frontend configuration must name one exact origin', t => {
  const original = process.env.FRONTEND_URL;
  const database = process.env.DATABASE_URL;
  process.env.DATABASE_URL ||= 'postgres://localhost/unused_test';
  t.after(() => {
    process.env.FRONTEND_URL = original;
    process.env.DATABASE_URL = database;
  });
  for (const setting of ['https://app.example.test/path', 'https://app.example.test/?next=home',
    'https://example@app.example.test', 'https://app.example.test/#account']) {
    process.env.FRONTEND_URL = setting;
    assert.throws(createApp, /Invalid frontend origin/);
  }
});

test('a waiting review transaction rechecks both deadlines after acquiring its lock', async t => {
  const id = randomUUID();
  const previous = process.env.ADMIN_TOTP_SECRETS;
  t.after(() => {
    if (previous === undefined) delete process.env.ADMIN_TOTP_SECRETS;
    else process.env.ADMIN_TOTP_SECRETS = previous;
  });
  process.env.ADMIN_TOTP_SECRETS = JSON.stringify({ [id]: new (require('otpauth').Secret)({ size: 20 }).base32 });
  const start = 1760000000000;
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const req = { user: { id, is_reviewer: true }, adminDigest: Buffer.alloc(32), expiresAt: start / 1000 + 60 };
  let deadline = new Date(start + 1000);
  const db = { async query() {
    t.mock.timers.tick(1000);
    return { rowCount: 1, rows: [{ expires_at: deadline }] };
  } };
  assert.equal(await lockReviewer(db, req), false);
  deadline = new Date(start + 60000);
  assert.equal(await lockReviewer(db, req), true);
  req.expiresAt = start / 1000 + 3;
  assert.equal(await lockReviewer(db, req), false);
});

test('new passwords reject an exact account name or predictable full value, not words within a phrase', () => {
  const email = 'fictional-person@example.test';
  for (const value of [email.toUpperCase(), 'fictional-person', 'x'.repeat(20), 'hireonyxpassword']) {
    assert.match(passwordError(value, email), /predictable/);
  }
  assert.equal(passwordError('Fictional-person writing a story', email), null);
});

integration('an account cooldown is fixed, independent of other users and cleared by a successful login', async () => {
  const user = await signup();
  const other = await signup();
  const login = person => request('/api/auth/login', { method: 'POST',
    body: { email: person.profile.email.toUpperCase(), password: person.password } });
  const id = user.profile.id;
  const state = async () => (await pool.query('SELECT login_window_started_at,login_attempts FROM users WHERE id=$1', [id])).rows[0];
  assert.equal((await login({ ...user, password: randomUUID() })).status, 401);
  assert.equal((await state()).login_attempts, 1);
  assert.equal((await state()).login_window_started_at instanceof Date, true);
  const { rows: [initial] } = await pool.query(
    'UPDATE users SET login_attempts=10, login_window_started_at=now() WHERE id=$1 RETURNING login_window_started_at', [id]);
  assert.equal((await login(user)).status, 401);
  assert.deepEqual(await state(), { ...initial, login_attempts: 10 });
  assert.equal((await login(other)).status, 200);
  await pool.query("UPDATE users SET login_window_started_at=now()-interval '6 minutes' WHERE id=$1", [id]);
  assert.equal((await login(user)).status, 200);
  assert.deepEqual(await state(), { login_window_started_at: null, login_attempts: 0 });
});

integration('a normal password change clears any sign-in cooldown', async () => {
  const user = await signup();
  await pool.query('UPDATE users SET login_attempts=10, login_window_started_at=now() WHERE id=$1', [user.profile.id]);
  const result = await request('/api/auth/password', { token: user.token, method: 'POST',
    body: { currentPassword: user.password, newPassword: randomUUID() } });
  assert.equal(result.status, 200);
  const { rows: [row] } = await pool.query('SELECT login_attempts, login_window_started_at FROM users WHERE id=$1', [user.profile.id]);
  assert.deepEqual(row, { login_attempts: 0, login_window_started_at: null });
});

// CI uses a disposable cluster. The temporary role and all grants are rolled
// back together, even if a regression interrupts this test.
integration('the documented API role passes preflight and protected history stays append-only', async t => {
  const client = await pool.connect();
  try {
    const { rows: [account] } = await client.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user');
    if (!account.rolsuper) return t.skip('Grant rehearsal requires an isolated superuser test cluster.');
    const role = 'test_runtime_' + randomUUID().replaceAll('-', '');
    const grants = readFileSync(join(__dirname, '../src/db/runtime-grants.sql'), 'utf8')
      .replaceAll('hireonyx_runtime', role).replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '');
    await client.query('BEGIN');
    await client.query('CREATE ROLE ' + role + ' NOLOGIN');
    await client.query(grants);
    await client.query(grants);
    await client.query('SET LOCAL ROLE ' + role);
    await checkRuntime(client);
    // The normal API login must reject a staging database when the invitation
    // settings are removed. Rehearse this as the restricted role in one
    // transaction, without altering the database used for the grant tests.
    await client.query('SAVEPOINT invitations');
    const ids = { recruiter: randomUUID(), candidate: randomUUID() };
    const invited = {
      STAGING_TEST_USERS: JSON.stringify(ids), STAGING_EMAIL_TO: 'operator@example.test',
      EMAIL_PROVIDER: 'resend', RESEND_FROM: 'onboarding@resend.dev', RESEND_API_KEY: 're_fake',
    };
    await assert.rejects(checkRuntime(client, invited), /database isolation/);
    await client.query('RESET ROLE');
    for (const [name, id] of Object.entries(ids)) {
      const email = name + '-' + id.slice(0, 8) + '@hireonyx.test';
      await client.query("INSERT INTO users (id,email,password_hash) VALUES ($1,$2,'!invite-no-login')", [id, email]);
      await client.query("INSERT INTO profiles (id,full_name,email,role) VALUES ($1,'Invite',$2,$3)",
        [id, email, name === 'candidate' ? 'seeker' : 'recruiter']);
    }
    await client.query('SET LOCAL ROLE ' + role);
    await checkRuntime(client, invited);
    await assert.rejects(checkRuntime(client, {}), /database isolation/);
    await assert.rejects(checkRuntime(client, { STAGING_EMAIL_TO: invited.STAGING_EMAIL_TO }), /database isolation/);
    const changed = { ...ids, recruiter: ids.recruiter.slice(0, 8) + randomUUID().slice(8) };
    await assert.rejects(checkRuntime(client, { ...invited, STAGING_TEST_USERS: JSON.stringify(changed) }), /database isolation/);
    await client.query('RESET ROLE');
    await client.query("UPDATE profiles SET role='recruiter' WHERE id=$1", [ids.candidate]);
    await client.query('SET LOCAL ROLE ' + role);
    await assert.rejects(checkRuntime(client, invited), /database isolation/);
    await client.query('ROLLBACK TO SAVEPOINT invitations');
    await client.query('RESET ROLE');
    for (const permission of ['UPDATE (user_id) ON reviewers', 'UPDATE (role) ON profiles',
      'UPDATE (email) ON profiles', 'UPDATE (id) ON profiles', 'UPDATE (id) ON users',
      'DELETE ON profiles', 'TRUNCATE ON users',
      'UPDATE (email) ON users', 'DELETE ON review_events', 'UPDATE (reason) ON account_events',
      'TRUNCATE ON admin_access_events', 'UPDATE (action) ON admin_access_events']) {
      await client.query('SAVEPOINT preflight');
      await client.query('GRANT ' + permission + ' TO ' + role);
      await client.query('SET LOCAL ROLE ' + role);
      await assert.rejects(checkRuntime(client), /restricted API login/);
      await client.query('ROLLBACK TO SAVEPOINT preflight');
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
