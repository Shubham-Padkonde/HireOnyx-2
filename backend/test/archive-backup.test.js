const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID, createSecretKey } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { Readable } = require('node:stream');
const { Client } = require('pg');
const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { runArchive } = require('../src/db/archive-restore');
const { encryptResume } = require('../src/services/resumeStorage');
const { resume } = require('./pdf-fixtures');

function fixture(t) {
  const id = randomUUID();
  const key = randomBytes(32);
  const seal = (row, data = resume) => encryptResume(createSecretKey(key), row, data);
  const source = new Map(), archive = new Map();
  const rows = Array.from({ length: 2 }, () => {
    const row = { id: randomUUID(), job_id: randomUUID(), seeker_id: randomUUID(), resume_object_id: randomUUID() };
    const encrypted = seal(row);
    source.set(row.resume_object_id, encrypted);
    return { ...row, byte_count: encrypted.length };
  });
  const bytes = rows.reduce((sum, row) => sum + row.byte_count, 0);
  const common = {
    NODE_ENV: 'recovery', ARCHIVE_ID: id, ARCHIVE_COUNT: '2', ARCHIVE_BYTES: String(bytes),
    ARCHIVE_DATABASE_URL: 'postgres://fictional:unused@ep-database.c-1.ap-southeast-1.aws.neon.tech/isolated',
  };
  const endpoint = name => 'https://br-' + name + '.storage.c-1.ap-southeast-1.aws.neon.tech';
  const copy = {
    ...common, ARCHIVE_SOURCE_BUCKET: 'fictional-private',
    ARCHIVE_SOURCE_REGION: 'ap-southeast-1', ARCHIVE_SOURCE_ENDPOINT: endpoint('source'),
    ARCHIVE_SOURCE_ACCESS_KEY_ID: 'source', ARCHIVE_SOURCE_SECRET_ACCESS_KEY: 'unused-source',
    ARCHIVE_WRITER_REGION: 'ap-southeast-1', ARCHIVE_WRITER_ENDPOINT: endpoint('archive'),
    ARCHIVE_WRITER_ACCESS_KEY_ID: 'writer', ARCHIVE_WRITER_SECRET_ACCESS_KEY: 'unused-writer',
  };
  const verify = {
    ...common, ARCHIVE_READER_REGION: 'ap-southeast-1', ARCHIVE_READER_ENDPOINT: endpoint('archive'),
    ARCHIVE_READER_ACCESS_KEY_ID: 'reader', ARCHIVE_READER_SECRET_ACCESS_KEY: 'unused-reader',
    ARCHIVE_RECOVERED_KEY_BASE64: key.toString('base64'),
  };
  const state = { allowed: true, rows, inputs: [], snapshots: 0 };
  const connect = t.mock.method(Client.prototype, 'connect', async function () {
    assert.match(this.connectionParameters.options, /default_transaction_read_only=on/);
    assert.equal(this.ssl.rejectUnauthorized, true);
  });
  t.mock.method(Client.prototype, 'end', async () => {});
  t.mock.method(Client.prototype, 'query', async (sql, args) => {
    assert.match(sql, /^\s*SELECT /);
    if (sql.includes('transaction_read_only')) return { rows: [{ allowed: state.allowed }] };
    assert.match(sql, /FULL JOIN/);
    assert.match(sql, /ORDER BY a.id/);
    assert.equal(args[0], Number(common.ARCHIVE_COUNT) + 1);
    state.snapshots++;
    return { rows: structuredClone(state.change && state.snapshots > 1 ? state.change : state.rows) };
  });
  const transport = t.mock.method(S3Client.prototype, 'send', async function (command) {
    const { accessKeyId } = await this.config.credentials();
    const { Bucket, Key, Body, IfNoneMatch } = command.input;
    const object = Key.split('/').at(-1);
    const input = accessKeyId === 'source';
    state.inputs.push([accessKeyId, command.constructor.name]);
    const storage = input ? source : archive;
    assert.equal(Bucket, input ? copy.ARCHIVE_SOURCE_BUCKET : 'hireonyx-archive-' + id);
    if (command instanceof PutObjectCommand) {
      assert.equal(accessKeyId, 'writer');
      assert.equal(IfNoneMatch, '*');
      assert.ok(Body.equals(source.get(object)));
      if (storage.has(object)) throw Error('Existing object');
      storage.set(object, Buffer.from(Body));
      return {};
    }
    assert.ok(command instanceof GetObjectCommand);
    if (!storage.has(object)) throw Error('Missing object');
    const data = Buffer.from(storage.get(object));
    if (state.badReadback && !input) data[data.length - 1] ^= 1;
    return { Body: Readable.from([data]), ContentLength: data.length };
  });
  return { copy, verify, connect, transport, source, archive, state, seal, bytes };
}

test('historical archive copies only sealed objects, then verifies after losing the source with a separate key', async t => {
  const { copy, verify, source, archive, state, bytes } = fixture(t);
  const result = await runArchive('copy', copy);
  assert.deepEqual(result, { phase: 'copy', copied: 2, bytes, receipt: result.receipt });
  assert.match(result.receipt, /^[a-f0-9]{64}$/);
  assert.deepEqual(archive, source);
  assert.deepEqual(state.inputs, Array(2).fill([
    ['source', 'GetObjectCommand'], ['writer', 'PutObjectCommand'], ['writer', 'GetObjectCommand'],
  ]).flat());
  assert.equal(state.snapshots, 2);
  source.clear();
  state.inputs.length = 0;
  assert.deepEqual(await runArchive('verify', { ...verify, ARCHIVE_RECEIPT: result.receipt }),
    { phase: 'verify', verified: 2, bytes });
  assert.deepEqual(state.inputs, Array(2).fill(['reader', 'GetObjectCommand']));
});

test('operator fails before connecting for ambient settings, wrong branch, shared credentials or excess budgets', async t => {
  const { copy, verify, connect, transport } = fixture(t);
  for (const change of [
    { NODE_ENV: 'production' }, { AWS_PROFILE: 'none' }, { DATABASE_URL: 'unused' }, { RESUME_BUCKET: 'unused' },
    { ADMIN_TOTP_SECRETS: 'unused' }, { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { ARCHIVE_ID: 'bad-id' }, { ARCHIVE_DATABASE_URL: 'postgres://fictional:unused@localhost/isolated' },
    { ARCHIVE_READER_ENDPOINT: verify.ARCHIVE_READER_ENDPOINT }, { ARCHIVE_RECOVERED_KEY_BASE64: verify.ARCHIVE_RECOVERED_KEY_BASE64 },
    { ARCHIVE_WRITER_ENDPOINT: copy.ARCHIVE_SOURCE_ENDPOINT + '/' },
    { ARCHIVE_WRITER_ACCESS_KEY_ID: copy.ARCHIVE_SOURCE_ACCESS_KEY_ID },
    { ARCHIVE_WRITER_SECRET_ACCESS_KEY: copy.ARCHIVE_SOURCE_SECRET_ACCESS_KEY },
    { ARCHIVE_SOURCE_BUCKET: 'hireonyx-archive-' + copy.ARCHIVE_ID },
    { ARCHIVE_COUNT: '0' }, { ARCHIVE_COUNT: '201' }, { ARCHIVE_BYTES: '134217729' },
  ]) await assert.rejects(runArchive('copy', { ...copy, ...change }));
  await assert.rejects(runArchive('verify', verify));
  await assert.rejects(runArchive('verify', { ...verify, ARCHIVE_RECEIPT: 'f'.repeat(64), ...copy }));
  await assert.rejects(runArchive('purge', copy));
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(transport.mock.callCount(), 0);
});

test('inventory and read-only controls block partial or mismatched archives before the first object read', async t => {
  const { copy, state, transport } = fixture(t);
  state.allowed = false;
  await assert.rejects(runArchive('copy', copy));
  state.allowed = true;
  const [one, two] = state.rows;
  for (const rows of [
    [], [one], [one, two, two], [one, one], [one, { ...two, id: null }],
    [one, { ...two, resume_object_id: null }], [one, { ...two, byte_count: two.byte_count + 1 }],
  ]) {
    state.rows = rows;
    await assert.rejects(runArchive('copy', copy));
  }
  assert.equal(transport.mock.callCount(), 0);
});

test('copy fails on changed inventory, existing generation, missing objects and unequal readback', async t => {
  const { copy, archive, state, source } = fixture(t);
  state.change = state.rows.slice(0, 1);
  await assert.rejects(runArchive('copy', copy));
  assert.equal(archive.size, 2);
  delete state.change;
  await assert.rejects(runArchive('copy', copy));
  assert.deepEqual(source, archive);
  archive.clear();
  state.badReadback = true;
  await assert.rejects(runArchive('copy', copy));
  assert.equal(archive.size, 1);
  archive.clear();
  source.clear();
  await assert.rejects(runArchive('copy', copy));
  assert.equal(archive.size, 0);
});

test('verification requires the independent receipt, correct key and authentic version of every file', async t => {
  const { copy, verify, archive, state, seal } = fixture(t);
  const { receipt } = await runArchive('copy', copy);
  const reader = { ...verify, ARCHIVE_RECEIPT: receipt };
  await assert.rejects(runArchive('verify', { ...reader, ARCHIVE_RECEIPT: 'f'.repeat(64) }));
  await assert.rejects(runArchive('verify', { ...reader, ARCHIVE_RECOVERED_KEY_BASE64: randomBytes(32).toString('base64') }));
  const [row, other] = state.rows;
  const id = row.resume_object_id;
  for (const bytes of [
    archive.get(other.resume_object_id), archive.get(id).subarray(0, -1),
    seal(row), // Another authentic ciphertext of the same file is a different backup.
    seal(row, Buffer.alloc(resume.length)),
  ]) {
    archive.set(id, bytes);
    await assert.rejects(runArchive('verify', reader));
  }
  archive.delete(id);
  await assert.rejects(runArchive('verify', reader));
});

test('operator output redacts credentials and archive details on invalid configuration', () => {
  const result = spawnSync(process.execPath, [require.resolve('../src/db/archive-restore'), 'verify'], {
    encoding: 'utf8', env: { NODE_ENV: 'recovery', ARCHIVE_ID: randomUUID(), ARCHIVE_RECOVERED_KEY_BASE64: 'invalid' },
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), 'Archive incomplete. Check private settings, inventory and recovery materials.');
});
