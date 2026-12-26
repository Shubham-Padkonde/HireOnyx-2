const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const { breaker, CircuitOpen } = require('../src/services/breaker');
const { latency, observe, traced } = require('../src/services/telemetry');
const { sharedState, endpoint } = require('../src/services/shared');
const { pdfQueue } = require('../src/services/pdfQueue');

test('a dependency outage permits exactly one recovery probe and ignores stale completions', async () => {
  let clock = 100, calls = 0;
  const run = breaker({ now: () => clock, threshold: 2, cooldown: 20 });
  const fail = () => { calls++; throw new Error('outage'); };
  const slow = Promise.withResolvers();
  const previous = run(() => slow.promise);
  await assert.rejects(run(fail), /outage/);
  await assert.rejects(run(fail), /outage/);
  slow.resolve();
  await previous;
  await assert.rejects(run(fail), CircuitOpen);
  assert.equal(calls, 2);
  clock += 20;
  await assert.rejects(run(fail), /outage/);
  await assert.rejects(run(fail), CircuitOpen);
  clock += 20;
  const probe = Promise.withResolvers();
  const recovery = run(() => probe.promise);
  await assert.rejects(run(fail), CircuitOpen);
  probe.resolve('ok');
  assert.equal(await recovery, 'ok');
  assert.equal(await run(() => 'ready'), 'ready');
});

test('reports nearest-rank p95 by route and bounds a busy window', () => {
  const events = [];
  const histogram = latency(v => events.push(v), 17);
  for (let i = 20; i; i--) histogram.add('GET jobs', i);
  histogram.add('POST save', 4);
  histogram.flush();
  histogram.flush();
  assert.deepEqual(events, [
    { event:'api.latency', route:'GET jobs', count:20, p95_ms:19, level:'warn' },
    { event:'api.latency', route:'POST save', count:1, p95_ms:4, level:'info' },
  ]);
  for (let i = 0; i < 2048; i++) histogram.add('GET jobs', 12);
  assert.equal(events[2].count, 2048);
});

test('OpenTelemetry correlates a child span, sanitizes logs, and flushes on shutdown', async () => {
  const spans = [], events = [];
  const exporter = {
    export(batch, done) { spans.push(...batch); done({ code: 0 }); },
    async shutdown() {},
  };
  const telemetry = observe({ HIREONYX_TRACE_RATIO:'1' }, { exporter, write: v => events.push(v) });
  const app = express();
  app.use('/api', telemetry.middleware);
  const router = express.Router();
  router.get('/:id', async (req, res) => {
    await traced('pdf.render', async () => { throw new Error('sensitive-err'); }).catch(() => {});
    res.status(503).end();
  });
  app.use('/api/jobs', router);
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const reply = await fetch('http://127.0.0.1:' + server.address().port + '/api/jobs/sensitive-id?name=sensitive-user',
      { headers:{ Authorization:'Bearer sensitive-token', Cookie:'sensitive-cookie', 'X-Request-Id':'sensitive-client' } });
    assert.equal(reply.status, 503);
    assert.equal(events[0].request_id, reply.headers.get('X-Request-Id'));
  } finally { server.close(); await telemetry.close(); }
  assert.equal(spans.length, 2);
  const [child, parent] = spans;
  assert.equal(parent.name, 'GET /api/jobs/:id');
  assert.equal(parent.spanContext().traceId, events[0].trace_id);
  assert.equal(child.parentSpanContext.spanId, parent.spanContext().spanId);
  assert.equal(events[1].count, 1);
  assert.doesNotMatch(JSON.stringify([events, spans.map(s => [s.name,s.attributes,s.events,s.status])]), /sensitive/);
});

test('missing shared services and insecure remote endpoints fail configuration checks', () => {
  assert.equal(sharedState({}), null);
  assert.equal(pdfQueue({}), null);
  assert.throws(() => sharedState({ REPLICA_MODE:'shared' }));
  assert.throws(() => sharedState({ REPLICA_MODE:'invalid' }));
  assert.throws(() => endpoint('redis://external.example'));
  assert.throws(() => pdfQueue({ PDF_QUEUE_URL:'redis://localhost' }));
  assert.throws(() => pdfQueue({ PDF_QUEUE_URL:'redis://localhost', CACHE_NAMESPACE:'dev',
    PDF_QUEUE_KEY:'ab1f'.repeat(16), RESUME_ENCRYPTION_KEY:'ab1f'.repeat(16) }));
  assert.throws(() => observe({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:'http://external.example' }));
  assert.throws(() => observe({ P95_WARN_MS:'invalid' }));
});
