// Distributed rendering is opt-in. Only an encrypted, short-lived document
// crosses the queue. Session checks, consent, object storage and the actual
// write remain in the API. A worker cannot commit an abandoned application.
const { randomUUID, createHmac } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { redisClient, command } = require('./shared');
const { encryptResume, decryptResume, loadResumeKey } = require('./resumeStorage');
const { ResumeError, MAX_PDF_BYTES } = require('./pdfProcess');
const { flattenResume } = require('./flattenResume');
const { extractTextFromPDF } = require('./resumeParserService');

const enqueue = `
  if redis.call('LLEN',KEYS[1]) >= 8 then return 0 end
  redis.call('SET',KEYS[2],ARGV[2],'EX',30)
  redis.call('RPUSH',KEYS[1],ARGV[1])
  redis.call('EXPIRE',KEYS[1],30)
  return 1`;
const complete = `
  if redis.call('EXISTS',KEYS[1]) ~= 1 then return 0 end
  redis.call('SET',KEYS[2],ARGV[1],'EX',10)
  redis.call('DEL',KEYS[1])
  return 1`;
const cancel = `
  redis.call('LREM',KEYS[1],0,ARGV[1])
  return redis.call('DEL',KEYS[2],KEYS[3])`;

function pdfQueue(env) {
  if (!env.PDF_QUEUE_URL && !env.PDF_QUEUE_KEY) return null;
  const namespace = env.CACHE_NAMESPACE;
  let key;
  try {
    if (!env.PDF_QUEUE_URL || !/^[a-z0-9-]{3,40}$/.test(namespace || '') ||
        env.PDF_QUEUE_KEY?.toLowerCase() === env.RESUME_ENCRYPTION_KEY?.toLowerCase()) throw new Error();
    key = loadResumeKey({ RESUME_ENCRYPTION_KEY: env.PDF_QUEUE_KEY, JWT_SECRET: env.JWT_SECRET });
    if ([env.JWT_SECRET, env.RESUME_KEY_BASE64].includes(Buffer.from(env.PDF_QUEUE_KEY, 'hex').toString('base64'))) {
      throw new Error();
    }
  } catch { throw new Error('Configure a PDF queue URL, namespace and independent PDF_QUEUE_KEY.'); }
  const client = redisClient(env.PDF_QUEUE_URL);
  const send = args => command(client, args, 2500);
  const scope = createHmac('sha256', key).update('pdf:v1:' + namespace).digest('hex').slice(0, 24);
  const prefix = 'hx:pdf:{' + scope + '}:';
  const waiting = prefix + 'waiting';
  const heartbeat = prefix + 'ready';
  const ready = async () => await command(client, ['EXISTS', heartbeat]) === 1;
  const context = (id, stage) => ({ id, job_id: stage, seeker_id: namespace });
  const seal = (id, stage, data) => encryptResume(key, context(id, stage), data).toString('base64');
  function open(id, stage, data) {
    if (typeof data !== 'string' || data.length > 11200000) throw new Error();
    return decryptResume(key, { ...context(id, stage), resume_pdf: Buffer.from(data, 'base64') });
  }

  async function run(mode, buffer, signal) {
    if (!['render','skills'].includes(mode) || !Buffer.isBuffer(buffer) ||
        !buffer.length || buffer.length > MAX_PDF_BYTES) throw new ResumeError('invalid');
    const id = mode + '-' + randomUUID();
    const input = prefix + id;
    const output = input + ':result';
    const deadline = AbortSignal.timeout(21_000);
    const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
    let queued = false;
    try {
      if (stop.aborted || !(await ready())) throw new ResumeError('isolation');
      queued = true;
      if (!await send(['EVAL', enqueue, '2', waiting, input, id, seal(id, 'in', buffer)])) {
        throw new ResumeError('busy');
      }
      while (!stop.aborted) {
        await delay(120, undefined, { signal: stop });
        const result = await send(['GETDEL', output]);
        if (stop.aborted) break;
        if (!result) continue;
        if (result.startsWith('err:')) {
          throw new ResumeError(open(id, 'error', result.slice(4)).toString('utf8'));
        }
        const data = open(id, 'out', result);
        if (mode === 'render') return data;
        try { return data.toString('utf8'); } finally { data.fill(0); }
      }
      throw new ResumeError('isolation');
    } catch (err) {
      throw err instanceof ResumeError ? err : new ResumeError('isolation');
    } finally {
      if (queued) await send(['EVAL', cancel, '3', waiting, input, output, id]).catch(() => {});
    }
  }

  async function processNext(signal) {
    // A single consumer claims a ticket. Crashes expire without an implicit
    // retry. No input can be put back in the queue after cancellation.
    const item = await send(['BLPOP', waiting, '1']);
    if (!item || signal.aborted) return;
    const id = item[1];
    if (!/^(render|skills)-[0-9a-f-]{36}$/.test(id)) return;
    const input = prefix + id;
    const raw = await send(['GET', input]);
    if (!raw) return;
    let document, result, reply;
    try {
      document = open(id, 'in', raw);
      result = id.startsWith('render-') ? await flattenResume(document, signal)
        : Buffer.from(await extractTextFromPDF(document, signal));
      reply = seal(id, 'out', result);
    } catch (err) {
      reply = 'err:' + seal(id, 'error', Buffer.from(err instanceof ResumeError ? err.code : 'isolation'));
    } finally { document?.fill(0); result?.fill(0); }
    if (!signal.aborted) await send(['EVAL', complete, '2', input, input + ':result', reply]);
  }
  async function work(signal) {
    // A writable connection does not prove we can consume the queue. Advertise
    // only after a successful poll. Renew during bounded PDF processing, and
    // let failures expire without deleting another worker's heartbeat.
    let healthy = false;
    const beat = () => send(['SET', heartbeat, '1', 'EX', '12']);
    const timer = setInterval(() => {
      if (healthy && !signal.aborted) void beat().catch(() => {});
    }, 4000);
    try {
      while (!signal.aborted) {
        try {
          await processNext(signal);
          if (!healthy && !signal.aborted) {
            await beat();
            healthy = true;
          }
        } catch {
          healthy = false;
          if (!signal.aborted) await delay(500);
        }
      }
    } finally { clearInterval(timer); }
  }
  return { client, prefix, ready, run, work, close() { if (client.isOpen) client.destroy(); } };
}
module.exports = { pdfQueue };
