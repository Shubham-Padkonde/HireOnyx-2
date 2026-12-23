const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { TOTP } = require('otpauth');
const { app, integration, pool, request, signupProof } = require('./helpers');
const { checkPublicData } = require('../src/db/check-production');

const { initialReviewer } = require('../src/services/initialReviewer');

test('the owner key is independent, bound to one UUID and stable after registration opens', () => {
  const id = randomUUID();
  const key = randomBytes(32).toString('hex');
  const config = { INITIAL_REVIEWER_ID: id, INITIAL_REVIEWER_KEY: key };
  const email = 'owner@company.org';
  const setup = initialReviewer({ ...config, REGISTRATION_REVIEWER_EMAIL: email });
  assert.equal(initialReviewer({}), null);
  assert.equal(setup.email, email);
  assert.equal(initialReviewer(config).email, undefined);
  assert.ok(initialReviewer(config).secret.base32 === setup.secret.base32);
  assert.ok(initialReviewer({ ...config, INITIAL_REVIEWER_ID: randomUUID() }).secret.base32 !== setup.secret.base32);
  for (const change of [
    { INITIAL_REVIEWER_ID: undefined }, { INITIAL_REVIEWER_KEY: undefined },
    { INITIAL_REVIEWER_KEY: '00'.repeat(32) }, { INITIAL_REVIEWER_ID: 'not-a-uuid' },
    { STAGING_ADMIN_ID: id }, { VITE_STAGING_ACCESS: 'true' },
    { ADMIN_TOTP_SECRETS: JSON.stringify({ [id]: 'conflict' }) },
    { ADMIN_TOTP_SECRETS: JSON.stringify({ [randomUUID()]: setup.secret.base32 }) },
    { JWT_SECRET: key }, { RESUME_ENCRYPTION_KEY: key }, { RESUME_SECRET_ACCESS_KEY: key },
  ]) assert.throws(() => initialReviewer({ ...config, ...change }));
});

const post = (token, path, body) => request('/api/admin/' + path, { token, method: 'POST', body });
const setup = token => request('/api/admin/setup', { token });
const pair = (token, code) => post(token, 'setup/confirm', { code });
const unlock = (token, code) => post(token, 'unlock', { code });
const overview = (token, adminToken) => request('/api/review/overview', {
  token, headers: adminToken ? { 'X-Admin-Session': adminToken } : {},
});

function unavailable(response) {
  assert.ok([403, 409].includes(response.status), 'Setup must be restricted or closed, received ' + response.status);
  assert.ok(!Object.hasOwn(response.body, 'secret'));
  assert.ok(!Object.hasOwn(response.body, 'adminToken'));
}

// Exercise the non-staging registration flow with synthetic mail delivered
// only to the in-process test inbox. A database owner still grants access.
async function operator(t) {
  const email = randomUUID() + '@company.org';
  const password = randomUUID();
  const inbox = [];
  t.after(() => {
    delete process.env.REGISTRATION_REVIEWER_EMAIL;
    delete process.env.INITIAL_REVIEWER_ID;
    delete process.env.INITIAL_REVIEWER_KEY;
    delete app().locals.verificationMailer;
  });
  process.env.REGISTRATION_REVIEWER_EMAIL = email;
  const who = { email, role: 'seeker' };
  const proof = await signupProof(who);
  const registered = await request('/api/auth/signup', {
    method: 'POST', body: { ...who, ...proof, password, fullName: 'First Reviewer' },
  });
  assert.equal(registered.status, 200);
  const { token, profile } = registered.body;
  assert.equal(profile.email_verified, true);
  assert.equal(profile.is_reviewer, false);
  const id = profile.id;
  process.env.INITIAL_REVIEWER_ID = id;
  process.env.INITIAL_REVIEWER_KEY = randomBytes(32).toString('hex');
  app().locals.verificationMailer = {
    async sendMail(message) {
      assert.equal(message.to, email);
      assert.doesNotMatch(message.subject + message.text, /staging/i);
      inbox.push(message.text.match(/\b\d{8}\b/)[0]);
      return { accepted: [message.to] };
    },
  };
  const login = async () => {
    const response = await request('/api/auth/login', { method: 'POST', body: { email, password } });
    assert.equal(response.status, 200);
    return response.body.token;
  };
  const grant = async () => {
    await pool.query(`WITH account AS (
        UPDATE users SET session_version=session_version+1 WHERE id=$1 RETURNING id
      ) INSERT INTO reviewers (user_id) SELECT id FROM account`, [id]);
    assert.equal((await setup(token)).status, 401);
    return login();
  };
  return { email, id, token, grant, login, inbox };
}

integration('initial pairing needs a live reviewer grant, matching UUID and verified mailbox', async t => {
  const user = await operator(t);
  unavailable(await post(user.token, 'setup/request'));
  const token = await user.grant();
  process.env.INITIAL_REVIEWER_ID = randomUUID();
  unavailable(await post(token, 'setup/request'));
  process.env.INITIAL_REVIEWER_ID = user.id;
  process.env.REGISTRATION_REVIEWER_EMAIL = 'other@company.org';
  unavailable(await post(token, 'setup/request'));
  process.env.REGISTRATION_REVIEWER_EMAIL = user.email;
  await pool.query('UPDATE users SET verified_email=NULL WHERE id=$1', [user.id]);
  unavailable(await post(token, 'setup/request'));
  await pool.query('UPDATE users SET verified_email=email WHERE id=$1', [user.id]);
  assert.equal(user.inbox.length, 0);
  assert.equal((await post(token, 'setup/request')).status, 200);
  assert.equal(user.inbox.length, 1);
  // An already sent setup code cannot outlive the restricted phase.
  delete process.env.REGISTRATION_REVIEWER_EMAIL;
  unavailable(await pair(token, user.inbox[0]));
  unavailable(await post(token, 'setup/request'));
  await assert.rejects(checkPublicData(pool), /reviewer|authenticator|unlock/i);
  process.env.REGISTRATION_REVIEWER_EMAIL = user.email;
  await pool.query('DELETE FROM reviewers WHERE user_id=$1', [user.id]);
  unavailable(await pair(token, user.inbox[0]));
  assert.equal(user.inbox.length, 1);
});

integration('production pairing is bound to one login, closes on first unlock and stays closed at launch', async t => {
  const user = await operator(t);
  const token = await user.grant();
  assert.equal((await setup(token)).body.needsEnrollment, true);
  unavailable(await post(token, 'enrollment/request'));
  assert.equal((await post(token, 'setup/request', { to: 'other@company.org' })).status, 400);
  assert.equal((await post(token, 'setup/request')).status, 200);
  assert.equal((await post(token, 'setup/request')).status, 429);
  assert.equal(user.inbox.length, 1);
  const [code] = user.inbox;
  unavailable(await post(token, 'enrollment/confirm', { code }));
  const second = await user.login();
  assert.equal((await pair(second, code)).status, 400);
  const paired = await pair(token, code);
  assert.equal(paired.status, 200);
  assert.match(paired.headers.get('cache-control'), /no-store/);
  assert.equal(paired.body.expires_in, 300);
  assert.ok(/^[A-Z2-7]{32}$/.test(paired.body.secret));
  assert.equal((await pair(token, code)).status, 400);
  assert.equal((await overview(token)).status, 403);
  // Issuing a QR is not evidence that the operator successfully scanned it.
  delete process.env.REGISTRATION_REVIEWER_EMAIL;
  await assert.rejects(checkPublicData(pool), /reviewer|authenticator|unlock/i);
  process.env.REGISTRATION_REVIEWER_EMAIL = user.email;
  const totp = new TOTP({ secret: paired.body.secret });
  const timestamp = Date.now();
  const firstCode = totp.generate({ timestamp });
  assert.equal((await unlock(second, firstCode)).status, 403);
  const first = await unlock(token, firstCode);
  assert.equal(first.status, 200);
  assert.equal((await overview(token, first.body.adminToken)).status, 200);
  assert.equal((await setup(token)).body.needsEnrollment, false);
  unavailable(await post(token, 'setup/request'));
  unavailable(await pair(token, code));
  assert.equal((await request('/api/admin/lock', {
    method: 'POST', token, headers: { 'X-Admin-Session': first.body.adminToken },
  })).status, 200);

  delete process.env.REGISTRATION_REVIEWER_EMAIL;
  await checkPublicData(pool);
  const fresh = await user.login();
  unavailable(await post(fresh, 'setup/request'));
  unavailable(await pair(fresh, code));
  assert.equal((await unlock(fresh, firstCode)).status, 403);
  // Use the next accepted time step without waiting 30 seconds in CI.
  const nextCode = totp.generate({ timestamp: Math.max(Date.now(), timestamp + 30_000) });
  const again = await unlock(fresh, nextCode);
  assert.equal(again.status, 200);
  assert.equal((await overview(fresh, again.body.adminToken)).status, 200);
  assert.equal(user.inbox.length, 1);
  // An unlock by one reviewer must not count for a different, otherwise
  // eligible, verified and granted reviewer.
  delete process.env.INITIAL_REVIEWER_ID;
  delete process.env.INITIAL_REVIEWER_KEY;
  const other = await operator(t);
  await other.grant();
  delete process.env.REGISTRATION_REVIEWER_EMAIL;
  await assert.rejects(checkPublicData(pool), /reviewer|authenticator|unlock/i);
});
