const { randomUUID } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { SpanKind, SpanStatusCode, trace, ROOT_CONTEXT } = require('@opentelemetry/api');

const active = new AsyncLocalStorage();
const groups = new Set(['auth', 'ai', 'jobs', 'applications', 'email', 'onboarding', 'reports',
  'submissions', 'admin', 'review', 'health']);
const methods = new Set(['GET', 'POST', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const output = event => console.log(JSON.stringify({ time: new Date().toISOString(), ...event }));

// No incoming trace headers, query text, IDs, IPs, raw URLs or provider errors.
// Use a server-created request ID. Express route templates are code constants.
function tracing(env, exporter) {
  if (!exporter) {
    const value = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
    if (!value) return null;
    const url = URL.parse(value);
    if (!url || url.username || url.password || url.search || url.hash ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' &&
        ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
      throw new Error('Configure an HTTPS or loopback trace endpoint.');
    }
    const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
    exporter = new OTLPTraceExporter({ url: value, timeoutMillis: 3000 });
  }
  const { TracerProvider, BatchSpanProcessor, TraceIdRatioBasedSampler } = require('@opentelemetry/sdk-trace');
  const { resourceFromAttributes } = require('@opentelemetry/resources');
  const ratio = Number(env.HIREONYX_TRACE_RATIO ?? 0.1);
  if (!(ratio >= 0 && ratio <= 1)) throw new Error('Invalid trace sample rate.');
  return new TracerProvider({
    resource: resourceFromAttributes({ 'service.name': 'hireonyx-api' }),
    sampler: new TraceIdRatioBasedSampler(ratio),
    spanProcessors: [new BatchSpanProcessor({ exporter, maxQueueSize: 256, maxExportBatchSize: 32,
      scheduledDelayMillis: 3000, exportTimeoutMillis: 4000 })],
  });
}

// Distribution is per replica and per route, never an average of percentiles.
// Flush even quiet routes on the timer, and bound memory under bursts.
function latency(write, threshold) {
  const samples = new Map();
  function emit(route, values) {
    values.sort((a,b) => a-b);
    const p95 = values[Math.ceil(values.length * .95) - 1];
    write({ event: 'api.latency', route, count: values.length, p95_ms: p95,
      level: p95 > threshold ? 'warn' : 'info' });
    samples.delete(route);
  }
  return {
    add(route, ms) {
      const set = samples.get(route) || [];
      set.push(ms);
      samples.set(route, set);
      if (set.length >= 2048) emit(route, set);
    },
    flush() { samples.forEach((set, key) => emit(key, set)); },
  };
}
function observe(env, { exporter, write = output } = {}) {
  const provider = tracing(env, exporter);
  const tracer = provider?.getTracer('hireonyx.http');
  const threshold = Number(env.P95_WARN_MS ?? 1500);
  if (!Number.isFinite(threshold) || threshold <= 0) throw new Error('Invalid p95 threshold.');
  const dist = latency(write, threshold);
  const timer = setInterval(dist.flush, 60_000).unref();
  return {
    middleware(req, res, next) {
      const method = methods.has(req.method) ? req.method : 'OTHER';
      const group = req.path.split('/')[1]?.toLowerCase();
      const prefix = groups.has(group) ? group : 'other';
      const id = randomUUID();
      const span = tracer?.startSpan(method, { kind: SpanKind.SERVER }, ROOT_CONTEXT);
      const start = performance.now();
      res.set('X-Request-Id', id);
      let seen = false;
      function done() {
        if (seen) return;
        seen = true;
        const status = res.writableFinished ? res.statusCode : 499;
        const template = typeof req.route?.path === 'string' ? req.route.path : '/unmatched';
        const route = method + ' /api/' + prefix + template;
        const ms = Math.round(performance.now() - start);
        span?.updateName(route);
        span?.setAttributes({ 'http.request.method': method, 'http.response.status_code': status,
          'http.route': '/api/' + prefix + template });
        if (status >= 500) span?.setStatus({ code: SpanStatusCode.ERROR });
        span?.end();
        write({ event: 'api.request', level: status >= 500 ? 'error' : 'info',
          route, status, duration_ms: ms, request_id: id, trace_id: span?.spanContext().traceId });
        dist.add(route, ms);
      }
      res.once('finish', done);
      res.once('close', done);
      active.run({ tracer, span }, next);
    },
    async close() { clearInterval(timer); dist.flush(); await provider?.shutdown(); },
  };
}
async function traced(name, fn) {
  const state = active.getStore();
  if (!state?.tracer) return fn();
  const child = state.tracer.startSpan(name, {}, trace.setSpan(ROOT_CONTEXT, state.span));
  try { return await fn(); }
  catch (error) { child.setStatus({ code: SpanStatusCode.ERROR }); throw error; }
  finally { child.end(); }
}
module.exports = { observe, latency, traced };
