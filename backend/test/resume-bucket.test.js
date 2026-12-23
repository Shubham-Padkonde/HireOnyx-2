const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const { once } = require('node:events');
const { randomBytes, randomUUID } = require('node:crypto');
const { createResumeBucket } = require('../src/services/resumeBucket');

const settings = {
  RESUME_BUCKET: 'test-jdhhd8oe18xi', RESUME_ENDPOINT: 'https://t3.storageapi.dev',
  RESUME_REGION: 'auto', RESUME_ACCESS_KEY_ID: 'test-key', RESUME_SECRET_ACCESS_KEY: 'fictional-key',
};
const neon = {
  RESUME_PROVIDER: 'neon', RESUME_BUCKET: 'test-resumes', RESUME_REGION: 'ap-southeast-1',
  RESUME_ENDPOINT: 'https://br-staging-fake-a1b2c3d4.storage.c-1.ap-southeast-1.aws.neon.tech',
  RESUME_ACCESS_KEY_ID: 'test_neon_key', RESUME_SECRET_ACCESS_KEY: 'fictional-neon-secret',
};
const failed = { message: 'Private Resume storage unavailable.' };
const id = randomUUID();
const envelope = size => Buffer.concat([Buffer.from([1]), randomBytes(size - 1)]);
const limit = 8388637;

// Exercise SDK signing, addressing, serialization and streaming against only
// a disposable loopback HTTP server. No real provider credentials.
async function fixture(t, respond) {
  const server = http.createServer(respond);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const env = process.env;
  process.env = { ...settings };
  t.after(() => {
    process.env = env;
    server.closeAllConnections();
    server.close();
  });
  const original = http.request;
  t.mock.method(http, 'request', () => { throw new Error('Unexpected plain HTTP request.'); });
  return t.mock.method(https, 'request', (options, done) => original({
    method: options.method, path: options.path, headers: options.headers,
    host: '127.0.0.1', port: server.address().port, agent: false,
  }, done));
}

test('private bucket configuration is required and rejects insecure or untrusted endpoints', async t => {
  const wire = await fixture(t, (req, res) => res.end());
  for (const name of Object.keys(settings)) {
    process.env = { ...settings, [name]: '' };
    assert.throws(createResumeBucket, /RESUME_/);
  }
  for (const endpoint of [
    'http://t3.storageapi.dev', 'https://t3.storageapi.dev.example.test',
    'https://t3.storageapi.dev@example.test', 'https://example.test/?t3.storageapi.dev',
    'https://t3.storageapi.dev/files', 'https://127.0.0.1', 'https://t3.storageapi.dev:9000',
  ]) {
    process.env = { ...settings, RESUME_ENDPOINT: endpoint };
    assert.throws(createResumeBucket, /RESUME_/);
  }
  for (const override of [
    { RESUME_BUCKET: '../test' }, { RESUME_REGION: 'auto/path' }, { RESUME_ACCESS_KEY_ID: 'id\n' },
    { RESUME_FORCE_PATH_STYLE: 'yes' }, { RESUME_SECRET_ACCESS_KEY: 'secret\n' },
  ]) {
    process.env = { ...settings, ...override };
    assert.throws(createResumeBucket, /RESUME_/);
  }
  process.env = { ...settings };
  const bucket = createResumeBucket();
  await assert.rejects(bucket.put(id, Buffer.from('%PDF-1.4')), failed);
  await assert.rejects(bucket.put(id, envelope(limit + 1)), failed);
  await assert.rejects(bucket.get('../secret'), failed);
  await assert.rejects(bucket.remove('example.pdf'), failed);
  assert.equal(wire.mock.callCount(), 0);
});

test('signed requests limit keys to UUIDs and preserve encrypted bytes in both address styles', async t => {
  const calls = [];
  const bytes = envelope(64 * 1024);
  const wire = await fixture(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ method: req.method, path: req.url.split('?')[0], headers: req.headers, data: Buffer.concat(chunks) });
    if (req.method === 'GET') return res.end(bytes);
    if (req.method === 'DELETE') res.statusCode = 204;
    res.end();
  });
  for (const legacy of [false, true]) {
    process.env.RESUME_FORCE_PATH_STYLE = String(legacy);
    const bucket = createResumeBucket();
    await bucket.put(id, bytes);
    assert.deepEqual(await bucket.get(id), bytes);
    await bucket.remove(id);
    const batch = calls.splice(0);
    assert.deepEqual(batch.map(call => call.method), ['PUT', 'GET', 'DELETE']);
    for (const { headers, path } of batch) {
      assert.equal(headers.host, (legacy ? '' : settings.RESUME_BUCKET + '.') + 't3.storageapi.dev');
      assert.equal(path, (legacy ? '/' + settings.RESUME_BUCKET : '') + '/resumes/v1/' + id);
      assert.match(headers.authorization, /^AWS4-HMAC-SHA256 Credential=test-key\/\d+\/auto\/s3\/aws4_request/);
      assert(!JSON.stringify(headers).includes(settings.RESUME_SECRET_ACCESS_KEY));
      assert.equal(headers['x-amz-acl'], undefined);
    }
    assert.equal(batch[0].headers['content-type'], 'application/octet-stream');
    assert.equal(batch[0].headers['cache-control'], 'no-store');
    assert.equal(batch[0].headers['if-none-match'], '*');
    assert.deepEqual(batch[0].data, bytes);
  }
  assert.equal(wire.mock.callCount(), 6);
});

test('Neon requires opt-in, a matching AWS region, an HTTPS branch storage endpoint and path style', async t => {
  const wire = await fixture(t, (req, res) => res.end());
  const endpoint = neon.RESUME_ENDPOINT;
  for (const override of [
    { RESUME_PROVIDER: 'railway' }, { RESUME_PROVIDER: 'unknown' }, { RESUME_PROVIDER: '' },
    { RESUME_FORCE_PATH_STYLE: 'false' }, { RESUME_REGION: 'us-east-2' },
    { RESUME_ENDPOINT: settings.RESUME_ENDPOINT }, { RESUME_ENDPOINT: endpoint.replace('https:', 'http:') },
    { RESUME_ENDPOINT: endpoint.replace('br-', 'ep-') }, { RESUME_ENDPOINT: endpoint.replace('.storage.', '.functions.') },
    { RESUME_ENDPOINT: endpoint.replace('.c-1.', '.') }, { RESUME_ENDPOINT: endpoint + '.example.test' },
    { RESUME_ENDPOINT: endpoint + '/other' }, { RESUME_ENDPOINT: endpoint + '@example.test' },
    { RESUME_ENDPOINT: endpoint + ':8443' }, { RESUME_ENDPOINT: endpoint + '?other=true' },
  ]) {
    process.env = { ...neon, ...override };
    assert.throws(createResumeBucket, /RESUME_/);
  }
  process.env = { ...neon };
  delete process.env.RESUME_PROVIDER;
  assert.throws(createResumeBucket, /RESUME_/);
  process.env = { ...neon, RESUME_FORCE_PATH_STYLE: 'true', RESUME_ENDPOINT: endpoint + '/' };
  assert.equal(createResumeBucket().provider, 'neon');
  assert.equal(wire.mock.callCount(), 0);
});

test('Neon signs path-style requests and refuses an over-budget reservation before writing', async t => {
  const calls = [];
  let saved;
  const wire = await fixture(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ method: req.method, path: req.url.split('?')[0], headers: req.headers });
    if (req.method === 'GET') return res.end(saved);
    if (req.method === 'PUT') saved = Buffer.concat(chunks);
    if (req.method === 'DELETE') { saved = null; res.statusCode = 204; }
    res.end();
  });
  process.env = { ...neon };
  const bucket = createResumeBucket();
  const bytes = envelope(512);
  await bucket.put(id, bytes);
  assert.deepEqual(await bucket.get(id), bytes);
  await bucket.remove(id);
  assert.equal(saved, null);
  assert.deepEqual(calls.map(call => call.method), ['PUT', 'GET', 'DELETE']);
  for (const { headers, path } of calls) {
    assert.equal(headers.host, new URL(neon.RESUME_ENDPOINT).host);
    assert.equal(path, '/test-resumes/resumes/v1/' + id);
    assert.match(headers.authorization, /^AWS4-HMAC-SHA256 Credential=test_neon_key\/\d+\/ap-southeast-1\/s3\/aws4_request/);
    assert(!JSON.stringify(headers).includes(neon.RESUME_SECRET_ACCESS_KEY));
    assert.equal(headers['x-amz-acl'], undefined);
  }
  assert.equal(calls[0].headers['if-none-match'], '*');
  assert.equal(calls[0].headers['cache-control'], 'no-store');

  // The quota belongs to the configured adapter, including a migration or
  // operator probe. Changing the environment later must not raise it.
  process.env = { ...settings };
  const pool = require('../src/db/pool');
  const { withResumeObject, StorageUnavailable } = require('../src/services/resumeObjects');
  const limits = [];
  t.mock.method(pool, 'connect', async () => ({
    async query(sql, args) {
      if (sql.includes('INSERT INTO resume_objects')) limits.push(args[3]);
      return { rowCount: 0 };
    },
    release() {},
  }));
  for (const resumeBucket of [bucket, createResumeBucket()]) {
    const app = { locals: { resumeBucket } };
    await assert.rejects(withResumeObject(app, id, bytes, () => assert.fail('must not attach')), StorageUnavailable);
  }
  assert.deepEqual(limits, [4_500_000_000, 9_000_000_000]);
  assert.equal(wire.mock.callCount(), 3);
});

test('bucket operations refuse redirects and redact provider failures, including write conflicts', async t => {
  const outcomes = [[301, 'PermanentRedirect'], [412, 'PreconditionFailed'], [403, 'AccessDenied'],
    [404, 'NoSuchKey'], [404, 'NoSuchBucket']];
  const wire = await fixture(t, (req, res) => {
    const [status, code] = outcomes.shift() || [500, 'Unexpected'];
    res.writeHead(status, { 'Content-Type': 'application/xml', Location: 'https://example.test/' });
    res.end('<Error><Code>' + code + '</Code><Message>Private ' + id + '</Message></Error>');
  });
  const bucket = createResumeBucket();
  await assert.rejects(bucket.get(id), failed);
  await assert.rejects(bucket.put(id, envelope(64)), failed);
  await assert.rejects(bucket.remove(id), failed);
  await bucket.remove(id);
  await assert.rejects(bucket.remove(id), failed);
  assert.equal(wire.mock.callCount(), 5);
});

test('download bounds cover declared and streamed lengths and apply after response headers', async t => {
  const deadline = new AbortController();
  const cases = [
    res => { res.writeHead(200, { 'Content-Length': String(limit + 1) }); res.flushHeaders(); },
    res => { res.write(envelope(128)); res.end(Buffer.alloc(limit)); },
    res => res.end(Buffer.alloc(60)),
    res => res.end(envelope(29)),
    res => res.end(envelope(limit)),
    res => { res.write(envelope(64), () => setTimeout(() => deadline.abort(), 30)); },
  ];
  await fixture(t, (req, res) => cases.shift()(res));
  const bucket = createResumeBucket();
  for (let i = 0; i < 4; i++) await assert.rejects(bucket.get(id), failed);
  assert.equal((await bucket.get(id)).length, limit);

  // Trigger the test deadline only after bytes are sent, even on a slow host.
  const timeout = t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  await assert.rejects(bucket.get(id), failed);
  assert.equal(cases.length, 0);
  assert.equal(timeout.mock.calls[0].arguments[0], 12_000);
});

test('client cancellation interrupts a pending PUT and a streaming GET without surfacing provider data', async t => {
  const upload = new AbortController();
  const download = new AbortController();
  const calls = [];
  await fixture(t, (req, res) => {
    calls.push(req.method);
    if (req.method === 'PUT') {
      req.resume();
      req.once('end', () => upload.abort());
    } else {
      res.write(envelope(128), () => setImmediate(() => download.abort()));
    }
  });
  const bucket = createResumeBucket();
  const deadlines = t.mock.method(AbortSignal, 'timeout');
  await assert.rejects(bucket.put(id, envelope(256), upload.signal), failed);
  await assert.rejects(bucket.get(id, download.signal), failed);
  assert.deepEqual(calls, ['PUT', 'GET']);
  assert(upload.signal.aborted && download.signal.aborted);
  assert(deadlines.mock.calls.every(({ result }) => !result.aborted), 'client cancellation wins before timeout');
});
