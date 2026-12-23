const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { integration, pool, app, request } = require('./helpers');
const { transport, sendEmail, sendResend } = require('../src/services/mailer');
const { stagingAdmin } = require('../src/services/stagingAdmin');
const { requestReset } = require('../src/services/passwordRecovery');
const { seedCompany } = require('./onboarding-fixtures');
const { applicationForm } = require('./pdf-fixtures');
const { deliverNext } = require('../src/services/notifications');

const users = { candidate: randomUUID(), recruiter: randomUUID() };
const address = role => role + '-' + users[role].slice(0, 8) + '@hireonyx.test';
const owner = 'owner@example.test';
const env = {
  STAGING_EMAIL_TO: owner, STAGING_TEST_USERS: JSON.stringify(users),
  RESEND_API_KEY: 're_' + randomUUID(), RESEND_FROM: 'onboarding@resend.dev', EMAIL_PROVIDER: 'resend',
};
const customSender = { STAGING_SENDER_DOMAIN: 'mail.example.org', RESEND_FROM: 'no-reply@mail.example.org' };

test('invited staging pins a custom sender only with explicit domain opt-in and preserves admin pairing', () => {
  const original = { ...env, STAGING_ADMIN_ID: randomUUID(), STAGING_ADMIN_KEY: randomBytes(32).toString('hex') };
  const custom = { ...original, ...customSender };
  assert.equal(transport(custom).from, customSender.RESEND_FROM);
  assert.equal(stagingAdmin(original).secret.base32 === stagingAdmin(custom).secret.base32, true);
  for (const change of [
    { EMAIL_PROVIDER: 'smtp' }, { STAGING_SENDER_DOMAIN: undefined }, { STAGING_EMAIL_TO: undefined },
    { STAGING_TEST_USERS: undefined }, { STAGING_TEST_USERS: '{}' }, { RESEND_FROM: env.RESEND_FROM },
    { RESEND_FROM: 'no-reply@example.org' }, { RESEND_FROM: 'no-reply@mail.example.org.invalid' },
    { RESEND_FROM: 'admin@mail.example.org' }, { RESEND_FROM: 'no-reply@mail.example.org\r\nBcc:other@example.org' },
  ]) assert.equal(transport({ ...custom, ...change }), null);
  for (const domain of ['', 'https://mail.example.org', 'mail.example.org.', 'Mail.example.org',
    '127.0.0.1', '*.example.org', 'mail..example.org', 'hireonyx.test', 'resend.dev', 'mail.resend.dev']) {
    assert.equal(transport({ ...env, STAGING_SENDER_DOMAIN: domain, RESEND_FROM: 'no-reply@' + domain }), null);
  }
});

test('switching the staging sender still routes paired aliases exclusively to the owner', async t => {
  const original = process.env;
  process.env = { ...env, ...customSender, NODE_ENV: 'production' };
  t.after(() => { process.env = original; });
  const provider = t.mock.method(global, 'fetch', async () => Response.json({ id: randomUUID() }));
  const send = (to, accountId) => sendEmail({}, {
    to, accountId, subject: 'Test', text: 'Test', idempotencyKey: 'test/' + randomUUID(),
  });
  await assert.rejects(send('outside@example.org', randomUUID()));
  await assert.rejects(send(address('candidate'), users.recruiter));
  assert.equal(provider.mock.callCount(), 0);
  await send(owner, randomUUID());
  await send(address('candidate'), users.candidate);
  await send(address('recruiter'), users.recruiter);
  assert.equal(provider.mock.callCount(), 3);
  for (const call of provider.mock.calls) {
    const body = JSON.parse(call.arguments[1].body);
    assert.equal(body.from, customSender.RESEND_FROM);
    assert.deepEqual(body.to, [owner]);
  }
});

test('staging profiles require both UUIDs, a dedicated owner and the test sender', () => {
  assert.equal(transport(env).name, 'resend');
  for (const config of [
    { EMAIL_PROVIDER: 'smtp' }, { RESEND_FROM: 'other@resend.dev' }, { RESEND_FROM: 'hr@example.test' },
    { STAGING_EMAIL_TO: undefined }, { STAGING_EMAIL_TO: address('candidate') }, { STAGING_EMAIL_TO: '' },
  ]) assert.equal(transport({ ...env, ...config }), null);
  for (const value of [
    '', '{}', 'invalid', 'null', '[]', JSON.stringify({ ...users, admin: randomUUID() }),
    JSON.stringify({ ...users, recruiter: users.candidate }), JSON.stringify({ ...users, candidate: owner }),
    JSON.stringify({ ...users, recruiter: [users.recruiter] }), JSON.stringify({ recruiter: users.recruiter }),
    JSON.stringify({ ...users, recruiter: '00000000-0000-0000-0000-000000000000' }),
  ]) assert.equal(transport({ ...env, STAGING_TEST_USERS: value }), null);
});

test('Resend sees only the owner for correctly paired staging identities and refuses mismatches', async t => {
  const original = process.env;
  process.env = { ...env, NODE_ENV: 'production' };
  t.after(() => { process.env = original; });
  const provider = t.mock.method(global, 'fetch', async () => Response.json({ id: randomUUID() }));
  const message = { subject: 'Test', text: 'Synthetic message', idempotencyKey: 'test/' + randomUUID() };
  const send = (to, accountId) => sendEmail({}, { ...message, to, accountId });
  const error = { message: 'Email delivery unavailable.' };
  for (const role of ['recruiter', 'candidate']) {
    const id = users[role];
    await assert.rejects(send(address(role)), error);
    await assert.rejects(send(address(role), randomUUID()), error);
    await assert.rejects(send(address(role), users[role === 'recruiter' ? 'candidate' : 'recruiter']), error);
    await assert.rejects(send('outside@example.test', id), error);
    await assert.rejects(send(owner, id), error);
    await assert.rejects(sendResend(transport(env), { ...message, to: address(role) }), error);
  }
  await assert.rejects(send('outside@example.test', randomUUID()), error);
  assert.equal(provider.mock.callCount(), 0);
  await send(owner, randomUUID());
  await send(address('candidate'), users.candidate);
  await send(address('recruiter'), users.recruiter);
  assert.equal(provider.mock.callCount(), 3);
  const bodies = provider.mock.calls.map(c => JSON.parse(c.arguments[1].body));
  assert.deepEqual(bodies.map(b => b.subject), ['Test', '[Staging candidate] Test', '[Staging recruiter] Test']);
  for (const body of bodies) {
    assert.deepEqual(body.to, [owner]);
    assert.deepEqual(Object.keys(body).sort(), ['from', 'subject', 'text', 'to']);
  }
  delete process.env.STAGING_TEST_USERS;
  await assert.rejects(send(address('candidate'), users.candidate), error);
  assert.equal(provider.mock.callCount(), 3);
});

integration('invited test profiles set independent first passwords, verify separately and receive application updates', async t => {
  Object.assign(process.env, env);
  const messages = [];
  app().locals.verificationMailer = {
    async sendMail(mail) {
      messages.push(mail);
      return { accepted: [mail.to] };
    },
  };
  t.after(() => {
    for (const key of Object.keys(env)) delete process.env[key];
    delete app().locals.verificationMailer;
  });
  const post = (path, body, token) => request('/api/' + path, { method: 'POST', body, token });
  const code = () => messages.at(-1).text.match(/\b\d{8}\b/)[0];
  const logins = {};
  for (const email of [owner, address('candidate'), address('recruiter'), 'outside@example.test']) {
    assert.equal((await post('auth/signup/request', { email, role: 'seeker' })).status, 403);
    assert.equal((await post('auth/signup', {
      email, role: 'seeker', fullName: 'Demo', password: randomBytes(18).toString('hex'),
    })).status, 403);
  }
  assert.equal(messages.length, 0);
  assert.equal((await pool.query('SELECT FROM signup_challenges')).rowCount, 0);
  for (const role of Object.keys(users)) {
    const email = address(role);
    const profileRole = role === 'candidate' ? 'seeker' : 'recruiter';
    await pool.query(
      `WITH account AS (INSERT INTO users (id,email,password_hash)
         VALUES ($1,$2,'!invite-no-login') RETURNING id,email)
       INSERT INTO profiles (id,full_name,email,role) SELECT id,'Tester',email,$3 FROM account`,
      [users[role], email, profileRole]
    );
    assert.equal((await post('auth/login', { email, password: '!invite-no-login' })).status, 401);
    await requestReset(app(), email);
    assert.equal(messages.at(-1).subject, '[Staging ' + role + '] Reset your HireOnyx password');
    const password = randomBytes(18).toString('hex');
    const reset = { email, code: code(), newPassword: password };
    assert.equal((await post('auth/reset-password', reset)).status, 200);
    assert.equal((await post('auth/reset-password', reset)).status, 400);
    assert.equal(messages.at(-1).subject, '[Staging ' + role + '] Your HireOnyx password changed');
    const { status, body } = await post('auth/login', { email, password });
    assert.equal(status, 200);
    assert.equal(body.profile.role, profileRole);
    assert.equal(body.profile.is_reviewer, false);
    assert.equal(body.profile.email_verified, false);
    assert.equal((await post('email/request', undefined, body.token)).status, 200);
    assert.equal(messages.at(-1).subject, '[Staging ' + role + '] Verify your HireOnyx ' + role + ' email');
    assert.equal((await post('email/confirm', { code: code() }, body.token)).status, 200);
    logins[role] = body;
  }
  const reviewer = { profile: { id: randomUUID() } };
  const company = 'Example Studio';
  await seedCompany(logins.recruiter, reviewer, company);
  const { rows: [job] } = await pool.query(
    `INSERT INTO jobs (title, company, location, type, description, requirements, recruiter_id)
       VALUES ('Engineer', $1, 'Pune', 'internship', 'Demo', 'React', $2) RETURNING id`,
    [company, users.recruiter]
  );
  await pool.query("UPDATE jobs SET review_status='approved',reviewed_by=$1,reviewed_at=now() WHERE id=$2",
    [reviewer.profile.id, job.id]);
  const applied = await post('applications', applicationForm({ revision: 1, job_id: job.id }), logins.candidate.token);
  assert.equal(applied.status, 200);
  assert.equal(await deliverNext(app()), true);
  assert.equal(messages.at(-1).subject, '[Staging candidate] HireOnyx application received');
  assert.equal((await request('/api/applications/' + applied.body.application.id, {
    method: 'PATCH', token: logins.recruiter.token, body: { status: 'reviewing' },
  })).status, 200);
  assert.equal(await deliverNext(app()), true);
  assert.equal(messages.at(-1).subject, '[Staging candidate] HireOnyx application update');
  assert.equal(messages.length, 8);
  assert(messages.every(message => message.to === owner));
});
