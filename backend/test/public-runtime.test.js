const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { publicRuntime } = require('../serve-public');

test('the launch check tests the strict worker without handing it provider credentials', t => {
  const env = { OPERATIONS_ALERT_TO: 'ops@example.test', DATABASE_URL: 'private', JWT_SECRET: 'private' };
  const run = t.mock.fn();
  publicRuntime(env, true, run);
  assert.equal(env.PDF_ISOLATION, 'strict');
  assert.equal(run.mock.callCount(), 1);
  const [node, args, options] = run.mock.calls[0].arguments;
  assert.equal(node, process.execPath);
  assert.deepEqual(args, [join(__dirname, '../scripts/check-pdf-isolation.js')]);
  assert.deepEqual(options.env, { PDF_ISOLATION: 'strict' });
  assert.throws(() => publicRuntime(env, true, () => { throw new Error('failed host check'); }), /failed host/);
});

test('cold startup uses strict limits without rerunning the scan or silently accepting a downgrade', t => {
  const run = t.mock.fn();
  const env = { OPERATIONS_ALERT_TO: 'ops@example.test' };
  publicRuntime(env, false, run);
  assert.equal(env.PDF_ISOLATION, 'strict');
  assert.equal(run.mock.callCount(), 0);
  for (const setting of ['', 'off', 'test']) {
    assert.throws(() => publicRuntime({ ...env, PDF_ISOLATION: setting }, false, run), /downgraded/);
  }
  assert.throws(() => publicRuntime({}, false, run), /mailbox/);
  publicRuntime({ REGISTRATION_REVIEWER_EMAIL: 'operator@example.test' }, false, run);
  assert.equal(run.mock.callCount(), 0);
});
