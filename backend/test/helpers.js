const { before, after, test } = require('node:test');
const { once } = require('node:events');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');

// Never fall back to the application's database, .env or provider credentials.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.RESUME_ENCRYPTION_KEY = randomBytes(32).toString('hex');
process.env.FRONTEND_URL = 'http://localhost:5173';
delete process.env.OPENROUTER_API_KEY;
delete process.env.PASSWORD_BLOCKLIST_FILE;
delete process.env.APPLICATION_RETENTION_DAYS;
delete process.env.APPLICATION_RETENTION_MODE;
delete process.env.OPERATIONS_ALERT_TO;
delete process.env.ADMIN_TOTP_SECRETS;
delete process.env.EMAIL_PROVIDER;
delete process.env.RESEND_API_KEY;
delete process.env.RESEND_FROM;
delete process.env.STAGING_EMAIL_TO;
delete process.env.STAGING_FRONTEND_URL;
delete process.env.STAGING_SENDER_DOMAIN;
delete process.env.STAGING_TEST_USERS;
delete process.env.STAGING_ADMIN_KEY;
delete process.env.STAGING_ADMIN_ID;
for (const key of Object.keys(process.env)) if (key.startsWith('SMTP_')) delete process.env[key];
const adminSessions = new Map();
const OTPAuth = require('otpauth');
delete process.env.TRUST_PROXY_HOPS;
const url = process.env.TEST_DATABASE_URL;
if (url && !/^\/[\w-]+_test$/.test(new URL(url).pathname)) {
  throw new Error('Use a dedicated database name ending in _test.');
}
process.env.DATABASE_URL = url || '';
const schema = 'test_' + randomUUID().replaceAll('-', '');
process.env.PGOPTIONS = '-c search_path=' + schema;
const pool = require('../src/db/pool');
const schemaSql = readFileSync(join(__dirname, '../src/db/schema.sql'), 'utf8');
let server;
const integration = (name, fn) => test(name, { skip: url ? false : 'Set TEST_DATABASE_URL' }, fn);

if (url) {
  before(async () => {
    await pool.query('CREATE SCHEMA ' + schema);
    await pool.query(schemaSql);
    await pool.query(schemaSql); // upgrades must be repeatable
    server = require('../server').createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
  });
  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    } finally {
      await pool.end();
    }
  });
}

async function request(path, { token, method = 'GET', body, headers = {} } = {}) {
  const multipart = body instanceof FormData;
  const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
    method,
    headers: {
      ...(path.startsWith('/api/review/') && adminSessions.has(token) && { 'X-Admin-Session': adminSessions.get(token) }),
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(!multipart && body !== undefined && { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: multipart || typeof body === 'string' ? body : JSON.stringify(body),
  });
  const data = response.headers.get('content-type') === 'application/pdf'
    ? Buffer.from(await response.arrayBuffer())
    : await response.json();
  return { status: response.status, headers: response.headers, body: data };
}

// Most fixtures represent an active candidate. Unverified and onboarding
// tests explicitly start with a new mailbox or call the signup API directly.
async function signup(role = 'seeker', { verified = role === 'seeker' } = {}) {
  const account = {
    fullName: 'Demo User', email: randomUUID() + '@example.test', role,
    password: randomBytes(20).toString('hex'),
  };
  const { status, body } = await request('/api/auth/signup', { method: 'POST', body: account });
  assert.equal(status, 200, body.error);
  if (verified) {
    await verifyMailbox(body);
    body.profile.email_verified = true;
  }
  return { ...body, password: account.password };
}

async function verifyMailbox(user) {
  await pool.query('UPDATE users SET verified_email=email WHERE id=$1', [user.profile.id]);
}

async function provision(user) {
  await pool.query('INSERT INTO reviewers (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.profile.id]);
  const secret = new OTPAuth.Secret({ size: 20 });
  const secrets = JSON.parse(process.env.ADMIN_TOTP_SECRETS || '{}');
  secrets[user.profile.id] = secret.base32;
  process.env.ADMIN_TOTP_SECRETS = JSON.stringify(secrets);
  return new OTPAuth.TOTP({ secret });
}

async function elevate(user) {
  const totp = await provision(user);
  const { status, body } = await request('/api/admin/unlock', {
    token: user.token, method: 'POST', body: { code: totp.generate() },
  });
  assert.equal(status, 200, body.error);
  adminSessions.set(user.token, body.adminToken);
  return body.adminToken;
}

module.exports = {
  app: () => server.listeners('request')[0],
  apiUrl: () => 'http://127.0.0.1:' + server.address().port,
  integration, request, signup, pool, schemaSql, elevate, verifyMailbox, provision,
};
