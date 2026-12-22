const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkUptime } = require('../scripts/check-uptime');

const health = 'https://hireonyx-public.onrender.com/api/health';
const login = 'https://hireonyx-public.onrender.com/login';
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
    assert([health, login].includes(url));
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'manual');
    assert.deepEqual(options.headers, { Accept: url === health ? 'application/json' : 'text/html' });
    assert(options.signal instanceof AbortSignal);
  }
  return { ...result, urls: calls.map(call => call.url), sleeps };
}

test('availability reads only current health and the expected login HTML', async () => {
  const result = await simulate((url, time) => url === health ? api(time) : page(html));
  assert.equal(result.ok, true);
  assert.deepEqual(result.urls, [health, login]);
  assert.deepEqual(result.sleeps, []);
});

test('the public site may wake slowly or initially serve a loading page', async () => {
  const result = await simulate((url, time, n) => {
    if (n === 1) throw new Error('private error');
    if (n === 2) return new Response(null, { status: 502 });
    if (n === 3) return page('Waking up');
    if (n === 4) return new Response(null, { status: 503 });
    if (n === 6) return page('Starting');
    return url === health ? api(time) : page(html);
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.sleeps, Array(5).fill(15_000));
  assert.deepEqual(result.urls, [health, health, health, health, health, login, health, login]);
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
