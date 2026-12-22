import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { checkPublicBundle, hostingPolicy, productionPolicy, stagingPolicy, validateApi } from '../scripts/deployment-policy.mjs';

const live = hostingPolicy();
const api = 'https://fictional-review.onrender.com';
const origin = 'https://api.hireonyx.example';

function cspOf(policy) {
  return policy.headers.find(item => item.source === '/(.*)').headers.find(rule => rule.key === 'Content-Security-Policy');
}

test('public builds detect stale staging labels and enrollment in HTML and lazy chunks', () => {
  const index = { type: 'asset', fileName: 'index.html', source: '<title>HireOnyx</title>' };
  const app = { type: 'chunk', fileName: 'main.js', code: '"Get a job in testing"' };
  assert.doesNotThrow(() => checkPublicBundle({ index, app }));
  assert.throws(() => checkPublicBundle({ index: { ...index, source: '<title>Hiring demo</title>' } }), /index\.html/);
  for (const code of ['HireOnyx staging', 'Try a skill match', 'Interactive example', 'This sample frontend job', 'Use fictional details', '/api/admin/enrollment',
    'Set up password', 'https://hireonyx-staging-api.onrender.com', 'Invited testers only']) {
    const admin = { ...app, fileName: 'admin.js', code };
    assert.throws(() => checkPublicBundle({ app, index, admin }), /admin\.js/);
    assert.throws(() => checkPublicBundle({ app, index, admin }, true), /admin\.js/);
  }
});

test('only a restricted first reviewer build can contain private pairing screens', () => {
  for (const code of ['/api/admin/setup', 'Authenticator setup QR code']) {
    const admin = { type: 'chunk', fileName: 'admin.js', code };
    assert.throws(() => checkPublicBundle({ admin }), /admin\.js/);
    assert.doesNotThrow(() => checkPublicBundle({ admin }, true));
  }
});

test('only a local preview can use HTTP loopback', () => {
  for (const origin of ['http://localhost:5000', 'http://127.0.0.1:5000/', 'http://[::1]:5000']) {
    validateApi(live, origin, false);
    assert.throws(() => validateApi(live, origin, true), /connect-src/);
  }
  for (const origin of [undefined, '', '/api', 'http://api.example.test', 'https://api.example.test/path',
    'https://test@api.example.test', 'https://api.example.test/?query', 'https://api.example.test/#account']) {
    assert.throws(() => validateApi(live, origin, false), /VITE_BACKEND_URL/);
  }
});

test('staging bundles use one matching origin and keep the main site policy unchanged', () => {
  const { policy, csp } = stagingPolicy(api);
  validateApi(policy, api, true, true);
  assert.throws(() => validateApi(policy, api, true), /connect-src/);
  assert.throws(() => validateApi(policy, 'https://another.onrender.com', true, true), /connect-src/);
  assert.equal(csp.split(';').find(rule => rule.includes('connect-src')).trim(), "connect-src 'self' " + api);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(policy.git, undefined);
  assert.deepEqual(live, hostingPolicy());
  assert.throws(() => validateApi(live, api, true), /connect-src/);
  for (const invalid of [undefined, api + '/', api + '.example.test', 'http://demo.onrender.com']) {
    assert.throws(() => stagingPolicy(invalid), /staging Render/);
  }
});

test('hosted builds require explicit approval of one exact public origin', () => {
  const closed = structuredClone(live);
  cspOf(closed).value = "connect-src 'self'";
  assert.throws(() => validateApi(closed, origin, true), /pin:api/);
  const policy = productionPolicy(origin, closed);
  assert.equal(cspOf(closed).value, "connect-src 'self'");
  validateApi(policy, origin + '/', true);
  assert.throws(() => validateApi(policy, undefined, true), /VITE_BACKEND_URL/);
  assert.throws(() => validateApi(policy, 'https://other.example', true), /connect-src/);
  assert.deepEqual(productionPolicy(origin, policy), policy);
  const next = productionPolicy('https://api.production.example', policy);
  assert.throws(() => validateApi(next, origin, true), /connect-src/);
  validateApi(next, 'https://api.production.example', true);
});

test('pinning and public builds reject unsafe or non-production targets even with matching headers', () => {
  const policy = structuredClone(live);
  for (const invalid of [undefined, '', origin + '/', origin + '/api', origin + '/?query', origin + '#fragment',
    'http://localhost:5000', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://*.example',
    'https://user@api.example', 'https://api.example; script-src *', 'https://api.example https://other.example',
    'https://hireonyx-backend-production.up.railway.app', 'https://hireonyx-staging-api.onrender.com',
    'https://demo.example', 'https://preview.example', api]) {
    assert.throws(() => productionPolicy(invalid), /VITE_BACKEND_URL|connect-src/);
    cspOf(policy).value = "connect-src 'self' " + invalid;
    assert.throws(() => validateApi(policy, invalid, true), /VITE_BACKEND_URL|connect-src/);
  }
});

test('hosted builds reject ambiguous, missing or wider API rules', () => {
  const policy = productionPolicy(origin);
  const csp = cspOf(policy);
  const rule = "connect-src 'self' " + origin;
  for (const invalid of ['default-src *', rule + '; ' + rule, rule + ' https://extra.example.test', "connect-src 'self' https://*"]) {
    csp.value = invalid;
    assert.throws(() => validateApi(policy, origin, true), /connect-src/);
  }
  csp.value = rule;
  policy.headers.push(structuredClone(policy.headers[0]));
  assert.throws(() => validateApi(policy, origin, true), /connect-src/);
});

test('operator command only writes the requested pin and leaves the checkout untouched', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hireonyx-policy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(new URL('../scripts', import.meta.url), join(dir, 'scripts'), { recursive: true });
  const file = join(dir, 'vercel.json');
  cpSync(new URL('../vercel.json', import.meta.url), file);
  const pin = (...args) => spawnSync(process.execPath, ['scripts/pin-api.mjs', ...args], { cwd: dir }).status;
  const before = readFileSync(file, 'utf8');
  for (const args of [[], [origin, api], [api]]) {
    assert.equal(pin(...args), 1);
    assert.equal(readFileSync(file, 'utf8'), before);
  }
  assert.equal(pin(origin), 0);
  const pinned = JSON.parse(readFileSync(file, 'utf8'));
  validateApi(pinned, origin, true);
  cspOf(pinned).value = cspOf(live).value;
  assert.deepEqual(pinned, live);
  assert.deepEqual(hostingPolicy(), live);
});
