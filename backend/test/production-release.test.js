const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { Secret } = require('otpauth');
const { integration, pool, request, signupProof } = require('./helpers');
const { signupSettings } = require('../src/services/signupCodes');
const { checkPublicSettings, checkPublicData } = require('../src/db/check-production');
const { transport, sendEmail } = require('../src/services/mailer');

const publicMail = {
  NODE_ENV: 'production', EMAIL_PROVIDER: 'resend',
  RESEND_API_KEY: 're_synthetic', RESEND_FROM: 'jobs@company.org',
};

test('the public release check blocks deletion settings before connecting to providers', () => {
  assert.throws(() => checkPublicSettings({ ...publicMail, APPLICATION_RETENTION_MODE: 'purge',
    APPLICATION_RETENTION_DAYS: '180' }), /180-day report/);
});

test('public release refuses staging flags, incomplete mail and reserved senders', () => {
  checkPublicSettings(publicMail);
  for (const invalid of [
    { NODE_ENV: 'test' }, { STAGING_ADMIN_ID: '' }, { VITE_STAGING_ACCESS: 'true' },
    { STAGING_EMAIL_TO: 'operator@example.test' }, { STAGING_TEST_USERS: '{}' },
    { RESEND_API_KEY: '' }, { RESEND_FROM: 'onboarding@resend.dev' },
    { RESEND_FROM: 'jobs@company.test' }, { RESEND_FROM: 'jobs@mail.example.com' },
  ]) assert.throws(() => checkPublicSettings({ ...publicMail, ...invalid }), /production/);
});

test('public release requires removal of the initial reviewer restriction and bounded signup mail settings', () => {
  const restricted = { ...publicMail, REGISTRATION_REVIEWER_EMAIL: 'review@company.org' };
  assert.throws(() => checkPublicSettings(restricted), /reviewer/);
  assert.throws(() => signupSettings({ ...restricted, STAGING_EMAIL_TO: 'other@company.org' }));
  for (const mailbox of ['', 'Reviewer@company.org', 'one@company.org,two@company.org']) {
    assert.throws(() => signupSettings({ REGISTRATION_REVIEWER_EMAIL: mailbox }));
  }
  for (const limit of ['', '0', '1.5', '-1', '100000']) {
    assert.throws(() => signupSettings({ SIGNUP_EMAIL_DAILY_LIMIT: limit }));
  }
});

integration('reviewer bootstrap verifies only the designated mailbox and grants no admin rights', async t => {
  const who = { role: 'seeker', email: 'review@company.org' };
  process.env.REGISTRATION_REVIEWER_EMAIL = who.email;
  t.after(() => { delete process.env.REGISTRATION_REVIEWER_EMAIL; });
  const start = body => request('/api/auth/signup/request', { method: 'POST', body });
  const finish = data => request('/api/auth/signup', {
    method: 'POST', body: { ...data, password: randomUUID(), fullName: 'Reviewer' },
  });
  const proof = await signupProof(who);
  for (const other of [{ ...who, email: 'different@company.org' }, { ...who, role: 'recruiter' }]) {
    const reply = await start(other);
    assert.equal(reply.status, 403);
    assert(!reply.body.error.includes(who.email));
    assert.equal((await finish({ ...other, ...proof })).status, 403);
  }
  const result = await finish({ ...who, ...proof });
  assert.equal(result.status, 200);
  assert.equal(result.body.profile.email_verified, true);
  assert.equal(result.body.profile.is_reviewer, false);
  assert.equal((await pool.query('SELECT FROM reviewers')).rowCount, 0);
  assert.equal((await request('/api/review/overview', { token: result.body.token })).status, 403);
});

test('a leftover one-inbox setting cannot restrict a public sender or send an invitation alias', async t => {
  const original = process.env;
  process.env = { ...publicMail, STAGING_EMAIL_TO: 'operator@example.test' };
  t.after(() => { process.env = original; });
  const provider = t.mock.method(global, 'fetch', async () => Response.json({ id: randomUUID() }));
  const send = to => sendEmail({}, { to, subject: 'Receipt', text: 'Receipt', idempotencyKey: randomUUID() });
  assert.equal(transport(process.env), null);
  await assert.rejects(send(process.env.STAGING_EMAIL_TO), /delivery unavailable/);
  delete process.env.STAGING_EMAIL_TO;
  await assert.rejects(send('candidate-12345678@hireonyx.test'), /delivery unavailable/);
  assert.equal(provider.mock.callCount(), 0);
  await send('person@example.org');
  assert.deepEqual(JSON.parse(provider.mock.calls[0].arguments[1].body).to, ['person@example.org']);
});

integration('public signup cannot create an invitation marker', async () => {
  assert.equal((await request('/api/auth/signup/request', { method: 'POST', body: {
    email: ' Candidate-12345678@HireOnyx.Test ', role: 'seeker',
  } })).status, 400);
  const response = await request('/api/auth/signup', { method: 'POST', body: {
    email: ' Candidate-12345678@HireOnyx.Test ', fullName: 'Visitor', role: 'seeker', password: randomUUID(),
  } });
  assert.equal(response.status, 400);
  assert.equal((await pool.query("SELECT FROM users WHERE lower(btrim(email)) LIKE '%@hireonyx.test'")).rowCount, 0);
});

integration('production check requires a verified reviewer and detects demo records without deleting anything', async t => {
  const id = randomUUID();
  const client = await pool.connect();
  t.after(() => { delete process.env.ADMIN_TOTP_SECRETS; });
  try {
    await client.query('BEGIN');
    const hash = await bcrypt.hash(randomUUID(), 12);
    await client.query("INSERT INTO users (id,email,password_hash) VALUES ($1,'reviewer@example.org',$2)", [id, hash]);
    await client.query("INSERT INTO profiles (id,full_name,email,role) VALUES ($1,'Reviewer','reviewer@example.org','seeker')", [id]);
    await client.query('INSERT INTO reviewers (user_id) VALUES ($1)', [id]);
    const seed = new Secret({ size: 20 }).base32;
    process.env.ADMIN_TOTP_SECRETS = JSON.stringify({ [id]: seed });
    await assert.rejects(checkPublicData(client), /reviewer/);
    await client.query("UPDATE users SET verified_email=email,password_hash='placeholder' WHERE id=$1", [id]);
    await assert.rejects(checkPublicData(client), /reviewer/);
    await client.query('UPDATE users SET password_hash=$2 WHERE id=$1', [id, hash]);
    delete process.env.ADMIN_TOTP_SECRETS;
    await assert.rejects(checkPublicData(client), /reviewer/);
    process.env.ADMIN_TOTP_SECRETS = JSON.stringify({ [id]: seed });
    await checkPublicData(client);
    const fresh = await require('../src/services/passwordHashes').hashPassword(randomUUID());
    await client.query('UPDATE users SET password_hash=$2 WHERE id=$1', [id, fresh.replace('v=19', 'v=16')]);
    await assert.rejects(checkPublicData(client), /reviewer/);
    await client.query('UPDATE users SET password_hash=$2 WHERE id=$1', [id, hash.replace('$12$', '$31$')]);
    await assert.rejects(checkPublicData(client), /bcrypt costs/);
    await client.query('UPDATE users SET password_hash=$2 WHERE id=$1', [id, fresh]);
    await checkPublicData(client);
    process.env.ADMIN_TOTP_SECRETS = JSON.stringify({ [id]: seed, [randomUUID()]: seed });
    await assert.rejects(checkPublicData(client), /reviewer/);
    process.env.ADMIN_TOTP_SECRETS = JSON.stringify({ [id]: seed });
    const recruiter = randomUUID();
    await client.query(`INSERT INTO users (id,email,verified_email,password_hash)
      VALUES ($1,'jobs@example.org','jobs@example.org','placeholder')`, [recruiter]);
    await client.query(`INSERT INTO profiles (id,full_name,email,role)
      VALUES ($1,'Recruiter','jobs@example.org','recruiter')`, [recruiter]);
    // A healthy designated reviewer must not hide an old mixed-role grant.
    await client.query('SAVEPOINT extra_grant');
    await client.query('INSERT INTO reviewers(user_id) VALUES ($1)', [recruiter]);
    await assert.rejects(checkPublicData(client), /dedicated/);
    await client.query('ROLLBACK TO extra_grant');
    await client.query(`INSERT INTO company_memberships
      (recruiter_id,company,review_status,verified_email,verified_by,verified_at,reviewed_at)
      VALUES ($1,'Democratic Design','approved','jobs@example.org',$2,now(),now())`, [recruiter, id]);
    await checkPublicData(client);
    await client.query(`INSERT INTO jobs (recruiter_id,company,title,location,type,description,requirements)
      VALUES ($1,'Democratic Design','Designer (Demo)','Pune','internship','Layout','Typography')`, [recruiter]);
    await assert.rejects(checkPublicData(client), /sample records/);
    assert.equal((await client.query('SELECT FROM jobs WHERE recruiter_id=$1', [recruiter])).rowCount, 1);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

test('production accepts optional Resend alerts only with an eligible operator mailbox', () => {
  checkPublicSettings({ ...publicMail, OPERATIONS_ALERT_TO: 'ops@company.org' });
  const smtp = {
    NODE_ENV: 'production', EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.company.org',
    SMTP_USER: 'ops', SMTP_PASS: randomUUID(), SMTP_PORT: '465', SMTP_FROM: 'jobs@company.org',
  };
  checkPublicSettings(smtp);
  assert.throws(() => checkPublicSettings({ ...smtp, OPERATIONS_ALERT_TO: 'ops@company.org' }), /alert/);
  for (const address of ['', 'invalid', 'a@b.org,other@b.org', 'test@hireonyx.test', 'ops@sub.example.com']) {
    assert.throws(() => checkPublicSettings({ ...publicMail, OPERATIONS_ALERT_TO: address }), /alert/);
  }
});

integration('production rejects reserved test domains for both roles before account creation', async t => {
  const previous = process.env.NODE_ENV;
  t.after(() => { process.env.NODE_ENV = previous; });
  process.env.NODE_ENV = 'production';
  for (const role of ['seeker', 'recruiter']) {
    const email = '  ' + role + '@mail.Example.TeSt ';
    assert.equal((await request('/api/auth/signup/request', { method: 'POST', body: { email, role } })).status, 400);
    const reply = await request('/api/auth/signup', { method: 'POST', body: {
      email, role, fullName: 'Visitor', password: randomUUID(),
    } });
    assert.equal(reply.status, 400);
    assert.equal(reply.body.error, 'Enter a valid email address.');
  }
  assert.equal((await pool.query("SELECT FROM users WHERE email LIKE '%.test'")).rowCount, 0);
});
