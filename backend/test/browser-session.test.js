const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { integration, apiUrl, pool, provision, request, signup, signupProof } = require('./helpers');

const origin = 'http://localhost:5173';
const sessionHeader = 'X-HireOnyx-Session';
const handle = () => randomBytes(32).toString('hex');
const browser = (slot, cookie) => ({ Origin: origin, [sessionHeader]: slot, ...(cookie && { Cookie: cookie }) });
const post = (path, headers, body, token) => request('/api/auth/' + path, { method: 'POST', headers, body, token });
const login = (account, slot, cookie) =>
  post('login', browser(slot, cookie), { email: account.profile.email, password: account.password });
const resume = (slot, cookie) => post('resume', browser(slot, cookie));
const pair = response => response.headers.get('set-cookie').split(';')[0];

function checkSession(response) {
  assert.equal(response.status, 200, response.body.error);
  assert.equal(response.body.sessionRestorable, true);
  assert.equal(response.body.expiresIn, 3600);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /^__Host-hx-[0-9a-f]{64}=/);
  assert.match(cookie, /; Path=\//);
  assert.match(cookie, /; HttpOnly/);
  assert.match(cookie, /; Secure/);
  assert.match(cookie, /; Max-Age=3600/);
  assert.doesNotMatch(cookie, /Domain=/i);
  assert.ok(!cookie.includes(response.body.token));
  return cookie.split(';')[0];
}

integration('credentialed CORS is limited to session POSTs from exact allowed origins', async () => {
  const preflight = (path, from = origin) => fetch(apiUrl() + '/api/auth/' + path, {
    method: 'OPTIONS', headers: {
      Origin: from, 'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Authorization,Content-Type,X-HireOnyx-Session',
    },
  });
  for (const path of ['login', 'signup', 'resume', 'password', 'logout']) {
    const response = await preflight(path);
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    assert.equal(response.headers.get('access-control-allow-methods'), 'POST');
    assert.match(response.headers.get('access-control-allow-headers'), /X-HireOnyx-Session/);
  }
  for (const path of ['me', 'signup/request', 'reset-password', 'forgot-password']) {
    const response = await preflight(path);
    assert.equal(response.headers.get('access-control-allow-credentials'), null);
    assert.doesNotMatch(response.headers.get('access-control-allow-headers'), /X-HireOnyx-Session/);
  }
  assert.equal((await preflight('resume', 'https://other.example.test')).status, 403);
  assert.equal((await post('login', { [sessionHeader]: handle() })).status, 403);
  assert.equal((await post('signup', browser('invalid'))).status, 400);
});

integration('verified signup restores the same bearer and live profile without another code or a sliding expiry', async t => {
  const slot = handle();
  const account = { email: randomUUID() + '@example.test', role: 'seeker', password: randomUUID(), fullName: 'Test User' };
  const response = await post('signup', browser(slot), { ...account, ...await signupProof(account) });
  const cookie = checkSession(response);
  assert.match(response.headers.get('set-cookie'), /; SameSite=Strict/);
  assert.doesNotMatch(response.headers.get('set-cookie'), /Partitioned/);
  await pool.query("UPDATE profiles SET full_name='Changed Name' WHERE id=$1", [response.body.profile.id]);
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now + 120_000);
  const restored = await resume(slot, cookie);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.token, response.body.token);
  assert.equal(restored.body.profile.full_name, 'Changed Name');
  assert.equal(restored.body.sessionRestorable, true);
  assert.ok(restored.body.expiresIn > 0 && restored.body.expiresIn <= 3480);
  assert.equal(restored.headers.get('set-cookie'), null);
  clock.mock.mockImplementation(() => now + 3600_000);
  assert.equal((await resume(slot, cookie)).status, 401);
  assert.equal((await request('/api/auth/me', { token: response.body.token })).status, 401);
});

integration('replacing the HTTP server preserves a live login and cannot restore a revoked one', async t => {
  const { createApp } = require('../server');
  const user = await signup('recruiter', { verified: true });
  const slot = handle();
  // Rebind the same loopback origin with a fresh Express app on each turn.
  // Only the fixture database, signing key and browser state should matter.
  let port = 0;
  async function serve(action) {
    const server = createApp().listen(port, '127.0.0.1');
    await once(server, 'listening');
    port = server.address().port;
    try {
      return await action('http://127.0.0.1:' + port + '/api/auth/');
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  }
  const signedIn = await serve(async base => {
    const response = await fetch(base + 'login', {
      method: 'POST', headers: { ...browser(slot), 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({ email: user.profile.email, password: user.password }),
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  });
  const headers = { ...browser(slot, checkSession(signedIn)), Connection: 'close' };
  const later = Date.now() + 60_000;
  t.mock.method(Date, 'now', () => later);
  await serve(async base => {
    const response = await fetch(base + 'resume', { method: 'POST', headers });
    assert.equal(response.status, 200);
    const restored = await response.json();
    assert.equal(restored.profile.id, user.profile.id);
    assert.ok(restored.token === signedIn.body.token);
    assert.ok(restored.expiresIn > 0 && restored.expiresIn <= 3540);
    const logout = await fetch(base + 'logout', {
      method: 'POST', headers: { ...headers, Authorization: 'Bearer ' + restored.token },
    });
    assert.equal(logout.status, 200);
    assert.equal((await logout.json()).success, true);
  });
  await serve(async base => {
    const denied = await fetch(base + 'resume', { method: 'POST', headers });
    assert.equal(denied.status, 401);
    assert.equal((await denied.json()).success, false);
  });
});

integration('a cookie and its tab selector can only be used together on the allowed origin and restore route', async () => {
  const slot = handle();
  const account = await signup('recruiter');
  const authenticated = await login(account, slot);
  const cookie = checkSession(authenticated);
  const [name, value] = cookie.split('=');
  for (const headers of [
    {}, { Origin: origin, Cookie: cookie }, browser(slot), browser(handle(), cookie),
    browser(slot, cookie + '; ' + cookie), browser(slot, name + '=invalid'),
    browser(slot, name + '=' + authenticated.body.token),
  ]) assert.equal((await post('resume', headers)).status, 401);
  assert.equal((await post('resume', { [sessionHeader]: slot, Cookie: cookie })).status, 403);
  assert.equal((await post('resume', { ...browser(slot, cookie), Origin: 'null' })).status, 403);
  assert.equal((await post('resume', { ...browser(slot, cookie), Origin: 'http://localhost:4173' })).status, 401);
  assert.equal((await post('resume', browser(slot, cookie), undefined, account.token)).status, 401);
  assert.equal((await request('/api/auth/me', { headers: browser(slot, cookie) })).status, 401);
  assert.equal((await request('/api/auth/me', { token: value })).status, 401);
  assert.equal((await post('logout', browser(slot, cookie))).status, 401);
  assert.equal((await request('/api/auth/resume', { headers: browser(slot, cookie) })).status, 404);
  assert.equal((await resume(slot, cookie)).status, 200);
});

integration('parallel roles keep distinct logins, refresh never supplies admin elevation and permissions stay live', async () => {
  const recruiter = await signup('recruiter');
  const admin = await signup();
  const totp = await provision(admin);
  const first = handle(), second = handle();
  const a = await login(recruiter, first);
  const b = await login(admin, second, pair(a));
  const jar = checkSession(a) + '; ' + checkSession(b);
  const elevation = await request('/api/admin/unlock', {
    method: 'POST', token: b.body.token, body: { code: totp.generate() },
  });
  assert.equal(elevation.status, 200);
  const restored = await resume(second, jar);
  assert.equal(restored.body.profile.is_reviewer, true);
  assert.equal(restored.body.adminToken, undefined);
  assert.equal((await request('/api/review/jobs', { token: restored.body.token })).status, 403);
  assert.equal((await resume(first, jar)).body.profile.id, recruiter.profile.id);
  const swapped = pair(a).split('=')[0] + '=' + pair(b).split('=')[1];
  assert.equal((await resume(first, swapped)).status, 401);
  await pool.query('DELETE FROM reviewers WHERE user_id=$1', [admin.profile.id]);
  assert.equal((await resume(second, jar)).body.profile.is_reviewer, false);
  await pool.query('UPDATE users SET disabled_at=now() WHERE id=$1', [recruiter.profile.id]);
  assert.equal((await resume(first, jar)).status, 401);
  assert.equal((await resume(second, jar)).status, 200);
});

integration('logout and password changes clear the matching cookie and revoke every copy, including other tabs', async () => {
  for (const path of ['logout', 'password']) {
    const user = await signup();
    const first = handle(), second = handle();
    const a = await login(user, first);
    const b = await login(user, second, pair(a));
    const jar = pair(a) + '; ' + pair(b);
    const body = path === 'password' ? { currentPassword: user.password, newPassword: randomUUID() } : undefined;
    const response = await post(path, browser(first, jar), body, a.body.token);
    assert.equal(response.status, 200);
    assert.equal(pair(response), pair(a).split('=')[0] + '=');
    assert.match(response.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/);
    assert.equal((await resume(first, jar)).status, 401);
    assert.equal((await resume(second, jar)).status, 401);
    assert.equal((await request('/api/auth/me', { token: b.body.token })).status, 401);
  }
});

integration('tab capacity and bearer-only clients preserve login without evicting unrelated sessions', async () => {
  const user = await signup();
  const bearer = await post('login', {}, { email: user.profile.email, password: user.password });
  assert.equal(bearer.status, 200);
  assert.equal(bearer.headers.get('set-cookie'), null);
  const full = Array.from({ length: 8 }, () => '__Host-hx-' + handle() + '=slot').join('; ');
  const fallback = await login(user, handle(), full);
  assert.equal(fallback.status, 200);
  assert.equal(fallback.body.sessionRestorable, false);
  assert.equal(fallback.headers.get('set-cookie'), null);
  assert.equal((await request('/api/auth/me', { token: fallback.body.token })).status, 200);
});

integration('invited sessions use partitioned cross-site cookies and recheck invitations on resume', async t => {
  const owner = await signup();
  const env = {
    STAGING_TEST_USERS: JSON.stringify({ recruiter: randomUUID(), candidate: randomUUID() }),
    STAGING_ADMIN_ID: owner.profile.id, STAGING_ADMIN_KEY: handle(), STAGING_EMAIL_TO: owner.profile.email,
    EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_' + randomUUID(), RESEND_FROM: 'onboarding@resend.dev',
  };
  Object.assign(process.env, env);
  t.after(() => { for (const key of Object.keys(env)) delete process.env[key]; });
  const slot = handle();
  const response = await login(owner, slot);
  const cookie = checkSession(response);
  assert.match(response.headers.get('set-cookie'), /; SameSite=None/);
  assert.match(response.headers.get('set-cookie'), /; Partitioned/);
  assert.equal((await resume(slot, cookie)).status, 200);
  process.env.STAGING_ADMIN_ID = randomUUID();
  assert.equal((await resume(slot, cookie)).status, 403);
});
