const { test } = require('node:test');
const assert = require('node:assert/strict');
const { guard } = require('./guard');
const contract = require('./compatibility.json');

const env = {
  RENDER_SERVICE_ID: 'srv-00000000', RENDER_API_KEY: 'offline-only',
  EXPECTED_DEPLOY_ID: 'dep-11111111', EXPECTED_SHA: 'a'.repeat(40),
  KNOWN_GOOD_DEPLOY_ID: 'dep-22222222', KNOWN_GOOD_SHA: 'b'.repeat(40),
  ROLLBACK_REVIEWED: 'dep-11111111/dep-22222222',
};
const start = Date.parse('2026-02-02T11:00:00Z');
const at = offset => new Date(start + offset).toISOString();
const page = body => new Response(body, { headers: { 'content-type': 'text/html' } });
const login = '<title>HireOnyx</title><div id="root"></div>' +
  '<script type="module" crossorigin src="/assets/index-aB-_0123.js"></script>';
const counts = { Bengaluru: 0, Pune: 0, Mumbai: 0, Hyderabad: 0, Delhi: 0, Chennai: 0, Kolkata: 0, Remote: 0 };
const initial = {
  id: env.EXPECTED_DEPLOY_ID, status: 'live', trigger: 'manual',
  commit: { id: env.EXPECTED_SHA }, createdAt: at(-120000), finishedAt: at(-30000),
};
const previous = {
  id: env.KNOWN_GOOD_DEPLOY_ID, status: 'deactivated', commit: { id: env.KNOWN_GOOD_SHA },
  createdAt: at(-3600000), finishedAt: at(-3500000),
};
const restored = { ...previous, id: 'dep-33333333', trigger: 'rollback', status: 'live', createdAt: at(61000) };

async function simulate(options = {}) {
  const calls = [], posts = [];
  let clock = start, rounds = 0, historyReads = 0, polls = 0;
  const result = await guard({ ...env, ...options.env }, {
    now: () => clock, sleep: async ms => { clock += ms; }, load: options.load ?? (() => contract),
    apply: options.apply ?? true,
    async fetchImpl(url, params) {
      const { origin, pathname } = new URL(url);
      const reverted = posts.length > 0;
      calls.push({ origin, pathname, params });
      if (origin === 'https://api.render.com') {
        if (params.method === 'POST') {
          posts.push({ pathname, body: JSON.parse(params.body), clock });
          return options.receipt ? options.receipt() : Response.json(restored, { status: 201 });
        }
        if (pathname.endsWith('/deploys')) {
          const rows = reverted ? [{ ...restored, status: ++polls > 1 ? 'live' : 'queued' }] : [initial, previous];
          const history = options.history?.(structuredClone(rows), ++historyReads, reverted) ?? rows;
          return Response.json(history.map(deploy => ({ deploy })));
        }
        return Response.json({
          id: env.RENDER_SERVICE_ID, name: 'hireonyx-public', type: 'web_service', suspended: 'not_suspended',
          repo: 'https://github.com/Shubham-Padkonde/HireOnyx-2.git', autoDeploy: 'no', autoDeployTrigger: 'off',
          serviceDetails: { plan: 'free', url: 'https://hireonyx-public.onrender.com' },
          ...options.service,
        });
      }
      if (pathname === '/api/health') rounds++;
      const reply = options.reply?.(pathname, rounds, reverted);
      if (reply) return reply;
      if (pathname === '/api/health') return Response.json({
        status: 'ok', timestamp: new Date(clock).toISOString(), release: reverted ? env.KNOWN_GOOD_SHA : env.EXPECTED_SHA,
      });
      if (pathname === '/login') return page(login);
      return Response.json({ success: true, counts });
    },
  });
  for (const { origin, pathname, params } of calls) {
    assert.equal(params.cache, 'no-store');
    assert.equal(params.redirect, 'manual');
    assert.equal(params.credentials, 'omit');
    assert.ok(params.signal instanceof AbortSignal);
    if (origin === 'https://api.render.com') {
      assert.equal(params.headers.Authorization, 'Bearer ' + env.RENDER_API_KEY);
      assert.ok(pathname.startsWith('/v1/services/' + env.RENDER_SERVICE_ID));
    } else {
      assert.equal(origin, 'https://hireonyx.vellnorth.com');
      assert.ok(['/login', '/api/health', '/api/jobs/locations'].includes(pathname));
      assert.equal(params.headers.Authorization, undefined);
      if (pathname === '/api/jobs/locations') assert.equal(params.headers['X-HireOnyx-Fresh'], '1');
    }
  }
  return { result, posts, rounds, polls, calls };
}

const broken = (path, round, reverted) => !reverted && path === '/login' && page('missing SPA');
test('healthy release and a recovering cold start never change a service', async () => {
  for (const reply of [undefined, (path, round) => round === 1 && new Response(null, { status: 502 }),
    (path, round) => round <= 3 && broken(path, round)]) {
    const run = await simulate({ reply });
    assert.equal(run.result, 'healthy');
    assert.equal(run.posts.length, 0);
  }
});

test('read-only mode can check a first rollout without a rollback target', async () => {
  const result = await simulate({ apply: false, env: { KNOWN_GOOD_SHA: '', KNOWN_GOOD_DEPLOY_ID: '' },
    reply: broken, load() { throw new Error('should never read a compatibility manifest'); } });
  assert.equal(result.result, 'unhealthy');
  assert.equal(result.posts.length, 0);
  assert.equal(result.rounds, 4);
});

test('four identical release-bound failures trigger one pinned rollback and a full retest', async () => {
  for (const reply of [broken,
    (path, round, reverted) => !reverted && path.endsWith('locations') && Response.json({ success: true, counts: {} }),
    (path, round, reverted) => !reverted && path.endsWith('locations') && Response.json({}, { status: 500 })]) {
    const run = await simulate({ reply });
    assert.equal(run.result, 'restored');
    assert.equal(run.polls, 3);
    assert.equal(run.rounds, 5);
    assert.deepEqual(run.posts, [{
      pathname: '/v1/services/' + env.RENDER_SERVICE_ID + '/rollback',
      body: { deployId: env.KNOWN_GOOD_DEPLOY_ID }, clock: start + 60000,
    }]);
  }
});

test('no mutation for identity, cold start, redirect, timeout or ambiguous failures', async () => {
  for (const health of [
    () => Response.json({ status: 'ok', timestamp: at(0), release: env.KNOWN_GOOD_SHA }),
    () => Response.json({ status: 'ok', timestamp: at(-120000), release: env.EXPECTED_SHA }),
    () => new Response(null, { status: 502 }), () => new Response(null, { status: 429 }),
    () => Response.redirect('https://invalid.example'), () => { throw new Error('private detail'); },
    () => Response.json({ giant: 'a'.repeat(65537) }),
  ]) {
    const run = await simulate({ reply: path => path === '/api/health' ? health() : broken(path) });
    assert.equal(run.result, 'inconclusive');
    assert.equal(run.posts.length, 0);
  }
});

test('configuration and compatibility must be explicit and validated before network use', async () => {
  for (const options of [
    { env: { EXPECTED_SHA: '123abc' } }, { env: { RENDER_SERVICE_ID: 'srv-12345678/../' } },
    { env: { KNOWN_GOOD_SHA: env.EXPECTED_SHA } }, { env: { ROLLBACK_REVIEWED: '' } },
    { load: sha => sha === env.KNOWN_GOOD_SHA ? { ...contract, passwords: 'bcrypt' } : contract },
    { load: () => { throw new Error('sensitive git output'); } },
  ]) {
    const run = await simulate({ ...options, reply: broken });
    assert.ok(['blocked', 'incompatible', 'configuration'].includes(run.result));
    assert.equal(run.calls.length, 0);
  }
});

test('wrong service, incompatible settings, stale or concurrent releases block rollback', async () => {
  for (const options of [
    { service: { name: 'staging' } }, { service: { autoDeployTrigger: 'checksPass' } },
    { service: { serviceDetails: { plan: 'starter' } } },
    { history: rows => [{ ...rows[0], finishedAt: at(-16 * 60000) }, rows[1]] },
    { history: rows => [{ ...rows[0], trigger: 'rollback' }, rows[1]] },
    { history: rows => [rows[0], { ...rows[1], createdAt: at(-8 * 86400000) }] },
    { history: rows => [rows[0], { ...rows[1], id: 'dep-88888888' }] },
    { history: (rows, n) => n === 2 ? [{ ...initial, id: 'dep-44444444' }, ...rows] : rows },
    { history: (rows, n) => n === 2 ? [...rows, { ...previous, status: 'queued' }] : rows },
  ]) {
    const run = await simulate({ ...options, reply: broken });
    assert.equal(run.result, 'blocked');
    assert.equal(run.posts.length, 0);
  }
});

test('never retry a POST or claim success on a different, stalled or unhealthy rollback', async () => {
  for (const options of [
    { receipt: () => { throw new Error('response lost'); } },
    { receipt: () => Response.json({ detail: 'private' }, { status: 503 }) },
    { history: (rows, n, after) => after ? [{ ...restored, id: 'dep-44444444' }] : rows },
    { history: (rows, n, after) => after ? [{ ...restored, status: 'queued' }] : rows },
    { reply: path => broken(path) },
  ]) {
    const run = await simulate({ reply: broken, ...options });
    assert.equal(run.result, 'unconfirmed');
    assert.equal(run.posts.length, 1);
    assert.ok(run.polls <= 12);
  }
});
