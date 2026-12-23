const assert = require('node:assert/strict');
const { integration, request, signup, pool, provision, elevate } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');
const unlock = (user, code) => request('/api/admin/unlock', { method: 'POST', token: user.token, body: { code } });
const get = (user, adminToken) => request('/api/review/jobs', {
  token: user.token, headers: { 'X-Admin-Session': adminToken },
});
const login = user => request('/api/auth/login', {
  method: 'POST', body: { email: user.profile.email, password: user.password },
});

integration('review access requires a provisioned reviewer, MFA and the original active session', async () => {
  const reviewer = await signup();
  assert.equal((await unlock(reviewer, '111111')).status, 403);
  await pool.query('INSERT INTO reviewers(user_id) VALUES ($1)', [reviewer.profile.id]);
  assert.equal((await unlock(reviewer, '111111')).status, 503);
  const authenticator = await provision(reviewer);
  assert.equal((await request('/api/review/jobs', { token: reviewer.token })).status, 403);
  const code = authenticator.generate();
  const results = await Promise.all([unlock(reviewer, code), unlock(reviewer, code)]);
  assert.deepEqual(results.map(x => x.status).sort(), [200, 403]);
  const { adminToken } = results.find(x => x.status === 200).body;
  assert.equal((await get(reviewer, adminToken)).status, 200);
  const other = (await login(reviewer)).body;
  assert.equal((await get(other, adminToken)).status, 403);
  const lock = await request('/api/admin/lock', {
    method: 'POST', token: reviewer.token, headers: { 'X-Admin-Session': adminToken },
  });
  assert.equal(lock.status, 200);
  assert.equal((await get(reviewer, adminToken)).status, 403);
  assert.equal((await unlock(reviewer, code)).status, 403);
  const { rows } = await pool.query('SELECT * FROM admin_access_events WHERE actor_id=$1', [reviewer.profile.id]);
  assert.equal(rows.length, 4);
  assert(!JSON.stringify(rows).includes(adminToken));
});

integration('admin access expires and immediately respects session and permission changes', async () => {
  const admin = await signup();
  const token = await elevate(admin);
  await pool.query("UPDATE admin_sessions SET expires_at=now()-interval '1 second' WHERE user_id=$1", [admin.profile.id]);
  assert.equal((await get(admin, token)).status, 403);
  const second = await signup();
  const adminToken = await elevate(second);
  assert.equal((await request('/api/auth/logout', { method: 'POST', token: second.token })).status, 200);
  assert.equal((await get(second, adminToken)).status, 401);
  const third = await signup();
  const active = await elevate(third);
  await pool.query('DELETE FROM reviewers WHERE user_id=$1', [third.profile.id]);
  assert.equal((await get(third, active)).status, 403);
});

integration('admin verification limits failed attempts across sign-ins', async () => {
  const admin = await signup();
  const auth = await provision(admin);
  const timestamp = Date.now();
  const invalid = auth.generate({ timestamp: timestamp - 300000 });
  const wrong = auth.validate({ token: invalid, timestamp, window: 2 }) === null
    ? invalid : ['000000','000001','000002','000003','000004','000005'].find(token => auth.validate({ token, window: 2 }) === null);
  for (let i = 0; i < 5; i++) assert.equal((await unlock(admin, wrong)).status, 403);
  const next = (await login(admin)).body;
  assert.equal((await unlock(next, auth.generate())).status, 429);
  await pool.query("UPDATE admin_sessions SET window_start=now()-interval '11 minutes' WHERE user_id=$1", [admin.profile.id]);
  assert.equal((await unlock(next, auth.generate())).status, 200);
});

integration('suspension revokes every company, listing and session and never silently restores authority', async () => {
  const reviewer = await signup('recruiter');
  const owner = await signup('recruiter');
  const protectedUser = await signup('recruiter');
  await elevate(reviewer);
  await provision(protectedUser);
  const change = (account, disabled, revision, reason = 'Fictional account investigation') =>
    request('/api/review/accounts/' + account.profile.id, {
      token: reviewer.token, method: 'PATCH', body: { disabled, revision, reason },
    });
  assert.equal((await change(reviewer, true, 0)).status, 403);
  assert.equal((await change(protectedUser, true, 0)).status, 409);
  assert.equal((await change(owner, true, 0, ' ')).status, 400);
  for (const company of ['Demo A', 'Demo B']) {
    await seedCompany(owner, reviewer, company);
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs(recruiter_id, company, title, type, location, description, requirements)
       VALUES ($1,$2,'Demo','contract','Pune','Test','Test') RETURNING id`, [owner.profile.id, company]
    );
    await pool.query("UPDATE jobs SET review_status='approved',reviewed_at=now(),reviewed_by=$1 WHERE id=$2",
      [reviewer.profile.id, job.id]);
  }
  const count = async () => (await pool.query('SELECT FROM approved_jobs WHERE recruiter_id=$1', [owner.profile.id])).rowCount;
  assert.equal(await count(), 2);
  assert.equal((await change(owner, true, 0)).status, 200);
  assert.equal(await count(), 0);
  assert.equal((await request('/api/jobs/mine', { token: owner.token })).status, 401);
  assert.equal((await login(owner)).status, 401);
  assert.equal((await change(owner, false, 0)).status, 409);
  assert.equal((await change(owner, false, 1)).status, 200);
  const session = await login(owner);
  assert.equal(session.body.profile.email_verified, false);
  assert.equal((await request('/api/jobs/mine', { token: owner.token })).status, 401);
  assert.equal(await count(), 0);
  const { rows } = await pool.query('SELECT review_status FROM company_memberships WHERE recruiter_id=$1', [owner.profile.id]);
  assert.deepEqual(rows.map(row => row.review_status), ['revoked', 'revoked']);
  const { body } = await request('/api/review/account-events', { token: reviewer.token });
  assert.deepEqual(body.events.map(event => event.action), ['enabled', 'disabled']);
});

integration('production requires a dedicated verified reviewer at unlock and at the decision lock', async t => {
  const { lockReviewer, digest } = require('../src/middleware/admin.middleware');
  const admin = await signup();
  const id = admin.profile.id;
  const auth = await provision(admin);
  const previous = process.env.NODE_ENV;
  t.after(() => { process.env.NODE_ENV = previous; });
  process.env.NODE_ENV = 'production';

  await pool.query('UPDATE users SET verified_email=NULL WHERE id=$1', [id]);
  assert.equal((await unlock(admin, auth.generate())).status, 403);
  await pool.query('UPDATE users SET verified_email=email WHERE id=$1', [id]);
  const unlocked = await unlock(admin, auth.generate());
  assert.equal(unlocked.status, 200);
  const token = unlocked.body.adminToken;
  assert.equal((await get(admin, token)).status, 200);

  // Keep the request snapshot from before each change to exercise the
  // second authorization check, not just the initial HTTP middleware.
  const { rows: [session] } = await pool.query('SELECT login_id FROM admin_sessions WHERE user_id=$1', [id]);
  const req = {
    user: { ...admin.profile, is_reviewer: true }, adminDigest: digest(token),
    loginId: session.login_id, sessionVersion: 0, expiresAt: Math.floor(Date.now() / 1000) + 600,
  };
  assert.equal(await lockReviewer(pool, req), true);
  for (const update of [
    'UPDATE users SET verified_email=NULL WHERE id=$1',
    "UPDATE profiles SET role='recruiter' WHERE id=$1",
    "UPDATE profiles SET email='changed@example.test' WHERE id=$1",
  ]) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(update, [id]);
      assert.equal(await lockReviewer(client, req), false);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }
  await pool.query("UPDATE profiles SET role='recruiter' WHERE id=$1", [id]);
  assert.equal((await get(admin, token)).status, 403);
});
