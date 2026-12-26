const { createHmac, randomUUID } = require('node:crypto');
const { breaker } = require('./breaker');

function endpoint(value) {
  const url = URL.parse(value);
  if (!url || !(url.protocol === 'rediss:' || (url.protocol === 'redis:' &&
      ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))) ||
      url.search || url.hash) throw new Error('Use verified Redis TLS or a loopback test server.');
  return value;
}

function redisClient(url) {
  const client = require('redis').createClient({
    url: endpoint(url), pingInterval: 5000, disableOfflineQueue: true, commandsQueueMaxLength: 256,
    socket: { connectTimeout: 1200, socketTimeout: 10000,
      reconnectStrategy: count => Math.min(10000, 200 * 2 ** Math.min(count, 6)) },
  });
  client.on('error', () => {}); // Never expose remote URLs or connection errors.
  client.connect().catch(() => {});
  return client;
}

// Bound both time waiting to write and time waiting for a Redis reply.
async function command(client, args, ms = 500) {
  if (!client.isReady) throw new Error('Redis unavailable.');
  let timer;
  try {
    return await Promise.race([
      client.sendCommand(args, { timeout: ms }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Redis deadline exceeded.')), ms);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

function sharedState(env) {
  if (env.REPLICA_MODE !== undefined && env.REPLICA_MODE !== 'shared') throw new Error('Unknown replica mode.');
  if (!env.REDIS_URL) {
    if (env.REPLICA_MODE === 'shared') throw new Error('Shared mode requires Redis.');
    return null;
  }
  const namespace = env.CACHE_NAMESPACE;
  if (!/^[a-z0-9-]{3,40}$/.test(namespace || '')) throw new Error('Set a separate CACHE_NAMESPACE for each deployment environment.');
  const client = redisClient(env.REDIS_URL);
  const run = breaker({ cooldown: 4000 });
  const prefix = 'hx:' + namespace + ':';
  const version = prefix + 'locations:version';
  async function call(args) {
    return run(() => command(client, args));
  }
  return {
    client, prefix, call,
    key: identity => createHmac('sha256', env.JWT_SECRET).update('quota:' + identity).digest('hex'),
    version: async () => (await call(['GET', version])) || 'initial',
    invalidate: () => call(['SET', version, randomUUID()]),
    close: () => { if (client.isOpen) client.destroy(); },
  };
}

// Keep only aggregate public city counts. Job details, query text, approval
// decisions, saved lists, and applicant information must never enter Redis.
const cities = ['Bengaluru','Pune','Mumbai','Hyderabad','Delhi','Chennai','Kolkata','Remote'];
function validCounts(value) {
  return value && Object.keys(value).length === cities.length && cities.every(c =>
    Number.isSafeInteger(value[c]) && value[c] >= 0);
}
function locationCache(shared, release) {
  return async function cache(req, res, next) {
    if (!shared) return next();
    if (['POST','PATCH','DELETE'].includes(req.method) &&
        /^\/(jobs|review|onboarding)(\/|$)/i.test(req.path)) {
      res.once('finish', () => {
        if (res.statusCode < 300) shared.invalidate().catch(() => {});
      });
    }
    if (req.method !== 'GET' || req.path !== '/jobs/locations' || req.url.includes('?') ||
        req.get('authorization') || req.get('cookie') || req.get('X-HireOnyx-Fresh')) return next();
    try {
      const version = await shared.version();
      const key = shared.prefix + 'counts:' + release + ':' + version;
      const value = await shared.call(['GET', key]);
      const counts = value && value.length <= 512 && JSON.parse(value);
      if (validCounts(counts)) return res.json({ success: true, counts });
      const json = res.json.bind(res);
      res.json = body => {
        if (res.statusCode === 200 && body?.success && validCounts(body.counts)) {
          void shared.call(['SET', key, JSON.stringify(body.counts), 'EX', '15']).catch(() => {});
        }
        return json(body);
      };
    } catch { /* Cache failures never turn aggregate data into a false zero. */ }
    return next();
  };
}

const hit = "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]) end; return {n,redis.call('PTTL',KEYS[1])}";
const undo = "if tonumber(redis.call('GET',KEYS[1]) or '0')>0 then return redis.call('DECR',KEYS[1]) end; return 0";
// No raw IP or account IDs in Redis. Fail closed for configured distributed
// limits. An unavailable counter must not multiply a login budget by replicas.
class SharedQuota {
  constructor(shared, scope) {
    this.shared = shared;
    this.prefix = shared.prefix + 'limit:' + scope + ':';
    this.localKeys = false;
  }
  init({ windowMs }) { this.windowMs = windowMs; }
  key(key) { return this.prefix + this.shared.key(key); }
  async increment(key) {
    try {
      const [totalHits, ttl] = await this.shared.call(['EVAL', hit, '1', this.key(key), String(this.windowMs)]);
      return { totalHits, resetTime: new Date(Date.now() + ttl) };
    } catch { throw Object.assign(new Error('Rate limit unavailable.'), { code: 'QUOTA_UNAVAILABLE' }); }
  }
  async decrement(key) { await this.shared.call(['EVAL', undo, '1', this.key(key)]).catch(() => {}); }
  async resetKey(key) { await this.shared.call(['DEL', this.key(key)]); }
}
module.exports = { sharedState, locationCache, SharedQuota, endpoint, validCounts, redisClient, command };
