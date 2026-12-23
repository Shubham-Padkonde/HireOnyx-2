const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { app, integration, pool, request, signupProof } = require('./helpers');
const { expireSignupCodes } = require('../src/services/signupCodes');

const mailbox = () => ({ email: randomUUID() + '@example.test', role: 'seeker' });
const start = body => request('/api/auth/signup/request', { method: 'POST', body });
const finish = (who, proof) => request('/api/auth/signup', {
  method: 'POST', body: { ...who, ...proof, fullName: 'Fictional Candidate', password: randomUUID() },
});

integration('a failed delivery never activates a code and a failed send still counts toward the cooldown', async t => {
  const who = mailbox();
  assert.equal((await start(who)).status, 503);
  const sendMail = t.mock.fn(async () => { throw new Error('Private provider details for ' + who.email); });
  app().locals.verificationMailer = { sendMail };
  t.after(() => { delete app().locals.verificationMailer; });
  const result = await start(who);
  assert.equal(result.status, 503);
  assert.equal(result.body.challengeId, undefined);
  assert.doesNotMatch(JSON.stringify(result.body), /Private provider|example\.test/);
  const { rows: [pending] } = await pool.query('SELECT code_digest, challenge_id FROM signup_challenges');
  assert.equal(pending.code_digest, null);
  const code = sendMail.mock.calls[0].arguments[0].text.match(/\b\d{8}\b/)[0];
  assert.equal((await finish(who, { challengeId: pending.challenge_id, code })).status, 400);
  assert.equal((await start({ email: who.email.toUpperCase(), role: 'recruiter' })).status, 429);
  assert.equal(sendMail.mock.callCount(), 1);
  assert.equal((await pool.query('SELECT FROM users')).rowCount, 0);
});

integration('a signup code expires, is replaced on resend and is removed with its old quota history', async () => {
  const who = mailbox();
  const first = await signupProof(who);
  await pool.query("UPDATE signup_challenges SET sent_at=ARRAY[now()-interval '2 minutes'] WHERE challenge_id=$1",
    [first.challengeId]);
  const next = await signupProof(who);
  assert.notEqual(next.challengeId, first.challengeId);
  assert.equal((await finish(who, first)).status, 400);
  const { rows: [state] } = await pool.query(
    `UPDATE signup_challenges SET expires_at=now()-interval '1 second'
     WHERE challenge_id=$1 RETURNING attempts_left, cardinality(sent_at) AS sent`, [next.challengeId]);
  assert.deepEqual(state, { attempts_left: 5, sent: 2 });
  assert.equal((await finish(who, next)).status, 400);
  await expireSignupCodes(pool);
  const remaining = () => pool.query('SELECT FROM signup_challenges WHERE challenge_id=$1', [next.challengeId]);
  assert.equal((await remaining()).rowCount, 1);
  await pool.query("UPDATE signup_challenges SET sent_at=ARRAY[now()-interval '61 minutes'] WHERE challenge_id=$1",
    [next.challengeId]);
  await expireSignupCodes(pool);
  assert.equal((await remaining()).rowCount, 0);
});

integration('five wrong codes consume the per-mailbox budget, even when submitted together', async () => {
  const who = mailbox();
  const proof = await signupProof(who);
  const wrong = { ...proof, code: proof.code === '00000000' ? '11111111' : '00000000' };
  const results = await Promise.all(Array.from({ length: 5 }, () => finish(who, wrong)));
  assert.deepEqual(results.map(result => result.status), [400, 400, 400, 400, 400]);
  const { rows: [row] } = await pool.query('SELECT attempts_left, code_digest FROM signup_challenges WHERE challenge_id=$1',
    [proof.challengeId]);
  assert.deepEqual(row, { attempts_left: 0, code_digest: null });
  assert.equal((await finish(who, proof)).status, 400);
  assert.equal((await pool.query('SELECT FROM users WHERE email=$1', [who.email])).rowCount, 0);
});

integration('the five-send rolling window survives changing the account type', async t => {
  const who = mailbox();
  const proof = await signupProof(who);
  const sendMail = t.mock.fn();
  app().locals.verificationMailer = { sendMail };
  t.after(() => { delete app().locals.verificationMailer; });
  await pool.query(`UPDATE signup_challenges SET sent_at=ARRAY(
      SELECT now()-n*interval '2 minutes' FROM generate_series(1,5) n ORDER BY n
    ) WHERE challenge_id=$1`, [proof.challengeId]);
  assert.equal((await start({ ...who, role: 'recruiter' })).status, 429);
  assert.equal(sendMail.mock.callCount(), 0);
  // Reaching the send quota should not invalidate an already delivered code.
  assert.equal((await finish(who, proof)).status, 200);
});

integration('the daily budget covers both roles and never reserves a challenge for a rejected send', async t => {
  process.env.SIGNUP_EMAIL_DAILY_LIMIT = '1';
  const sendMail = t.mock.fn(async message => ({ accepted: [message.to] }));
  app().locals.verificationMailer = { sendMail };
  t.after(() => {
    delete process.env.SIGNUP_EMAIL_DAILY_LIMIT;
    delete app().locals.verificationMailer;
  });
  await pool.query('DELETE FROM signup_email_usage');
  const count = async () => (await pool.query('SELECT count(*)::int AS n FROM signup_challenges')).rows[0].n;
  const before = await count();
  const first = mailbox();
  const second = { ...mailbox(), role: 'recruiter' };
  const replies = await Promise.all([start(first), start(second)]);
  assert.deepEqual(replies.map(r => r.status).sort(), [202, 429]);
  assert.equal(sendMail.mock.callCount(), 1);
  assert.equal(await count(), before + 1);
  assert.deepEqual((await pool.query('SELECT sends FROM signup_email_usage')).rows, [{ sends: 1 }]);
  process.env.SIGNUP_EMAIL_DAILY_LIMIT = '2';
  assert.equal((await start(replies[0].status === 429 ? first : second)).status, 202);
  assert.equal(sendMail.mock.callCount(), 2);
});
