const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { Readable } = require('node:stream');
const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { drill } = require('../src/db/drill-restore');

const source = 'hireonyx-drill-source';
const backup = 'hireonyx-drill-backup';
const address = branch => 'https://br-' + branch + '.storage.c-1.ap-southeast-1.aws.neon.tech';
function fixture(t) {
  const id = randomUUID(), key = randomBytes(32).toString('base64');
  const common = { NODE_ENV: 'recovery', DRILL_ID: id };
  const copy = {
    ...common, DRILL_KEY_BASE64: key,
    DRILL_SOURCE_ENDPOINT: address('source'), DRILL_SOURCE_REGION: 'ap-southeast-1',
    DRILL_SOURCE_ACCESS_KEY_ID: 'source', DRILL_SOURCE_SECRET_ACCESS_KEY: 'fake-source-secret',
    DRILL_BACKUP_ENDPOINT: address('backup'), DRILL_BACKUP_REGION: 'ap-southeast-1',
    DRILL_BACKUP_ACCESS_KEY_ID: 'backup', DRILL_BACKUP_SECRET_ACCESS_KEY: 'fake-backup-secret',
  };
  const verify = {
    ...common, DRILL_RECOVERED_KEY_BASE64: key,
    DRILL_RECOVERED_ENDPOINT: address('backup'), DRILL_RECOVERED_REGION: 'ap-southeast-1',
    DRILL_RECOVERED_ACCESS_KEY_ID: 'reader', DRILL_RECOVERED_SECRET_ACCESS_KEY: 'fake-reader-secret',
  };
  const objects = new Map(), calls = [];
  const transport = t.mock.method(S3Client.prototype, 'send', async function (command) {
    const { Key, Bucket, IfNoneMatch, Body } = command.input;
    const { accessKeyId } = await this.config.credentials();
    calls.push([command.constructor.name, Bucket, accessKeyId]);
    assert.equal(Key, 'resumes/v1/' + id);
    if (command instanceof PutObjectCommand) {
      assert.equal(IfNoneMatch, '*');
      if (objects.has(Bucket)) throw Error('Already exists');
      assert.ok(!Body.includes('%PDF-') && !Body.includes(id));
      objects.set(Bucket, Buffer.from(Body));
      return {};
    }
    assert.ok(command instanceof GetObjectCommand);
    if (!objects.has(Bucket)) throw Error('Unavailable');
    return { Body: Readable.from([Buffer.from(objects.get(Bucket))]) };
  });
  return { copy, verify, objects, calls, transport };
}

test('copy uses conditional writes with separate credentials, then recovery only reads the backup', async t => {
  const { copy, verify, objects, calls } = fixture(t);
  assert.deepEqual(await drill('copy', copy), { phase: 'copy', verified: 1 });
  assert.deepEqual(objects.get(source), objects.get(backup));
  objects.delete(source);
  assert.deepEqual(await drill('verify', verify), { phase: 'verify', verified: 1 });
  assert.deepEqual(calls, [
    ['PutObjectCommand', source, 'source'], ['GetObjectCommand', source, 'source'],
    ['PutObjectCommand', backup, 'backup'], ['GetObjectCommand', backup, 'backup'],
    ['GetObjectCommand', backup, 'reader'],
  ]);
});

test('drill rejects service settings, reused branches, mixed credentials and invalid targets before any transfer', async t => {
  const { copy, verify, transport } = fixture(t);
  for (const change of [
    { NODE_ENV: 'production' }, { DRILL_ID: '../sample' }, { DATABASE_URL: 'postgres://localhost/test' },
    { RESUME_BUCKET: 'real' }, { JWT_SECRET: 'unused' }, { DRILL_KEY_BASE64: undefined },
    { DRILL_BACKUP_ENDPOINT: copy.DRILL_SOURCE_ENDPOINT + '/' },
    { DRILL_BACKUP_ACCESS_KEY_ID: copy.DRILL_SOURCE_ACCESS_KEY_ID },
    { DRILL_BACKUP_SECRET_ACCESS_KEY: copy.DRILL_SOURCE_SECRET_ACCESS_KEY },
    { DRILL_SOURCE_ENDPOINT: 'https://example.test' }, { DRILL_RECOVERED_KEY_BASE64: verify.DRILL_RECOVERED_KEY_BASE64 },
  ]) await assert.rejects(drill('copy', { ...copy, ...change }));
  await assert.rejects(drill('verify', { ...verify, ...copy }));
  await assert.rejects(drill('verify', { ...verify, DRILL_RECOVERED_ENDPOINT: 'https://example.test' }));
  await assert.rejects(drill('delete', copy));
  assert.equal(transport.mock.callCount(), 0);
});

test('drill stops on conflicting uploads, replaced readbacks, wrong keys, missing or altered copies', async t => {
  const { copy, verify, objects, calls, transport } = fixture(t);
  await drill('copy', copy);
  await assert.rejects(drill('copy', copy));
  await assert.rejects(drill('verify', { ...verify, DRILL_RECOVERED_KEY_BASE64: randomBytes(32).toString('base64') }));
  objects.get(backup)[31] ^= 1;
  await assert.rejects(drill('verify', verify));
  objects.clear();
  await assert.rejects(drill('verify', verify));
  // Replace only the source readback, leaving the preceding conditional put intact.
  const replacement = Buffer.concat([Buffer.of(1), randomBytes(50)]);
  transport.mock.mockImplementationOnce(async () => ({ Body: Readable.from([replacement]) }), transport.mock.callCount() + 1);
  await assert.rejects(drill('copy', copy), /Storage drill incomplete/);
  assert.equal(calls.filter(([method, name]) => method === 'PutObjectCommand' && name === backup).length, 1);
});

test('operator command keeps invalid settings and synthetic IDs out of diagnostics', () => {
  const result = spawnSync(process.execPath, [require.resolve('../src/db/drill-restore'), 'verify'], {
    encoding: 'utf8', env: { NODE_ENV: 'recovery', DRILL_ID: randomUUID(), DRILL_RECOVERED_KEY_BASE64: 'secret' },
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), 'Storage drill incomplete. Check isolated settings, access and recovery materials.');
});
