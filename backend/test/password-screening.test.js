const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtempSync, rmSync, truncateSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const bcrypt = require('bcryptjs');
const { integration, app, request, signup, signupProof, pool } = require('./helpers');
const { passwordError } = require('../src/controllers/auth.controller');
const { loadPasswordScreening, normalizeForScreening } = require('../src/services/passwordScreening');
const { requestReset } = require('../src/services/passwordRecovery');

const common = '1234567890'.repeat(2);
const email = 'person@example.test';
const post = (path, body, token) => request('/api/auth/' + path, { method: 'POST', body, token });

test('whole-password screening includes normalized variants and trimmed length', () => {
  assert.match(passwordError(common, email), /common/);
  const fullWidth = '１２３４５６７８９０'.repeat(2);
  assert.match(passwordError('  ' + fullWidth + '  ', email), /common/);
  assert.match(passwordError('  short phrase  ', email), /at least 15/);
  assert.equal(passwordError('Fictional story about ' + common, email), null);
});

test('a trusted local supplement extends the bundled list and malformed files fail closed', t => {
  const folder = mkdtempSync(join(tmpdir(), 'screening-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'supplement');
  const phrase = 'fictional test phrase';
  const hash = createHash('sha256').update(phrase).digest('hex');
  const rejectsFile = path => assert.throws(() => loadPasswordScreening(path), /PASSWORD_BLOCKLIST_FILE/);
  for (const path of [file, folder, 'relative', '']) rejectsFile(path);
  for (const contents of ['', 'invalid', hash + '\n\n', hash + '\ninvalid']) {
    writeFileSync(file, contents);
    rejectsFile(file);
  }
  truncateSync(file, 4 * 1024 * 1024 + 1);
  rejectsFile(file);
  writeFileSync(file, hash.toUpperCase() + '\r\n');
  const blocked = loadPasswordScreening(file);
  assert.equal(blocked(normalizeForScreening('  FICTIONAL test phrase  ')), true);
  assert.equal(blocked(common), true);
  assert.equal(blocked(phrase + ' ending'), false);
  assert.equal(loadPasswordScreening()(phrase), false);
});

test('unsorted and duplicate screening identifiers still match, including Unicode entries', t => {
  const folder = mkdtempSync(join(tmpdir(), 'screening-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'supplement');
  const phrases = Array.from({ length: 80 }, (_, i) => 'fictional test phrase पुणे ' + i);
  const keys = phrases.map(value => createHash('sha256').update(value).digest('hex'));
  writeFileSync(file, [...keys, keys[0]].join('\n'));
  const blocked = loadPasswordScreening(file);
  for (const phrase of phrases) {
    assert.equal(blocked(phrase), true);
    assert.equal(blocked(phrase + '!'), false);
  }
});

integration('sign-up, change and recovery reject common passwords without consuming a reset code', async t => {
  const rejected = response => {
    assert.equal(response.status, 400);
    assert.match(response.body.error, /common/);
  };
  const account = { role: 'seeker', email, fullName: 'Fictional User' };
  const proof = await signupProof(account);
  rejected(await post('signup', { ...account, ...proof, password: common }));
  const signed = await post('signup', { ...account, ...proof, password: 'A unique fictional sign-up phrase' });
  assert.equal(signed.status, 200);
  const stored = async id => (await pool.query('SELECT password_hash FROM users WHERE id=$1', [id])).rows[0].password_hash;
  assert.ok((await stored(signed.body.profile.id)).startsWith('$argon2id$v=19$m=19456,t=2,p=1$'));
  const user = await signup();
  rejected(await post('password', { currentPassword: user.password, newPassword: common }, user.token));
  const locals = app().locals;
  let code;
  locals.verificationMailer = {
    async sendMail(message) {
      code = message.text.match(/\b\d{8}\b/)?.[0];
      return { accepted: [message.to] };
    },
  };
  t.after(() => { delete locals.verificationMailer; });
  await requestReset(app(), user.profile.email);
  assert.ok(code);
  const reset = newPassword => post('reset-password', { email: user.profile.email, code, newPassword });
  rejected(await reset(common));
  assert.equal((await reset('A fictional replacement phrase')).status, 200);
  assert.ok((await stored(user.profile.id)).startsWith('$argon2id$v=19$m=19456,t=2,p=1$'));
});

integration('screening preserves legacy sign-in and the exact bytes of accepted new passwords', async () => {
  const user = await signup();
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2',
    [await bcrypt.hash(common, 12), user.profile.id]);
  const login = password => post('login', { email: user.profile.email, password });
  const session = await login(common);
  assert.equal(session.status, 200);
  const replacement = '  Fictional Phrase With Spaces  ';
  const changed = await post('password', { currentPassword: common, newPassword: replacement }, session.body.token);
  assert.equal(changed.status, 200);
  const { rows: [account] } = await pool.query('SELECT password_hash FROM users WHERE id=$1', [user.profile.id]);
  assert.ok(account.password_hash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$'));
  assert.ok((await require('../src/services/passwordHashes').checkPassword(replacement, account.password_hash)).valid);
  assert.equal((await login(replacement.trim())).status, 401);
  assert.equal((await login(replacement)).status, 200);
});
