// New credentials default to the Node runtime's asynchronous Argon2id primitive.
// Keep the accepted PHC profile explicit. Database strings may never dictate
// memory use, worker count or iteration count. See PASSWORD_SCREENING.md.
const { argon2, randomBytes, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const bcrypt = require('bcryptjs');

if (typeof argon2 !== 'function') throw new Error('Password hashing requires Node.js 24.7 or newer.');
const format = process.env.PASSWORD_WRITE_FORMAT ?? 'argon2id';
if (format !== 'argon2id' && format !== 'bcrypt-bridge') throw new Error('Invalid PASSWORD_WRITE_FORMAT.');
const bridge = format === 'bcrypt-bridge';
const derive = promisify(argon2);
const options = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };
const prefix = '$argon2id$v=19$m=19456,t=2,p=1$';
const encodedParts = /^([A-Za-z0-9+/]{21}[AQgw])\$([A-Za-z0-9+/]{42}[AEIMQUYcgkosw048])$/;
const legacyPattern = /^\$2[aby]\$(0[4-9]|1[0-4])\$[./A-Za-z0-9]{53}$/;
const dummyLegacy = bcrypt.genSaltSync(12) + '.'.repeat(31);
const encode = bytes => bytes.toString('base64').replace(/=+$/, '');

// Keep two slots even if the host increases its libuv worker pool. Never
// perform this work while holding a connection, transaction or user lock.
const waiting = [];
let active = 0;
async function tag(password, nonce) {
  if (active >= 2) await new Promise(resolve => { waiting.push(resolve); });
  else active++;
  const message = Buffer.from(password, 'utf8');
  try {
    return await derive('argon2id', { ...options, message, nonce });
  } finally {
    message.fill(0);
    if (waiting.length) waiting.shift()();
    else active--;
  }
}

// Retain the existing byte limit during the migration. In particular, never
// let bcrypt silently truncate an input and enroll a different password.
function validPassword(value) {
  return typeof value === 'string' && value.isWellFormed() && !value.includes('\0') &&
    value.trim().length > 0 && Buffer.byteLength(value) <= 72;
}

async function hashPassword(password, previous) {
  if (!validPassword(password)) throw new TypeError('Invalid password input.');
  // Temporary dual-read deployment only. An existing Argon2id account is
  // never downgraded even if a bridge and a cutover instance overlap.
  if (bridge && (previous === undefined || previous === '!invite-no-login' || legacyPattern.test(previous))) {
    const cost = previous?.startsWith('$2') ? Math.max(12, bcrypt.getRounds(previous)) : 12;
    return bcrypt.hash(password, cost);
  }
  const salt = randomBytes(16);
  const digest = await tag(password, salt);
  try {
    return prefix + encode(salt) + '$' + encode(digest);
  } finally {
    digest.fill(0);
  }
}

// While both formats exist, spend both kinds of work on login, including
// missing, disabled, locked and invited accounts. Neither dummy result is
// ever accepted. Only an authenticated legacy login may return a replacement.
async function checkPassword(password, stored, { login = false } = {}) {
  if (!validPassword(password)) return { valid: false };
  const value = typeof stored === 'string' ? stored : '';
  const legacy = legacyPattern.test(value);
  const parts = value.startsWith(prefix) && encodedParts.exec(value.slice(prefix.length));
  const nonce = parts ? Buffer.from(parts[1], 'base64') : randomBytes(16);
  const legacyMatch = (login || legacy) && await bcrypt.compare(password, legacy ? value : dummyLegacy);
  if (!login && !parts) return { valid: legacy && legacyMatch };
  const digest = await tag(password, nonce);
  try {
    if (legacy && legacyMatch) {
      return bridge ? { valid: true } : { valid: true, upgrade: prefix + encode(nonce) + '$' + encode(digest) };
    }
    return { valid: !!parts && timingSafeEqual(digest, Buffer.from(parts[2], 'base64')) };
  } finally {
    digest.fill(0);
  }
}

module.exports = { validPassword, hashPassword, checkPassword };
