const test = require('node:test');
const assert = require('node:assert/strict');
const { integration, app, request, signup, pool } = require('./helpers');
const { smtpOptions, isMailbox } = require('../src/services/emailService');

const send = (recipient, body) => request('/api/email/request', { token: recipient?.token, method: 'POST', body });
const confirm = (recipient, code) => request('/api/email/confirm', { token: recipient?.token, method: 'POST', body: { code } });
const challenge = async user => (await pool.query('SELECT * FROM email_challenges WHERE user_id = $1', [user.profile.id])).rows[0];
const verified = async user => (await pool.query('SELECT verified_email FROM users WHERE id = $1', [user.profile.id])).rows[0].verified_email;

function fakeInbox(t) {
  const messages = [];
  const locals = app().locals;
  locals.verificationMailer = {
    async sendMail({ to, text }) {
      messages.push({ to, code: text.match(/\b\d{8}\b/)[0] });
      return { accepted: [to] };
    },
  };
  t.after(() => { delete locals.verificationMailer; });
  return messages;
}

test('SMTP requires credentials, a single mailbox and authenticated TLS', () => {
  const config = {
    SMTP_HOST: 'mail.example.test', SMTP_PORT: '587', SMTP_USER: 'demo',
    SMTP_PASS: 'fictional password', SMTP_FROM: 'hello@example.test',
  };
  const options = smtpOptions(config);
  assert.equal(options.requireTLS, true);
  assert.equal(options.tls.rejectUnauthorized, true);
  assert.equal(smtpOptions({ ...config, SMTP_PORT: '465' }).secure, true);
  for (const key of Object.keys(config)) assert.equal(smtpOptions({ ...config, [key]: '' }), null);
  for (const overrides of [{ SMTP_PORT: '25' }, { SMTP_HOST: '127.0.0.1' }, { SMTP_FROM: 'demo@example.test,more@example.test' }]) {
    assert.equal(smtpOptions({ ...config, ...overrides }), null);
  }
  assert.equal(isMailbox('first.last+work@demo.example.test'), true);
  for (const value of ['X <a@demo.test>', 'double..dot@example.test', 'a@host', 'bad@example.test\r\n', 'a@b.test,c@d.test']) {
    assert.equal(isMailbox(value), false);
  }
});

integration('verification requires a login and uses only the current unverified email', async t => {
  const inbox = fakeInbox(t);
  const seeker = await signup();
  const recruiter = await signup('recruiter');
  for (const [user, status] of [[undefined, 401], [seeker, 409]]) {
    assert.equal((await send(user)).status, status);
    assert.equal((await confirm(user, '12345678')).status, status);
  }
  assert.equal((await send(recruiter, { email: seeker.profile.email })).status, 400);
  assert.equal(inbox.length, 0);
  const delivery = await send(recruiter);
  assert.deepEqual(delivery.body, { success: true, resend_after: 60, expires_in: 600 });
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].to, recruiter.profile.email);
  const stored = await challenge(recruiter);
  assert.equal(stored.code_digest.length, 32);
  assert.equal(stored.attempts_left, 5);
  assert.equal(await verified(recruiter), null);
  const code = inbox[0].code;
  assert.equal((await confirm(await signup('recruiter'), code)).status, 400);
  for (const value of [Number(code), [code], code + '0', undefined]) {
    assert.equal((await confirm(recruiter, value)).status, 400);
  }
  const pair = await Promise.all([confirm(recruiter, code), confirm(recruiter, code)]);
  assert.deepEqual(pair.map(x => x.status).sort(), [200, 409]);
  assert.deepEqual(pair.find(x => x.status === 200).body, { success: true, email_verified: true });
  assert.equal(await verified(recruiter), recruiter.profile.email);
  assert.equal((await challenge(recruiter)).code_digest, null);
  assert.equal((await send(recruiter)).status, 409);
});

integration('simultaneous sends share a cooldown, rolling quota and a single attempt counter', async t => {
  const inbox = fakeInbox(t);
  const user = await signup('recruiter');
  const burst = await Promise.all(Array.from({ length: 5 }, () => send(user)));
  assert.deepEqual(burst.map(x => x.status).sort(), [200, 429, 429, 429, 429]);
  assert.equal(inbox.length, 1);
  const code = inbox[0].code;
  const wrong = code === '00000000' ? '00000001' : '00000000';
  await Promise.all(Array.from({ length: 7 }, () => confirm(user, wrong)));
  assert.equal((await challenge(user)).attempts_left, 0);
  assert.equal((await confirm(user, code)).status, 400);
  assert.equal(await verified(user), null);
  // Simulate cooldowns passing without pausing the suite.
  for (let i = 0; i < 5; i++) {
    await pool.query(
      `UPDATE email_challenges SET sent_at = ARRAY(
         SELECT sent - interval '61 seconds' FROM unnest(sent_at) sent
       ) WHERE user_id = $1`, [user.profile.id]
    );
    assert.equal((await send(user)).status, i === 4 ? 429 : 200);
  }
  assert.equal(inbox.length, 5);
  await pool.query("UPDATE email_challenges SET sent_at=ARRAY[now()-interval '61 minutes'] WHERE user_id=$1", [user.profile.id]);
  assert.equal((await send(user)).status, 200);
  assert.equal((await challenge(user)).sent_at.length, 1);
});

integration('codes are time-limited and bound to the exact address and login', async t => {
  const inbox = fakeInbox(t);
  for (const mutation of ['expired', 'changed', 'signed-out', 'other-login']) {
    const user = await signup('recruiter');
    assert.equal((await send(user)).status, 200);
    if (mutation === 'expired') {
      await pool.query("UPDATE email_challenges SET expires_at=now()-interval '1 second' WHERE user_id=$1", [user.profile.id]);
    } else if (mutation === 'changed') {
      await pool.query("UPDATE users SET email='updated@example.test' WHERE id=$1", [user.profile.id]);
    } else {
      if (mutation === 'signed-out') await request('/api/auth/logout', { method: 'POST', token: user.token });
      const login = await request('/api/auth/login', {
        method: 'POST', body: { email: user.profile.email, password: user.password },
      });
      assert.equal(login.status, 200);
      user.token = login.body.token;
    }
    assert.equal((await confirm(user, inbox.at(-1).code)).status, 400);
    assert.equal(await verified(user), null);
  }
});

integration('missing configuration or failed delivery cannot activate a challenge or leak SMTP errors', async t => {
  const user = await signup('recruiter');
  assert.equal((await send(user)).status, 503);
  assert.equal(await challenge(user), undefined);
  const inbox = fakeInbox(t);
  const transport = app().locals.verificationMailer;
  const capture = transport.sendMail;
  transport.sendMail = async message => {
    await capture(message);
    throw new Error(message.text);
  };
  const failed = await send(user);
  assert.equal(failed.status, 503);
  assert(!JSON.stringify(failed.body).includes(inbox[0].code));
  assert.equal((await challenge(user)).code_digest, null);
  assert.equal((await confirm(user, inbox[0].code)).status, 400);
  assert.equal((await send(user)).status, 429);
});
