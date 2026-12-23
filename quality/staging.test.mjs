// Exercise the compiled invite-only build with no live DNS, accounts or mail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import axe from 'axe-core';

const dist = join(import.meta.dirname, '../frontend/dist');
const site = 'https://hireonyx-local.test';
const api = 'https://fictional-review.onrender.com';
const chrome = process.env.CHROME_PATH ||
  ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
const read = file => readFileSync(join(dist, file), 'utf8');
const policy = JSON.parse(read('vercel.json')).headers.find(entry => entry.source === '/(.*)');
const headers = Object.fromEntries(policy.headers.map(({ key, value }) => [key, value]));
const revision = process.env.STAGING_COMMIT;
const cors = {
  'Access-Control-Allow-Origin': site, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'content-type,authorization,x-admin-session,x-hireonyx-session',
  'Access-Control-Allow-Credentials': 'true',
};
const dashboards = {
  '/api/applications/mine': { applications: [] },
  '/api/applications/recruiter': { applications: [] },
  '/api/jobs/mine': { jobs: [] },
  '/api/onboarding': { memberships: [], email_verified: true },
  '/api/admin/enrollment': { needsEnrollment: false },
  '/api/review/overview': {
    pending_recruiters: 0, pending_jobs: 0, pending_reports: 0, open_jobs: 0,
    disabled_accounts: 0, recruiter_accounts: 0,
  },
};

test('invited build pins its API, disallows indexing and names the tested revision', () => {
  assert.match(revision ?? '', /^[a-f0-9]{40}$/);
  assert.equal(headers['X-Robots-Tag'], 'noindex, nofollow, noarchive');
  assert.equal(headers['Referrer-Policy'], 'no-referrer');
  const csp = headers['Content-Security-Policy'].split('; ');
  assert.deepEqual(csp.filter(item => item.startsWith('connect-src ')), ["connect-src 'self' " + api]);
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(read('index.html').includes('Build ' + revision.slice(0, 12)));
  assert.equal(read('robots.txt'), 'User-agent: *\nDisallow: /\n');
});

// Never continue a request to the network. Model only the API calls needed
// for an already enrolled reviewer and two verified, invited accounts.
async function fixture(route, state) {
  const request = route.request();
  const { origin, pathname } = new URL(request.url());
  const verb = request.method();
  if (origin === site && verb === 'GET') {
    if (request.isNavigationRequest()) return route.fulfill({ headers, path: join(dist, 'index.html') });
    if (/^\/(assets|images)\/[\w-]+\.(js|css|woff2|webp)$/.test(pathname) ||
        ['/appearance.js', '/favicon.svg'].includes(pathname)) {
      return route.fulfill({ path: join(dist, pathname) });
    }
  }
  if (origin === api) {
    const reply = result => route.fulfill({ headers: cors, json: { success: true, ...result } });
    if (verb === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (verb === 'GET' && pathname === '/api/health') {
      assert.equal(request.headers().authorization, undefined);
      if (state.cold && state.trace.length < 2) {
        const status = state.trace.length === 0 ? 502 : 503;
        state.trace.push(status);
        return route.fulfill({ status, headers: cors, contentType: 'text/html', body: 'Starting' });
      }
      state.trace.push('ready');
      return reply({ status: 'ok' });
    }
    if (verb === 'POST' && pathname === '/api/auth/login') {
      assert.equal(request.headers().authorization, undefined);
      assert.equal(request.headers().referer, undefined);
      state.trace.push(state.role);
      const profile = {
        id: state.role, role: state.role === 'recruiter' ? 'recruiter' : 'seeker',
        is_reviewer: state.role === 'admin', email_verified: true,
        full_name: 'Example Preview', email: 'preview@example.test',
      };
      return reply({ profile, expiresIn: 600, token: 'fixture' });
    }
    assert.equal(request.headers().authorization, 'Bearer fixture');
    if (verb === 'GET' && Object.hasOwn(dashboards, pathname)) {
      if (pathname === '/api/review/overview') assert.equal(request.headers()['x-admin-session'], 'fixture-admin');
      return reply(dashboards[pathname]);
    }
    if (state.role === 'admin' && verb === 'POST' && pathname === '/api/admin/unlock') {
      state.trace.push('unlock');
      return reply({ adminToken: 'fixture-admin', expiresIn: 600 });
    }
    if (state.role === 'admin' && verb === 'POST' && pathname === '/api/admin/lock') {
      assert.equal(request.headers()['x-admin-session'], 'fixture-admin');
      state.trace.push('lock');
      return reply({});
    }
  }
  state.errors.push('Unexpected request ' + verb + ' ' + origin + pathname);
  return route.abort();
}

async function checkScreen(page, label) {
  const result = await page.evaluate(async () => {
    await document.fonts.ready;
    const report = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    });
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      problems: report.violations.map(v => [v.id, v.nodes.slice(0, 2).map(n => n.target)]),
    };
  });
  assert.ok(result.overflow <= 1, label + ' horizontal overflow');
  assert.deepEqual(result.problems, [], label + ' accessibility');
}

async function invitedJourney(t, width, height, dark, cold) {
  assert.ok(chrome, 'Set CHROME_PATH to a local Chrome or Chromium binary.');
  const browser = await chromium.launch({
    executablePath: chrome, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width, height }, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const state = { cold, trace: [], errors: [] };
  await context.route('**/*', route => fixture(route, state));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', error => state.errors.push(error.message));
  page.on('console', event => {
    // Chromium may report the simulated gateway responses as load errors.
    if (event.type() !== 'error') return;
    if (cold && event.location().url === api + '/api/health' && /\b50[23]\b/.test(event.text())) return;
    state.errors.push(event.text().slice(0, 160));
  });
  await page.addInitScript({ content: axe.source });
  const button = name => page.getByRole('button', { name, exact: true });
  const link = name => page.getByRole('link', { name, exact: true });
  const visit = async path => {
    await page.goto(site + path);
    await page.getByText('Invited testers only. Use fictional details and sample PDFs.').waitFor();
  };

  await visit('/signup');
  await button('Send setup code').waitFor();
  assert.equal(new URL(page.url()).pathname, '/forgot-password');
  const mode = page.getByRole('switch', { name: 'Dark mode' });
  assert.equal(await mode.getAttribute('aria-checked'), 'true');
  if (!dark) await mode.press('Space');
  await checkScreen(page, 'invited setup');

  await visit('/login');
  await link('Set up password').waitFor();
  assert.equal(await mode.getAttribute('aria-checked'), String(dark));
  assert.equal(await link('Create account').count(), 0);
  await checkScreen(page, 'invited login');
  await link('Forgot password?').click();
  await button('Send reset code').waitFor();
  await checkScreen(page, 'invited recovery');

  for (const [identity, path] of [['seeker', '/dashboard'], ['recruiter', '/recruiter/dashboard'], ['admin', '/admin']]) {
    state.role = identity;
    await visit(path);
    await page.getByLabel('Email address').fill('preview@example.test');
    await page.getByLabel('Password', { exact: true }).fill('synthetic fixture input');
    await button('Sign in').click();
    if (identity === 'seeker' && cold) {
      const notice = page.getByText(/Connecting to HireOnyx/);
      await notice.waitFor();
      assert.ok(!state.trace.includes('seeker'), 'wait for service readiness before submitting');
      await notice.waitFor({ state: 'hidden' });
    }
    if (identity === 'seeker') await page.getByText('No applications yet').waitFor();
    if (identity === 'recruiter') await page.getByRole('region', { name: 'Job listings' }).waitFor();
    if (identity === 'admin') {
      const code = page.getByLabel('Authenticator code');
      await code.waitFor();
      await checkScreen(page, 'admin challenge');
      await code.fill('123456');
      await button('Unlock admin').click();
      await page.getByText('No pending reviews').waitFor();
    }
    assert.equal(new URL(page.url()).pathname, path);
    await checkScreen(page, identity);
    if (identity === 'admin') {
      await button('Lock admin').click();
      await page.getByLabel('Authenticator code').waitFor();
    }
  }
  assert.deepEqual(state.trace, [
    ...(cold ? [502, 503] : []), 'ready', 'seeker', 'ready', 'recruiter', 'ready', 'admin', 'unlock', 'lock',
  ]);
  assert.deepEqual(state.errors, []);
}

for (const cold of [false, true]) {
  for (const [width, height, dark] of [[360, 800, true], [1440, 960, false]]) {
    const label = 'invited roles at ' + width + 'px ' + (dark ? 'dark' : 'light') + (cold ? ' after 502 and 503' : ' when ready');
    test(label, { timeout: 180000 }, t => invitedJourney(t, width, height, dark, cold));
  }
}
