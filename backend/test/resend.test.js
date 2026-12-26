const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { transport, mailConfigured, sendEmail, sendResend, DeliveryDeferred } = require('../src/services/mailer');

const options = {
  EMAIL_PROVIDER: 'resend',
  RESEND_API_KEY: 're_' + randomUUID().replaceAll('-', ''),
  RESEND_FROM: 'notifications@demo.example.test',
};
const message = {
  to: 'candidate@example.test',
  subject: 'Application update',
  text: 'Sign in to view your application.',
  idempotencyKey: 'application/' + randomUUID(),
};

function production(t, fake) {
  // No real network, deployment configuration or credentials in this test.
  const original = process.env;
  process.env = { NODE_ENV: 'production', ...options };
  t.after(() => { process.env = original; });
  return t.mock.method(global, 'fetch', fake);
}

test('Resend accepts a single server-configured sender with an API key, with no automatic fallback for bad configuration', () => {
  assert.equal(transport(options).name, 'resend');
  assert.equal(transport({ ...options, EMAIL_PROVIDER: '' }).name, 'resend');
  const smtp = {
    SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587', SMTP_FROM: 'demo@example.test',
    SMTP_USER: 'demo', SMTP_PASS: 'test',
  };
  assert.equal(transport(smtp).name, 'smtp');
  assert.equal(transport({ ...smtp, ...options, EMAIL_PROVIDER: 'smtp' }).name, 'smtp');
  for (const invalid of [
    { RESEND_FROM: '' }, { RESEND_FROM: 'a@example.test,b@example.test' }, { RESEND_API_KEY: '' },
    { RESEND_API_KEY: 're_hello\nworld' }, { EMAIL_PROVIDER: 'typo' },
  ]) assert.equal(transport({ ...options, ...smtp, ...invalid }), null);
});

test('the HTTPS provider posts text to the fixed Resend endpoint with a stable event key', async t => {
  const client = production(t, async () => Response.json({ id: randomUUID() }));
  assert(mailConfigured({}));
  await sendEmail({}, message);
  await sendEmail({}, message);
  assert.equal(client.mock.callCount(), 2);
  for (const call of client.mock.calls) {
    const [url, args] = call.arguments;
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(args.method, 'POST');
    assert.equal(args.redirect, 'error');
    assert(args.signal instanceof AbortSignal);
    assert.equal(args.headers.Authorization, 'Bearer ' + options.RESEND_API_KEY);
    assert.equal(args.headers['Idempotency-Key'], message.idempotencyKey);
    assert.equal(args.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(args.body), {
      from: options.RESEND_FROM, to: [message.to], text: message.text, subject: message.subject,
    });
  }
});

test('invalid or failed provider responses are not accepted and never expose messages or API keys', async t => {
  const results = [
    new Response('not JSON'), Response.json({}), Response.json({ id: ' ', error: 'invalid' }),
    new Response('x'.repeat(8193)), Response.json({ error: 'quota exceeded' }, { status: 429 }),
    new Response(null, { status: 503 }),
  ];
  const client = production(t, async () => {
    if (results.length) return results.shift();
    throw new Error(message.to + options.RESEND_API_KEY);
  });
  const failed = { message: 'Email delivery unavailable.' };
  for (let i = 0; i < 7; i++) await assert.rejects(sendEmail({}, message), failed);
  for (const invalid of [{ to: 'foo,bar' }, { subject: 'A\r\nB' }, { idempotencyKey: 'bad key' }]) {
    await assert.rejects(sendEmail({}, { ...message, ...invalid }), failed);
  }
  assert.equal(client.mock.callCount(), 7);
});

test('test mode never sends real mail even if a provider is configured', async t => {
  const client = production(t, async () => Response.json({ id: randomUUID() }));
  process.env.NODE_ENV = 'test';
  const app = { locals: {} };
  assert.equal(mailConfigured(app), false);
  await assert.rejects(sendEmail(app, message));
  assert.equal(client.mock.callCount(), 0);
});

test('Resend preserves only a bounded retry delay for temporary provider failures', async t => {
  let response;
  production(t, async () => response);
  for (const [status, delay, expected] of [
    [429, '360', 360], [503, '90', 90], [429, '9999999999999', 86400],
    [429, 'invalid', undefined], [429, '-5', undefined], [429, '0', undefined], [400, '90', undefined],
  ]) {
    response = new Response('private provider details', { status, headers: { 'retry-after': delay } });
    await assert.rejects(sendEmail({}, message), error => {
      assert.equal(error.message, 'Email delivery unavailable.');
      assert.equal(error instanceof DeliveryDeferred, expected !== undefined);
      assert.equal(error.retryAfterSeconds, expected);
      assert.doesNotMatch(JSON.stringify(error), /private|invalid|@/);
      return true;
    });
  }
});

test('staging requires a single recipient with Resend and fails closed for SMTP or missing test inboxes', () => {
  for (const sender of ['onboarding@resend.dev', 'Onboarding@Resend.Dev', 'other@resend.dev']) {
    assert.equal(transport({ ...options, RESEND_FROM: sender }), null);
    assert.equal(transport({ ...options, RESEND_FROM: sender, STAGING_EMAIL_TO: message.to }).name, 'resend');
  }
  for (const address of ['', ' ', 'missing-domain', 'Name <a@example.test>', 'a@example.test,b@example.test',
    'a@example.test\r\nBcc:other@example.test']) {
    assert.equal(transport({ ...options, STAGING_EMAIL_TO: address }), null);
  }
  const smtp = {
    SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587', SMTP_FROM: 'demo@example.test',
    SMTP_USER: 'demo', SMTP_PASS: 'test', STAGING_EMAIL_TO: message.to,
  };
  assert.equal(transport(smtp), null);
  assert.equal(transport({ ...options, ...smtp, EMAIL_PROVIDER: 'smtp' }), null);
});

test('staging blocks other recipients before any request and never redirects their mail', async t => {
  const client = production(t, async () => Response.json({ id: randomUUID() }));
  const sender = 'onboarding@resend.dev';
  process.env.RESEND_FROM = sender;
  const failed = { message: 'Email delivery unavailable.' };
  assert.equal(mailConfigured({}), false);
  await assert.rejects(sendEmail({}, message), failed);
  await assert.rejects(sendResend({ from: sender, key: options.RESEND_API_KEY }, message, client), failed);
  process.env.STAGING_EMAIL_TO = message.to;
  assert(mailConfigured({}));
  for (const from of [sender, options.RESEND_FROM]) {
    process.env.RESEND_FROM = from;
    for (const to of ['other@example.test', 'candidate+alias@example.test', 'Candidate@example.test']) {
      await assert.rejects(sendEmail({}, { ...message, to }), failed);
    }
  }
  assert.equal(client.mock.callCount(), 0);
  process.env.RESEND_FROM = sender;
  await sendEmail({}, message);
  assert.equal(client.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(client.mock.calls[0].arguments[1].body), {
    from: sender, to: [message.to], text: message.text, subject: message.subject,
  });
});

test('consecutive delivery errors open the breaker only for that application', async t => {
  const client = production(t, async () => new Response(null, { status:503 }));
  const app = {};
  for (let i = 0; i < 5; i++) await assert.rejects(sendEmail(app, message), /delivery unavailable/);
  assert.equal(client.mock.callCount(), 3);
  await assert.rejects(sendEmail({}, message), /delivery unavailable/);
  assert.equal(client.mock.callCount(), 4);
});
