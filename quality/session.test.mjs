// Browser regression check for the combined public build. The app handles
// every request, including login, resume and logout. No mocked auth responses.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { request } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { chromium } from 'playwright-core';
import helpers from '../backend/test/helpers.js';
import { publicFrontend } from '../backend/serve-public.js';
import { createApp } from '../backend/server.js';

const { integration, signup, provision, pool } = helpers;
const host = 'careers.hireonyx.example';
const site = 'https://' + host;
const chrome = process.env.CHROME_PATH ||
  ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL first.');

async function browserFixture(t) {
  assert.ok(chrome, 'Set CHROME_PATH to a local Chrome or Chromium binary.');
  process.env.FRONTEND_URL = site;
  const frontend = publicFrontend({ NODE_ENV: 'production', FRONTEND_URL: site });
  const server = createApp({ frontend }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const browser = await chromium.launch({
    executablePath: chrome, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  t.after(() => browser.close());

  // Chromium sees an HTTPS origin. Forward requests to loopback like a TLS
  // terminator. Keep genuine browser headers (especially Cookie and Origin).
  // No browser DNS, external requests, redirects or shared cookie jar.
  return async ({ dropLoginBody = false } = {}) => {
    const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' });
    await context.route('**/*', async route => {
      const req = route.request();
      const { origin, pathname, search } = new URL(req.url());
      if (origin !== site) return route.abort();
      const upstream = request({
        hostname: '127.0.0.1', port: server.address().port,
        path: pathname + search, method: req.method(),
        headers: { ...await req.allHeaders(), host, connection: 'close' },
      });
      const pending = once(upstream, 'response');
      upstream.end(req.postDataBuffer());
      const [res] = await pending;
      const headers = { ...res.headers };
      if (headers['set-cookie']) headers['set-cookie'] = headers['set-cookie'].join('\n');
      delete headers.connection;
      delete headers['transfer-encoding'];
      let body = await buffer(res);
      // Simulate a lost login body after Chromium receives the real cookie.
      if (dropLoginBody && pathname === '/api/auth/login' && req.method() === 'POST' && res.statusCode === 200) {
        dropLoginBody = false;
        body = Buffer.alloc(0);
        headers['content-length'] = '0';
      }
      return route.fulfill({ status: res.statusCode, headers, body });
    });
    return context;
  };
}

async function signIn(t, newContext, role, path) {
  const account = await signup(role === 'recruiter' ? 'recruiter' : 'seeker', { verified: true });
  const authenticator = role === 'reviewer' ? await provision(account) : null;
  const context = await newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  const button = name => page.getByRole('button', { name, exact: true });
  const authRequests = [];
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/auth/')) authRequests.push(pathname);
  });
  await page.goto(site + path);
  await page.getByLabel('Email address').fill(account.profile.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await button('Sign in').click();
  const workspace = role === 'reviewer' ? page.getByLabel('Authenticator code')
    : role === 'recruiter' ? page.getByRole('region', { name: 'Job listings' })
      : page.getByText('No applications yet');
  await workspace.waitFor();
  assert.equal(page.url(), site + path);
  return { account, authenticator, authRequests, button, context, page, workspace };
}

async function checkStorage(page) {
  // Never log a cookie or token, even if the assertion fails.
  const cookies = await page.context().cookies(site);
  assert.equal(cookies.length, 1);
  const [cookie] = cookies;
  assert.ok(cookie.httpOnly && cookie.secure && cookie.sameSite === 'Strict');
  assert.equal(cookie.domain, host);
  assert.equal(cookie.path, '/');
  assert.ok(await page.evaluate(() => {
    const tab = sessionStorage.getItem('hx-tab');
    return /^[0-9a-f]{64}$/.test(tab) && sessionStorage.length === 1 &&
      Object.keys(localStorage).every(key => key === 'hn-theme') && !document.cookie;
  }), 'only a tab handle and theme may be kept in browser storage');
}

integration('Public sign-in survives real browser refresh and respects revocation', async t => {
  const newContext = await browserFixture(t);
  for (const [role, path] of [['seeker', '/dashboard'], ['recruiter', '/recruiter/dashboard'], ['reviewer', '/admin']]) {
    await t.test(role + ' returns to the same workspace without re-entering a password', async t => {
      const { authenticator, authRequests, button, context, page, workspace } = await signIn(t, newContext, role, path);
      await checkStorage(page);
      if (authenticator) {
        await workspace.fill(authenticator.generate());
        await button('Unlock admin').click();
        await page.getByText('No pending reviews').waitFor();
      }

      // A fresh independent tab shares cookies, but has no sessionStorage
      // handle. It must neither inherit the session nor revoke the first tab.
      const other = await context.newPage();
      await other.goto(site + path);
      await other.getByLabel('Email address').waitFor();
      await other.close();

      const navigations = [];
      page.on('framenavigated', frame => {
        if (frame === page.mainFrame()) navigations.push(new URL(frame.url()).pathname);
      });
      await page.reload();
      await workspace.waitFor();
      assert.equal(page.url(), site + path);
      assert.ok(!navigations.includes('/login'), 'reload must not redirect through login');
      assert.equal(authRequests.filter(p => p === '/api/auth/login').length, 1);
      assert.equal(authRequests.filter(p => p === '/api/auth/resume').length, 1);
      await checkStorage(page);
      if (authenticator) {
        assert.equal(await button('Lock admin').count(), 0);
        assert.equal(await page.getByText('No pending reviews').count(), 0);
      }

      const loggedOut = page.waitForResponse(site + '/api/auth/logout');
      await button('Sign out').click();
      assert.equal((await loggedOut).status(), 200);
      await page.goto(site + path);
      await page.getByLabel('Email address').waitFor();
      assert.equal((await context.cookies(site)).length, 0);
      assert.equal(await page.evaluate(() => sessionStorage.getItem('hx-tab') === null), true);
    });
  }
  await t.test('a lost successful login response body is recovered without replaying credentials', async t => {
    const interrupted = () => newContext({ dropLoginBody: true });
    const { authRequests, page, workspace } = await signIn(t, interrupted, 'seeker', '/dashboard');
    assert.deepEqual(authRequests, ['/api/auth/login', '/api/auth/resume']);
    await checkStorage(page);
    await page.reload();
    await workspace.waitFor();
    assert.equal(page.url(), site + '/dashboard');
    assert.deepEqual(authRequests, ['/api/auth/login', '/api/auth/resume', '/api/auth/resume']);
    await checkStorage(page);
  });
  await t.test('server revocation wins over the local session on refresh', async t => {
    const { account, page } = await signIn(t, newContext, 'seeker', '/dashboard');
    await pool.query('UPDATE users SET session_version=session_version+1 WHERE id=$1', [account.profile.id]);
    const revoked = page.waitForResponse(site + '/api/auth/resume');
    await page.reload();
    assert.equal((await revoked).status(), 401);
    await page.getByLabel('Email address').waitFor();
    assert.equal(new URL(page.url()).pathname, '/login');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hx-tab') === null), true);
  });
});
