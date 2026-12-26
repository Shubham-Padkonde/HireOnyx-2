import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { profile, proxyEnv, topology } from './launch.mjs';

const settings = {
  ...proxyEnv(process.env), CACHE_NAMESPACE:'scale-test', REDIS_URL:'redis://127.0.0.1:6379',
  PDF_QUEUE_URL:'redis://127.0.0.1:6380', PDF_QUEUE_KEY:randomBytes(32).toString('hex'),
  DATABASE_URL:'synthetic', JWT_SECRET:'synthetic', REPLICA_MODE:'solo', TRUST_PROXY_HOPS:'5',
};

test('replicas share one config, worker and proxy receive only allowlisted variables', () => {
  const { children } = profile({ ...settings, REPLICAS:'3', NODE_OPTIONS:'private' }, true);
  assert.equal(children.length, 4);
  for (const { env } of children.slice(0, 3)) {
    assert.equal(env.TRUST_PROXY_HOPS, '1');
    assert.equal(env.REPLICA_MODE, 'shared');
    assert.equal(env.CACHE_NAMESPACE, settings.CACHE_NAMESPACE);
    assert.equal(env.REDIS_URL, settings.REDIS_URL);
    assert.equal(env.PDF_QUEUE_URL, settings.PDF_QUEUE_URL);
  }
  assert.deepEqual(Object.keys(children[3].env).sort(),
    ['CACHE_NAMESPACE','NODE_ENV','PATH','PDF_ISOLATION','PDF_QUEUE_KEY','PDF_QUEUE_URL']);
  assert.equal(children[3].env.PDF_ISOLATION, 'strict');
  assert.equal(profile(settings, false).children.length, 2);
  assert.equal(proxyEnv(settings).DATABASE_URL, undefined);
  assert.throws(() => profile({ ...settings, PDF_QUEUE_KEY:'missing' }));
  assert.throws(() => profile({ ...settings, JWT_SECRET:settings.PDF_QUEUE_KEY }));
  assert.throws(() => profile({ ...settings, RESUME_KEY_BASE64:Buffer.from(settings.PDF_QUEUE_KEY, 'hex').toString('base64') }));
  assert.throws(() => topology({ REPLICAS:'1' }));
  assert.throws(() => topology({ PROXY_PORT:'18081' }));
  assert.throws(() => topology({ REPLICA_BASE_PORT:'65535' }));
  for (const key of ['PDF_QUEUE_URL','REDIS_URL']) {
    assert.throws(() => profile({ ...settings, [key]:'redis://example.invalid:6379' }));
    assert.doesNotThrow(() => profile({ ...settings, [key]:'rediss://example.invalid:6379' }));
  }
});

async function port() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  server.close();
  await once(server, 'close');
  return address.port;
}

// Run the actual supervisor and HAProxy with isolated, synthetic child processes.
// No app bundle, Redis, bucket, database, credentials or email delivery is used.
test('balances two processes, removes unhealthy replicas, restores service and never replays a dropped write',
  { timeout:35_000 }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'scale-test-'));
    const app = join(dir, 'backend');
    const ops = join(dir, 'operations/scale');
    const launch = join(ops, 'launch.mjs');
    mkdirSync(ops, { recursive:true });
    mkdirSync(join(app, 'scripts'), { recursive:true });
    copyFileSync(new URL('./launch.mjs', import.meta.url), launch);
    writeFileSync(join(app, 'serve-public.js'), `
      const fs = require('node:fs');
      const port = Number(process.env.PORT);
      const host = process.env.REPLICA_MODE === 'shared' ? '127.0.0.1' : 'invalid';
      require('node:http').createServer((req, res) => {
        if (req.url === '/api/health') {
          if (fs.existsSync('exit-' + port)) {
            fs.unlinkSync('exit-' + port);
            process.exit(1);
          }
          res.statusCode = fs.existsSync('down-' + port) ? 503 : 200;
          return res.end();
        }
        if (req.method === 'POST') {
          fs.appendFileSync('writes', 'x');
          return req.socket.destroy();
        }
        res.end(JSON.stringify({ pid:process.pid, port, ip:req.headers['x-forwarded-for'],
          proto:req.headers['x-forwarded-proto'], forwarded:req.headers.forwarded }));
      }).listen(port, host);
    `);
    writeFileSync(join(app, 'scripts/pdf-worker.js'), `
      require('node:fs').writeFileSync('worker', JSON.stringify(Object.keys(process.env)));
      setInterval(() => {}, 60_000);
    `);
    const proxyPort = await port();
    let base;
    do { base = await port(); } while (Math.abs(base - proxyPort) < 2 || base > 65534);
    const supervisor = spawn(process.execPath, [launch, '--worker'], {
      cwd:dir, env:{ ...settings, PROXY_PORT:String(proxyPort), REPLICA_BASE_PORT:String(base) },
      stdio:['ignore','ignore','inherit'],
    });
    const closed = once(supervisor, 'close');
    t.after(async () => {
      supervisor.kill('SIGTERM');
      const [code] = await closed;
      rmSync(dir, { recursive:true, force:true });
      assert.equal(code, 0);
    });
    const origin = 'http://127.0.0.1:' + proxyPort;
    const headers = { 'X-Forwarded-For':'198.51.100.1', 'X-Forwarded-Proto':'https', Forwarded:'for=198.51.100.1' };
    async function batch() {
      const n = [];
      for (let i = 0; i < 6; i++) {
        const r = await fetch(origin, { headers, signal:AbortSignal.timeout(1000) });
        if (!r.ok) throw new Error('Proxy not ready.');
        n.push(await r.json());
      }
      return n;
    }
    async function until(validate) {
      for (let i = 0; i < 50; i++) {
        assert.equal(supervisor.exitCode, null);
        const responses = await batch().catch(() => null);
        if (responses && validate(responses)) return responses;
        await sleep(125);
      }
      assert.fail('Health checks did not converge.');
    }
    const balanced = rows => new Set(rows.map(row => row.pid)).size === 2;
    const initial = await until(balanced);
    for (const row of initial) {
      assert.equal(row.ip, '127.0.0.1');
      assert.equal(row.proto, 'http');
      assert.equal(row.forwarded, undefined);
    }
    const vars = JSON.parse(readFileSync(join(app, 'worker'), 'utf8'));
    assert.ok(vars.includes('PDF_QUEUE_URL') && !vars.includes('DATABASE_URL') && !vars.includes('JWT_SECRET'));
    const marker = join(app, 'down-' + base);
    writeFileSync(marker, '');
    await until(rows => rows.every(row => row.port === base + 1));
    rmSync(marker);
    await until(balanced);
    writeFileSync(join(app, 'exit-' + base), '');
    const old = initial.find(row => row.port === base).pid;
    await until(rows => balanced(rows) && rows.every(row => row.pid !== old));
    try {
      const dropped = await fetch(origin, { method:'POST', body:'synthetic', signal:AbortSignal.timeout(3000) });
      assert.ok(dropped.status >= 500);
    } catch (error) {
      // HAProxy may close an already reused connection after an empty response.
      assert.equal(error.cause?.code, 'UND_ERR_SOCKET');
    }
    assert.equal(readFileSync(join(app, 'writes'), 'utf8'), 'x');
  });
