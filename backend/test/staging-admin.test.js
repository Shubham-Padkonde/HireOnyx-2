const { test } = require('node:test');
const { randomBytes, randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { TOTP } = require('otpauth');
const { app, pool, signup, request, integration } = require('./helpers');
const { stagingAdmin } = require('../src/services/stagingAdmin');

function config(id, email) {
  return {
    STAGING_ADMIN_KEY: randomBytes(16).toString('hex'), STAGING_ADMIN_ID: id,
    EMAIL_PROVIDER: 'resend', STAGING_EMAIL_TO: email, RESEND_FROM: 'onboarding@resend.dev',
    RESEND_API_KEY: 're_test', STAGING_TEST_USERS: JSON.stringify({ recruiter: randomUUID(), candidate: randomUUID() }),
  };
}

test('enrollment requires a dedicated key, isolated test accounts and the owner mailbox', () => {
  const settings = config(randomUUID(), 'owner@example.test');
  assert.equal(stagingAdmin({}), null);
  const admin = stagingAdmin(settings);
  assert.equal(admin.secret.base32.length, 32);
  assert.equal(stagingAdmin(settings).secret.base32 === admin.secret.base32, true);
  for (const change of [{ STAGING_ADMIN_ID: undefined }, { STAGING_ADMIN_KEY: '' }, { STAGING_TEST_USERS: undefined },
    { STAGING_ADMIN_ID: JSON.parse(settings.STAGING_TEST_USERS).candidate },
    { STAGING_ADMIN_KEY: 'a4'.repeat(16) },
    { RESUME_ENCRYPTION_KEY: settings.STAGING_ADMIN_KEY.toUpperCase() },
    { ADMIN_TOTP_SECRETS: '{"other":"key"}' }, { RESEND_FROM: 'sender@example.test' },
    { JWT_SECRET: settings.STAGING_ADMIN_KEY }, { RESUME_ENCRYPTION_KEY: settings.STAGING_ADMIN_KEY }]) {
    assert.throws(() => stagingAdmin({ ...settings, ...change }), /isolated staging/);
  }
});

const status = token => request('/api/admin/enrollment', { token });
const post = (token, path, body) => request('/api/admin/' + path, { token, method:'POST', body });
const confirm = (token, code) => post(token, 'enrollment/confirm', { code });
const unlock = (token, code) => post(token, 'unlock', { code });

async function invite(t) {
  const owner = await signup('seeker', { verified: false });
  const { profile, token } = owner;
  const settings = config(profile.id, profile.email);
  Object.assign(process.env, settings);
  const inbox = [];
  app().locals.verificationMailer = { async sendMail({ to, text }) {
    assert.equal(to, profile.email);
    inbox.push(text.match(/\b\d{8}\b/)[0]);
    return { accepted: [to] };
  } };
  t.after(() => {
    for (const key of Object.keys(settings)) delete process.env[key];
    delete app().locals.verificationMailer;
  });
  assert.equal((await status(token)).status, 403);
  await pool.query('INSERT INTO reviewers(user_id) VALUES ($1)', [profile.id]);
  return { owner, token, inbox };
}

integration('a fresh, login-bound email code pairs a single reviewer and first unlock closes enrollment permanently', async t => {
  const other = await signup();
  const { owner, token, inbox } = await invite(t);
  const id = owner.profile.id;
  assert.equal((await status(token)).body.needsEnrollment, true);
  assert.equal((await post(other.token, 'enrollment/request')).status, 403);
  assert.equal((await post(token, 'enrollment/request', {to:other.profile.email})).status, 400);
  assert.equal((await post(token, 'enrollment/request')).status, 200);
  assert.equal((await post(token, 'enrollment/request')).status, 429);
  assert.equal(inbox.length, 1);
  const second = (await request('/api/auth/login', {method:'POST',body:{email:owner.profile.email,password:owner.password}})).body.token;
  assert.ok(second);
  assert.equal((await confirm(second, inbox[0])).status, 400);
  assert.equal((await request('/api/email/confirm', {token,method:'POST',body:{code:inbox[0]}})).status, 400);
  const results = await Promise.all([confirm(token, inbox[0]), confirm(token, inbox[0])]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
  const paired = results.find(r=>r.status===200);
  assert.match(paired.headers.get('cache-control'), /no-store/);
  assert.equal(paired.body.expires_in, 300);
  assert.equal((await request('/api/review/jobs',{token})).status,403);
  const totp = new TOTP({secret:paired.body.secret});
  assert.equal((await unlock(second, totp.generate())).status,403);
  const ok = await unlock(token, totp.generate());
  assert.equal(ok.status,200,ok.body.error);
  assert.equal((await request('/api/review/jobs',{token,headers:{'X-Admin-Session':ok.body.adminToken}})).status,200);
  assert.equal((await status(token)).body.needsEnrollment,false);
  assert.equal((await post(token,'enrollment/request')).status,409);
  await pool.query('DELETE FROM reviewers WHERE user_id=$1',[id]);
  await pool.query('INSERT INTO reviewers(user_id) VALUES($1)',[id]);
  assert.equal((await confirm(token,inbox[0])).status,409);
  assert.equal((await status(token)).body.needsEnrollment,false);
  assert.equal(inbox.length,1);
});

integration('setup expires after five minutes and a suspended or revoked reviewer cannot obtain the QR key', async t => {
  const { owner, token, inbox } = await invite(t);
  assert.equal((await post(token, 'enrollment/request')).status,200);
  const pair = await confirm(token,inbox[0]);
  assert.equal(pair.status,200);
  await pool.query("UPDATE admin_sessions SET expires_at=now()-interval '1 second' WHERE user_id=$1",[owner.profile.id]);
  assert.equal((await unlock(token,new TOTP({secret:pair.body.secret}).generate())).status,403);
  await pool.query('DELETE FROM reviewers WHERE user_id=$1',[owner.profile.id]);
  assert.equal((await confirm(token,inbox[0])).status,403);
  await pool.query('UPDATE users SET disabled_at=now() WHERE id=$1',[owner.profile.id]);
  assert.equal((await post(token,'enrollment/request')).status,401);
});
