const { isIP } = require('node:net');
const nodemailer = require('nodemailer');

function hostname(value) {
  if (typeof value !== 'string' || value.length > 253 || !value.includes('.') || isIP(value)) return false;
  return value.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function isStagingSenderDomain(value) {
  return hostname(value) && value === value.toLowerCase() &&
    !/(?:^|\.)(?:resend\.dev|test|localhost|invalid|example|\d+)$/.test(value);
}

// One plain address, never an address list, header or display name.
function isMailbox(value) {
  if (typeof value !== 'string' || value.length > 254) return false;
  const [local, domain, extra] = value.split('@');
  return extra === undefined && hostname(domain) && local.length <= 64 &&
    /^[\w!#$%&'*+/=?^`{|}~-]+(?:\.[\w!#$%&'*+/=?^`{|}~-]+)*$/.test(local);
}

function smtpOptions(env) {
  const { SMTP_HOST: host, SMTP_PORT: port, SMTP_USER: user, SMTP_PASS: pass, SMTP_FROM: from } = env;
  if (!hostname(host) || !isMailbox(from) || !user?.trim() || !pass || !['465', '587'].includes(port)) return null;
  return {
    host, port: Number(port), secure: port === '465', requireTLS: port === '587',
    auth: { user, pass },
    tls: { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000, dnsTimeout: 5000,
    disableFileAccess: true, disableUrlAccess: true,
  };
}

// Isolated demos can give the owner two additional, operator-created profiles.
// The .test identifiers are sign-in names only. No configurable alias domains
// or message destinations are accepted.
function testIdentities(json) {
  let users;
  try { users = JSON.parse(json); } catch { return null; }
  const roles = ['recruiter', 'candidate'];
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  if (!users || typeof users !== 'object' || Object.keys(users).length !== 2 ||
      users.candidate === users.recruiter ||
      !roles.every(role => Object.hasOwn(users, role) && typeof users[role] === 'string' && uuid.test(users[role]))) {
    return null;
  }
  return roles.map(role => ({
    role, id: users[role], email: role + '-' + users[role].slice(0, 8) + '@hireonyx.test',
  }));
}

// Keep existing SMTP installations usable. A partial Resend configuration
// must not silently redirect sensitive messages to a second provider.
function transport(env) {
  const name = env.EMAIL_PROVIDER || (env.RESEND_API_KEY || env.RESEND_FROM ? 'resend' : 'smtp');
  const stagingTo = env.STAGING_EMAIL_TO;
  // A configured but empty recipient must never enable unrestricted delivery.
  if (stagingTo !== undefined && (name !== 'resend' || !isMailbox(stagingTo) || /@hireonyx\.test$/i.test(stagingTo))) return null;
  // The operator must verify the domain in Resend before opting in. Pin the
  // sender separately from the owner inbox and fail closed on partial setup.
  const domain = env.STAGING_SENDER_DOMAIN;
  if (domain !== undefined && (env.STAGING_TEST_USERS === undefined || !isStagingSenderDomain(domain))) return null;
  let testUsers;
  if (env.STAGING_TEST_USERS !== undefined) {
    const sender = domain === undefined ? 'onboarding@resend.dev' : 'no-reply@' + domain;
    if (!stagingTo || name !== 'resend' || env.RESEND_FROM !== sender ||
        stagingTo !== stagingTo.toLowerCase()) return null;
    testUsers = testIdentities(env.STAGING_TEST_USERS);
    if (!testUsers) return null;
  } else if (stagingTo !== undefined && !/@resend\.dev$/i.test(env.RESEND_FROM)) {
    // A custom sender and owner inbox together require the complete set of
    // invited accounts. A leftover owner inbox must never restrict public mail.
    return null;
  }
  if (name === 'resend') {
    if (!isMailbox(env.RESEND_FROM) || !/^re_[A-Za-z0-9_-]+$/.test(env.RESEND_API_KEY || '')) return null;
    if (/@resend\.dev$/i.test(env.RESEND_FROM) && stagingTo === undefined) return null;
    return { name, from: env.RESEND_FROM, key: env.RESEND_API_KEY, stagingTo, testUsers };
  }
  if (name !== 'smtp') return null;
  const options = smtpOptions(env);
  return options && { name, options, from: env.SMTP_FROM };
}

function mailConfigured(app) {
  return process.env.NODE_ENV === 'test' ? !!app.locals.verificationMailer : !!transport(process.env);
}

// Resend publishes Retry-After in seconds. Keep only a bounded numeric hint,
// never provider diagnostics, in errors passed to the notification worker.
class DeliveryDeferred extends Error {
  constructor(seconds) {
    super('Email delivery unavailable.');
    this.retryAfterSeconds = Math.min(seconds, 86400);
  }
}

// Keep the destination fixed and reject redirects so credentials and message
// content can never be forwarded to a different host. An accepted request is
// not proof of inbox delivery.
async function sendResend(config, message, fetchImpl = fetch) {
  // Never redirect another account's recovery code or notice to the test inbox.
  if (config.stagingTo !== undefined || /@resend\.dev$/i.test(config.from)) {
    if (!isMailbox(config.stagingTo) || message.to !== config.stagingTo) {
      throw new Error('Email delivery unavailable.');
    }
  }
  const response = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json',
      'Idempotency-Key': message.idempotencyKey, 'User-Agent': 'HireOnyx/1.0',
    },
    body: JSON.stringify({
      from: config.from, to: [message.to], subject: message.subject, text: message.text,
    }),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    if (response.status === 429 || response.status === 503) {
      const seconds = response.headers.get('retry-after');
      if (/^\d+$/.test(seconds) && Number(seconds) > 0) throw new DeliveryDeferred(Number(seconds));
    }
    throw new Error('Email delivery unavailable.');
  }
  let size = 0;
  const parts = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 8192) throw new Error('Invalid mail response.');
    parts.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (typeof data?.id !== 'string' || !data.id.trim() || data.error) throw new Error('Invalid mail response.');
}

const mailBreakers = new WeakMap();
async function sendEmail(app, { to, accountId, subject, text, idempotencyKey }) {
  try {
    if (!isMailbox(to) || typeof subject !== 'string' || !subject.trim() || /[\r\n]/.test(subject) ||
        typeof text !== 'string' || !text.trim() || typeof idempotencyKey !== 'string' ||
        !/^[a-zA-Z0-9._:/-]{1,256}$/.test(idempotencyKey)) throw new Error();
    const testing = process.env.NODE_ENV === 'test';
    const config = testing && process.env.STAGING_TEST_USERS === undefined
      ? { from: 'no-reply@example.test' } : transport(process.env);
    if (!config) throw new Error();
    if (config.testUsers) {
      const identity = config.testUsers.find(user => user.id === accountId);
      if (identity) {
        // Both values come from the same account lookup, never the HTTP body.
        if (to !== identity.email) throw new Error();
        to = config.stagingTo;
        subject = '[Staging ' + identity.role + '] ' + subject;
      } else if (to !== config.stagingTo) throw new Error();
    }
    if (/@hireonyx\.test$/i.test(to)) throw new Error();
    if (!testing && config.name === 'resend') {
      if (config.stagingTo !== undefined && to !== config.stagingTo) throw new Error();
      if (!mailBreakers.has(app)) mailBreakers.set(app, require('./breaker').breaker({ cooldown: 30000 }));
      await mailBreakers.get(app)(() => require('./telemetry').traced('mail.send', () =>
        sendResend(config, { to, subject, text, idempotencyKey })));
      return;
    }
    const client = testing ? app.locals.verificationMailer : nodemailer.createTransport(config.options);
    const receipt = await client.sendMail({
      from: config.from, to, subject, text,
      headers: { 'Resend-Idempotency-Key': idempotencyKey },
    });
    if (receipt?.rejected?.length || receipt?.accepted?.length !== 1 || receipt.accepted[0] !== to) throw new Error();
  } catch (error) {
    // Provider errors can include a recipient, API credentials or the message.
    if (error instanceof DeliveryDeferred) throw error;
    throw new Error('Email delivery unavailable.');
  }
}

module.exports = { hostname, isMailbox, smtpOptions, mailConfigured, sendEmail, transport, sendResend, DeliveryDeferred };
