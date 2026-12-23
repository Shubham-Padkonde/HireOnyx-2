const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { integration, app, request, signup, pool, elevate } = require('./helpers');
const { requestReset, resetPassword } = require('../src/services/passwordRecovery');

const newPassword = 'fictional replacement phrase';
const post = (path, body) => request('/api/auth/' + path, { method: 'POST', body });
const forgot = email => post('forgot-password', { email });
const reset = (email, code, password = newPassword) => post('reset-password', { email, code, newPassword: password });
const challenge = async user => (await pool.query(
  'SELECT * FROM password_challenges WHERE user_id=$1', [user.profile.id]
)).rows[0];

function inbox(t, deliver) {
  const messages = [];
  const locals = app().locals;
  locals.verificationMailer = {
    async sendMail(message) {
      messages.push(message);
      if (deliver) await deliver(message);
      return { accepted: [message.to] };
    },
  };
  t.after(() => { delete locals.verificationMailer; });
  return messages;
}

async function activate(user) {
  const until = Date.now() + 5000;
  while (Date.now() < until) {
    const row = await challenge(user);
    if (row?.code_digest) return row;
    await wait(10);
  }
  assert.fail('Expected a reset code after mail acceptance.');
}

function getCode(message) {
  assert.equal(message.subject, 'Reset your HireOnyx password');
  return message.text.match(/\b\d{8}\b/)[0];
}

integration('forgot-password hides unknown, disabled and throttled accounts and responds before mail delivery', async t => {
  const user = await signup('seeker', { verified: false });
  const disabled = await signup('recruiter');
  await pool.query('UPDATE users SET disabled_at=now() WHERE id=$1', [disabled.profile.id]);
  assert.equal((await forgot(user.profile.email)).status, 503);
  const gate = Promise.withResolvers();
  const messages = inbox(t, () => gate.promise);
  const { email } = user.profile;
  try {
    const result = await Promise.race([
      Promise.all([forgot('unknown@example.test'), forgot(disabled.profile.email), forgot(email), forgot(email.toUpperCase())]),
      wait(4000, null, { ref: false }),
    ]);
    assert.ok(result, 'Provider latency must not block the HTTP response.');
    for (const reply of result) {
      assert.equal(reply.status, 200);
      assert.deepEqual(reply.body, { success: true });
    }
    assert.equal((await challenge(user))?.code_digest ?? null, null);
  } finally {
    gate.resolve();
  }
  assert.equal((await activate(user)).code_digest.length, 32);
  assert.equal(await challenge(disabled), undefined);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, email);
  const code = getCode(messages[0]);
  for (const payload of [
    { email, code, newPassword: 'too short' },
    { email, code, newPassword: 'é'.repeat(37) },
    { email, code, newPassword, verified_email: email },
    { email, code: Number(code), newPassword },
  ]) assert.equal((await post('reset-password', payload)).status, 400);
  assert.equal((await challenge(user)).attempts_left, 5);
  await pool.query('UPDATE users SET login_attempts=10, login_window_started_at=now() WHERE id=$1', [user.profile.id]);
  assert.equal((await reset(email, code)).status, 200);
  const login = await post('login', { email, password: newPassword });
  assert.equal(login.status, 200);
  assert.equal(login.body.profile.email_verified, false);
  assert.equal(messages[1].to, email);
  assert.equal(messages[1].subject, 'Your HireOnyx password changed');
  assert(!messages[1].text.includes(code));
  assert(!messages[1].text.includes(newPassword));
});

integration('a reset wins once under concurrency and revokes all previous sign-ins including admin access', async t => {
  const messages = inbox(t);
  const user = await signup('recruiter', { verified: true });
  await elevate(user);
  const email = user.profile.email;
  const other = await post('login', { email, password: user.password });
  assert.equal((await forgot(' ' + email.toUpperCase() + ' ')).status, 200);
  await activate(user);
  const code = getCode(messages[0]);
  const results = await Promise.all([reset(email, code), reset(email, code)]);
  assert.deepEqual(results.map(reply => reply.status).sort(), [200, 400]);
  assert.deepEqual(results.find(reply => reply.status === 200).body, { success: true });
  assert.equal(messages.length, 2);
  assert.equal((await challenge(user)).code_digest, null);
  assert.equal((await reset(email, code)).status, 400);
  assert.equal((await request('/api/review/jobs', { token: user.token })).status, 401);
  assert.equal((await request('/api/auth/me', { token: other.body.token })).status, 401);
  assert.equal((await post('login', { email, password: user.password })).status, 401);
  const fresh = await post('login', { email, password: newPassword });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.profile.email_verified, true);
  assert.equal((await request('/api/review/jobs', { token: fresh.body.token })).status, 403);
});

integration('password resets are independent of mailbox challenges and wrong guesses consume at most five attempts', async t => {
  const messages = inbox(t);
  const user = await signup('recruiter');
  const { email } = user.profile;
  assert.equal((await request('/api/email/request', { token: user.token, method: 'POST' })).status, 200);
  await Promise.all(Array.from({ length: 4 }, () => requestReset(app(), email)));
  assert.equal(messages.length, 2);
  const code = getCode(messages[1]);
  const wrong = code === '11111111' ? '22222222' : '11111111';
  const attempts = await Promise.all(Array.from({ length: 6 }, () => reset(email, wrong)));
  assert(attempts.every(r => r.status === 400));
  assert.equal((await challenge(user)).attempts_left, 0);
  assert.equal((await reset(email, code)).status, 400);
  assert.equal((await request('/api/email/confirm', {
    token: user.token, method: 'POST', body: { code: messages[0].text.match(/\b\d{8}\b/)[0] },
  })).status, 200);
  assert.equal((await post('login', { email, password: user.password })).status, 200);
});

integration('expired, disabled, signed-out and recycled passwords cannot complete a reset', async t => {
  const messages = inbox(t);
  for (const condition of ['expired', 'disabled', 'signed-out', 'same']) {
    const user = await signup();
    const { id, email } = user.profile;
    await requestReset(app(), email);
    const code = getCode(messages.at(-1));
    if (condition === 'expired') {
      await pool.query("UPDATE password_challenges SET expires_at=now()-interval '1 second' WHERE user_id=$1", [id]);
    } else if (condition === 'disabled') {
      await pool.query('UPDATE users SET disabled_at=now() WHERE id=$1', [id]);
    } else if (condition === 'signed-out') {
      await request('/api/auth/logout', { method: 'POST', token: user.token });
    }
    const result = await resetPassword(app(), email, code, condition === 'same' ? user.password : newPassword);
    assert.match(result, condition === 'same' ? /different/ : /expired/);
    if (condition === 'same') assert.equal((await challenge(user)).code_digest, null);
    assert.equal((await post('login', { email, password: newPassword })).status, 401);
  }
});

integration('rejected mail leaves no active reset code or plaintext provider data in errors', async t => {
  const messages = inbox(t, message => { throw new Error(message.text); });
  const user = await signup();
  await assert.rejects(requestReset(app(), user.profile.email), { message: 'Email delivery unavailable.' });
  assert.equal(messages.length, 1);
  assert.equal((await challenge(user)).code_digest, null);
  assert.equal((await reset(user.profile.email, getCode(messages[0]))).status, 400);
});

integration('malformed requests are rejected and anonymous request and reset routes are independently limited by IP', async () => {
  for (const [route, limit] of [['forgot-password', 12], ['reset-password', 20]]) {
    let result;
    for (let i = 0; i <= limit; i++) {
      result = await post(route, { email: 'invalid address' });
      if (result.status === 429) break;
      assert.equal(result.status, 400);
    }
    assert.equal(result.status, 429);
    assert(result.headers.has('retry-after'));
  }
});
