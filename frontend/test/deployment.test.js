import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPublicBundle, hostingPolicy, stagingPolicy, validateApi } from '../scripts/deployment-policy.mjs';

const live = hostingPolicy();
const api = 'https://fictional-review.onrender.com';

test('public builds detect stale staging labels and enrollment in HTML and lazy chunks', () => {
  const index = { type: 'asset', fileName: 'index.html', source: '<title>HireOnyx</title>' };
  const app = { type: 'chunk', fileName: 'main.js', code: '"Get a job in testing"' };
  assert.doesNotThrow(() => checkPublicBundle({ index, app }));
  assert.throws(() => checkPublicBundle({ index: { ...index, source: '<title>Hiring demo</title>' } }), /index\.html/);
  for (const code of ['HireOnyx staging', 'Use fictional details', '/api/admin/enrollment',
    'Set up password', 'https://hireonyx-staging-api.onrender.com', 'Invited testers only']) {
    const admin = { ...app, fileName: 'admin.js', code };
    assert.throws(() => checkPublicBundle({ app, index, admin }), /admin\.js/);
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
  validateApi(policy, api, true);
  assert.equal(csp.split(';').find(rule => rule.includes('connect-src')).trim(), "connect-src 'self' " + api);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(policy.git, undefined);
  assert.deepEqual(live, hostingPolicy());
  assert.throws(() => validateApi(live, api, true), /connect-src/);
  for (const invalid of [undefined, api + '/', api + '.example.test', 'http://demo.onrender.com']) {
    assert.throws(() => stagingPolicy(invalid), /staging Render/);
  }
});

test('hosted builds reject ambiguous, missing or wider API rules', () => {
  const policy = hostingPolicy();
  const csp = policy.headers.find(item => item.source === '/(.*)').headers.find(rule => rule.key === 'Content-Security-Policy');
  const origin = csp.value.match(/connect-src 'self' (https:\/\/[^;]+)/)[1];
  validateApi(policy, origin + '/', true);
  const rule = "connect-src 'self' " + origin;
  for (const invalid of ['default-src *', rule + '; ' + rule, rule + ' https://extra.example.test', "connect-src 'self' https://*"]) {
    csp.value = invalid;
    assert.throws(() => validateApi(policy, origin, true), /connect-src/);
  }
});
