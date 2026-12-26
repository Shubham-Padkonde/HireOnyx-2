const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { app, integration, pool, request, signupProof } = require('./helpers');

const start = body => request('/api/auth/signup/request', { method: 'POST', body });
const finish = body => request('/api/auth/signup', { method: 'POST', body });
const account = { email: 'candidate@example.test', role: 'seeker', fullName: 'Example Person', password: randomUUID() };

integration('a signup request accepts only the destination and public role', async t => {
  const sendMail = t.mock.fn();
  app().locals.verificationMailer = { sendMail };
  t.after(() => { delete app().locals.verificationMailer; });
  const { email, role } = account;
  for (const body of [account, { email }, { role }, { email, role: 'admin' }, { email: [email], role },
    { email: 'invalid', role }, { email, role, to: 'extra@example.test' }]) {
    assert.equal((await start(body)).status, 400);
  }
  assert.equal(sendMail.mock.callCount(), 0);
  assert.equal((await pool.query('SELECT FROM signup_challenges')).rowCount, 0);
});

integration('public signup binds the code to the mailbox, role and request before creating any profile', async () => {
  const proof = await signupProof({ ...account, email: ' Candidate@Example.Test ' });
  const { rows: [row] } = await pool.query(`SELECT *, expires_at - sent_at[1] = interval '10 minutes' AS valid_period
     FROM signup_challenges WHERE challenge_id=$1`, [proof.challengeId]);
  assert.deepEqual(Object.keys(row).sort(),
    ['attempts_left', 'challenge_id', 'code_digest', 'expires_at', 'mailbox_digest', 'sent_at', 'valid_period']);
  assert.equal(row.code_digest.length, 32);
  assert.equal(row.mailbox_digest.length, 32);
  assert.equal(row.attempts_left, 5);
  assert.equal(row.valid_period, true);
  assert.equal(row.sent_at.length, 1);

  const submitted = { ...account, ...proof };
  for (const body of [account, { ...submitted, role: 'recruiter' }, { ...submitted, email: 'other@example.test' },
    { ...submitted, challengeId: randomUUID() }, { ...submitted, challengeId: 'invalid' },
    { ...submitted, code: Number(proof.code) }]) {
    const denied = await finish(body);
    assert.equal(denied.status, 400);
    assert.equal(denied.body.token, undefined);
  }
  assert.equal((await pool.query('SELECT FROM users')).rowCount, 0);
  assert.equal((await pool.query('SELECT FROM profiles')).rowCount, 0);
  const result = await finish(submitted);
  assert.equal(result.status, 200);
  assert.ok(result.body.token);
  assert.equal(result.body.profile.email_verified, true);
  assert.equal(result.body.profile.is_reviewer, false);
  assert.equal((await finish(submitted)).status, 400);
  const { rows } = await pool.query(`SELECT u.email, u.verified_email, p.role FROM users u JOIN profiles p USING (id)`);
  assert.deepEqual(rows, [{ email: account.email, verified_email: account.email, role: 'seeker' }]);
});

integration('concurrent recruiter signup sends once and gives exactly one verified session without company access', async t => {
  const messages = [];
  app().locals.verificationMailer = {
    async sendMail(message) { messages.push(message); return { accepted: [message.to] }; },
  };
  t.after(() => { delete app().locals.verificationMailer; });
  const who = { email: 'recruiter@example.test', role: 'recruiter' };
  const requests = await Promise.all([start(who), start({ ...who, email: who.email.toUpperCase() })]);
  assert.deepEqual(requests.map(r => r.status).sort(), [202, 429]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, who.email);
  const challengeId = requests.find(r => r.status === 202).body.challengeId;
  const code = messages[0].text.match(/\b\d{8}\b/)[0];
  const body = { ...account, ...who, code, challengeId };
  const hash = t.mock.method(require('../src/services/passwordHashes'), 'hashPassword');
  const results = await Promise.all([finish(body), finish(body)]);
  assert.equal(hash.mock.callCount(), 1);
  const accepted = results.filter(r => r.status === 200);
  assert.equal(accepted.length, 1);
  const denied = results.find(r => r.status !== 200);
  assert.ok([400, 409].includes(denied.status));
  assert.equal(denied.body.token, undefined);
  const { profile, token } = accepted[0].body;
  assert.equal(profile.role, 'recruiter');
  assert.equal(profile.email_verified, true);
  assert.equal(profile.is_reviewer, false);
  const onboarding = await request('/api/onboarding', { token });
  assert.equal(onboarding.status, 200);
  assert.equal(onboarding.body.email_verified, true);
  assert.deepEqual(onboarding.body.memberships, []);
  assert.equal((await pool.query('SELECT FROM profiles WHERE email=$1', [who.email])).rowCount, 1);
});
