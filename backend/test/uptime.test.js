const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkUptime } = require('../scripts/check-uptime');

const health = 'https://hireonyx-public.onrender.com/api/health';
const login = 'https://hireonyx-public.onrender.com/login';
const publicHealth = 'https://hireonyx.vellnorth.com/api/health';
const publicLogin = 'https://hireonyx.vellnorth.com/login';
const totals = 'https://hireonyx.vellnorth.com/api/jobs/locations';
const stagingLogin = 'https://jobs.vellnorth.com/login';
const redirect = (location = publicLogin, status = 302) => new Response(null, { status, headers: { location } });
const empty = { Bengaluru: 0, Pune: 0, Mumbai: 0, Hyderabad: 0, Delhi: 0, Chennai: 0, Kolkata: 0, Remote: 0 };
const board = (counts = empty) => Response.json({ success: true, counts });
const html = '<title>HireOnyx — Jobs and internships in India</title><div id="root"></div>' +
  '<script type="module" crossorigin src="/assets/index-aB-_0123.js"></script>';
const page = body => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
const api = (time, extra) => Response.json({ status: 'ok', timestamp: new Date(time).toISOString(), ...extra });

// No real time delays, DNS, provider requests, account or environment needed.
async function simulate(handler) {
  let time = Date.parse('2026-01-01T12:00:00Z');
  const calls = [], sleeps = [];
  const result = await checkUptime({
    now: () => time,
    sleep: async ms => { sleeps.push(ms); time += ms; },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return handler(url, time, calls.length, ms => { time += ms; });
    },
  });
  for (const { url, options } of calls) {
    assert([health, login, publicHealth, publicLogin, totals].includes(url));
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'manual');
    assert.deepEqual(options.headers, { Accept: [login, publicLogin].includes(url) ? 'text/html' : 'application/json', ...(url === totals && { 'X-HireOnyx-Fresh': '1' }) });
    assert(options.signal instanceof AbortSignal);
  }
  return { ...result, urls: calls.map(call => call.url), sleeps };
}

function served(url, time) {
  if (url === login) return redirect();
  if (url === publicLogin) return page(html);
  if (url === totals) return board();
  return api(time);
}

test('availability requires fresh health, public login HTML and database-backed job totals', async () => {
  const result = await simulate(served);
  assert.equal(result.ok, true);
  assert.deepEqual(result.urls, [health, login, publicHealth, publicLogin, totals]);
  assert.deepEqual(result.sleeps, []);
});

test('the public site may wake slowly or initially serve a loading page', async () => {
  const result = await simulate((url, time, n) => {
    if (n === 1) throw new Error('private error');
    if (n === 2) return new Response(null, { status: 502 });
    if (n === 3) return page('Waking up');
    if (n === 4) return new Response(null, { status: 503 });
    if (n === 6) return page('Starting');
    return served(url, time);
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.sleeps, Array(5).fill(15_000));
  assert.deepEqual(result.urls, [health, health, health, health, health, login, health, login, publicHealth, publicLogin, totals]);
  assert.match(result.message, /attempt 6$/);
});

test('an unrouted alias tries the public page once but still requires the entire check', async () => {
  const cold = () => new Response(null, { status: 502, headers: { 'x-render-routing': 'no-deploy' } });
  const recovered = await simulate((url, time, n) => n === 1 ? cold() : served(url, time));
  assert.equal(recovered.ok, true);
  assert.deepEqual(recovered.urls, [health, publicLogin, health, login, publicHealth, publicLogin, totals]);
  assert.match(recovered.message, /attempt 2$/);
  const down = await simulate((url, time) => url === health ? cold() : served(url, time));
  assert.equal(down.ok, false);
  assert.deepEqual(down.urls, [health, publicLogin, ...Array(6).fill(health)]);
  assert.equal(down.sleeps.length, 6);
});

test('health rejects stale, future, invalid and unready responses within the retry limit', async () => {
  for (const reply of [
    t => api(t - 61_000), t => api(t + 61_000), t => api(t, { timestamp: 'invalid' }),
    t => api(t, { status: 'starting' }), () => Response.json({ status: 'ok' }),
  ]) {
    const result = await simulate((_, time) => reply(time));
    assert.equal(result.ok, false);
    assert.deepEqual(result.urls, Array(7).fill(health));
    assert.match(result.message, /health failed/);
  }
});

test('a redirect, refusal or oversized reply ends the check without publishing response data', async () => {
  for (const reply of [
    () => new Response('private', { status: 302, headers: { location: 'https://private.example/' } }),
    () => new Response('private', { status: 403 }),
    () => page(html + 'private'.repeat(10_000)),
  ]) {
    const result = await simulate((url, time) => url === health ? api(time) : reply());
    assert.equal(result.ok, false);
    assert.deepEqual(result.urls, [health, login]);
    assert.match(result.message, /login failed/);
    assert.doesNotMatch(result.message, /private/);
  }
});

test('unexpected application HTML fails without loading any referenced assets', async () => {
  for (const body of [html.replace('/assets/', 'https://other.example/'), '<base href="https://other.example/">' + html,
    html.replace('id="root"', 'id="other"')]) {
    const result = await simulate((url, time) => url === health ? api(time) : page(body));
    assert.equal(result.ok, false);
    assert.match(result.message, /login failed/);
  }
});

test('slow requests share one deadline and redact error details', async () => {
  const result = await simulate((url, time, n, advance) => {
    advance(15_000);
    throw new Error('private provider details');
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.urls, Array(4).fill(health));
  assert.match(result.message, /connection failed or timed out/);
  assert.doesNotMatch(result.message, /private/);
});

async function cutover(overrides = {}, latency = 0) {
  const urls = [];
  let time = Date.parse('2026-01-01T12:00:00Z');
  const result = await checkUptime({
    now: () => time,
    sleep: async ms => { time += ms; },
    fetchImpl: async (url, options) => {
      urls.push(url);
      time += latency;
      assert.equal(options.redirect, 'manual');
      assert.equal(options.credentials, 'omit');
      if (overrides[url]) return overrides[url]();
      return served(url, time);
    },
  });
  return { ...result, urls };
}

test('only the exact Render login redirect starts a fresh set of public checks', async () => {
  const result = await cutover();
  assert.equal(result.ok, true);
  assert.deepEqual(result.urls, [health, login, publicHealth, publicLogin, totals]);
  assert.match(result.message, /hireonyx\.vellnorth\.com/);
  for (const [url, response] of [
    [health, redirect], [login, () => redirect(publicLogin, 301)],
    [login, () => redirect(publicLogin + '?private')], [publicHealth, redirect], [publicLogin, redirect],
  ]) {
    const rejected = await cutover({ [url]: response });
    assert.equal(rejected.ok, false);
    assert.deepEqual(rejected.urls, result.urls.slice(0, result.urls.indexOf(url) + 1));
    assert.doesNotMatch(rejected.message, /private/);
  }
});

test('public health and login must both pass within the original deadline', async () => {
  for (const [url, retries] of [
    [publicHealth, [publicHealth, publicHealth, publicHealth]],
    [publicLogin, [publicHealth, publicLogin, publicHealth, publicLogin]],
  ]) {
    const result = await cutover({ [url]: () => new Response(null, { status: 503 }) }, 15_000);
    assert.equal(result.ok, false);
    assert.ok(result.message.startsWith(url + ' failed'));
    assert.deepEqual(result.urls, [health, login, ...retries]);
  }
});

test('a staging redirect, a default-host login page or another redirect cannot pass for the live site', async () => {
  for (const url of [publicHealth, publicLogin, totals]) {
    const failed = await cutover({ [url]: () => redirect(stagingLogin) });
    assert.equal(failed.ok, false);
    assert.deepEqual(failed.urls, [health, login, publicHealth, publicLogin, totals].slice(0, failed.urls.length));
  }
  for (const target of [stagingLogin, publicLogin + '?x', publicLogin + '#x', publicLogin + '/',
    'http://hireonyx.vellnorth.com/login', 'https://hireonyx.vellnorth.com.example.org/login']) {
    const failed = await cutover({ [login]: () => redirect(target) });
    assert.equal(failed.ok, false);
    assert.deepEqual(failed.urls, [health, login]);
  }
  assert.equal((await cutover({ [login]: () => page(html) })).ok, false);
});

test('a green health endpoint cannot hide an unavailable or malformed job board', async () => {
  for (const reply of [
    () => new Response('private', { status: 503 }),
    () => page('loading private data'),
    () => Response.json({ success: false, counts: empty }),
    () => board({ ...empty, Pune: 'private' }),
    () => board({ ...empty, Mumbai: -1 }),
    () => board({ ...empty, Remote: 1.5 }),
    () => board({}),
  ]) {
    const result = await cutover({ [totals]: reply });
    assert.equal(result.ok, false);
    assert.equal(result.urls.filter(path => path === totals).length, 7);
    assert.ok(result.message.startsWith(totals + ' failed'));
    assert.doesNotMatch(result.message, /private/);
  }
  let attempts = 0;
  const recovered = await cutover({ [totals]: () => ++attempts === 1
    ? new Response(null, { status: 503 }) : board({ ...empty, Pune: 3 }) });
  assert.equal(recovered.ok, true);
  assert.match(recovered.message, /attempt 2$/);
  assert.deepEqual(recovered.urls, [health, login, publicHealth, publicLogin, totals, publicHealth, publicLogin, totals]);
});
