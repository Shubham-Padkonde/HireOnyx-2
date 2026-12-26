// Optional, single-host profile. The Render entry point never imports it.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { once } from 'node:events';

const backend = fileURLToPath(new URL('../../backend/', import.meta.url));

function number(value, min, max) {
  if (!/^\d{1,5}$/.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error('Invalid replica count or port.');
  }
  return Number(value);
}

export function topology(env) {
  const count = number(env.REPLICAS ?? 2, 2, 8);
  const port = number(env.PROXY_PORT ?? 8080, 1024, 65535);
  const first = number(env.REPLICA_BASE_PORT ?? 18081, 1024, 65536 - count);
  const ports = Array.from({ length: count }, (_, index) => first + index);
  if (ports.includes(port)) throw new Error('Proxy and replica ports must be distinct.');
  return { port, ports };
}

export function proxyConfig({ port, ports }) {
  return `global
  maxconn 512
  hard-stop-after 30s

defaults
  mode http
  retries 0
  timeout connect 2s
  timeout http-request 15s
  timeout http-keep-alive 5s
  timeout client 40s
  timeout server 40s
  timeout check 1s

frontend local
  bind 127.0.0.1:${port}
  http-request del-header Forwarded
  http-request del-header X-Forwarded-Host
  http-request del-header X-Forwarded-Port
  http-request set-header X-Forwarded-For %[src]
  http-request set-header X-Real-IP %[src]
  http-request set-header X-Forwarded-Proto http
  default_backend replicas

backend replicas
  balance roundrobin
  option httpchk GET /api/health
  http-check expect status 200
  default-server check inter 1s fall 1 rise 2
${ports.map((p, i) => '  server api' + (i + 1) + ' 127.0.0.1:' + p).join('\n')}
`;
}

export function proxyEnv(env) {
  return { PATH:env.PATH, ...(env.LD_LIBRARY_PATH && { LD_LIBRARY_PATH:env.LD_LIBRARY_PATH }) };
}

export function profile(env, worker) {
  for (const value of [env.REDIS_URL, env.PDF_QUEUE_URL]) {
    const url = URL.parse(value);
    if (!url || !url.hostname || url.search || url.hash ||
        !(url.protocol === 'rediss:' || (url.protocol === 'redis:' &&
          ['127.0.0.1','[::1]','localhost'].includes(url.hostname)))) {
      throw new Error('Use Redis over TLS or a loopback test instance.');
    }
  }
  if (!/^[a-z0-9-]{3,40}$/.test(env.CACHE_NAMESPACE || '')) {
    throw new Error('Set an environment-specific cache namespace.');
  }
  const key = env.PDF_QUEUE_KEY;
  if (!/^[0-9a-f]{64}$/i.test(key || '') || /^(..)(?:\1)+$/i.test(key) ||
      [env.JWT_SECRET, env.RESUME_ENCRYPTION_KEY, env.RESUME_KEY_BASE64].some(other =>
        other?.toLowerCase() === key.toLowerCase() || other === Buffer.from(key, 'hex').toString('base64'))) {
    throw new Error('Use a separate 32-byte random hex key for the PDF queue.');
  }
  const { port, ports } = topology(env);
  const common = { NODE_ENV:'production', PDF_ISOLATION:'strict', CACHE_NAMESPACE:env.CACHE_NAMESPACE,
    PDF_QUEUE_URL:env.PDF_QUEUE_URL, PDF_QUEUE_KEY:env.PDF_QUEUE_KEY };
  const replicas = ports.map(p => ({
    script:'serve-public.js',
    env:{ ...env, ...common, REPLICA_MODE:'shared', TRUST_PROXY_HOPS:'1', PORT:String(p) },
  }));
  // Never spread the API environment, NODE_OPTIONS or dotenv into this worker.
  if (worker) replicas.push({ script:'scripts/pdf-worker.js', env:{ PATH:env.PATH, ...common } });
  return { port, ports, children:replicas };
}

async function checkAvailable(port) {
  const listener = createServer();
  listener.listen(port, '127.0.0.1');
  await once(listener, 'listening');
  listener.close();
  await once(listener, 'close');
}

async function launch() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--worker')) throw new Error('Unsupported option.');
  const target = profile(process.env, args.includes('--worker'));
  for (const port of [target.port, ...target.ports]) await checkAvailable(port);
  const dir = mkdtempSync(join(tmpdir(), 'hireonyx-proxy-'));
  const file = join(dir, 'haproxy.cfg');
  process.on('exit', () => rmSync(dir, { recursive:true, force:true }));
  writeFileSync(file, proxyConfig(target), { mode:0o600 });
  const options = { env:proxyEnv(process.env), stdio:'inherit' };
  execFileSync('haproxy', ['-c', '-f', file], options);
  const proxy = spawn('haproxy', ['-db', '-f', file], options);
  const workers = new Set();
  const timers = new Set();
  let stopping = false;
  function stop(failed) {
    if (stopping) return;
    stopping = true;
    if (failed) process.exitCode = 1;
    for (const timer of timers) clearTimeout(timer);
    proxy.kill('SIGUSR1'); // stop accepting new requests
    for (const child of workers) child.kill('SIGTERM');
    setTimeout(() => {
      for (const child of workers) child.kill('SIGKILL');
      proxy.kill('SIGKILL');
    }, 32_000).unref();
  }
  proxy.once('error', () => stop(true));
  proxy.once('close', () => stop(true));
  process.on('SIGINT', () => stop(false));
  process.on('SIGTERM', () => stop(false));

  function run({ script, env }, delay = 1000) {
    const started = Date.now();
    const child = spawn(process.execPath, [script], { cwd:backend, env, stdio:'inherit' });
    workers.add(child);
    child.once('error', () => stop(true));
    child.once('close', () => {
      workers.delete(child);
      if (stopping) return;
      if (Date.now() - started > 60_000) delay = 1000;
      console.error('HireOnyx process stopped. Restarting in ' + delay / 1000 + 's.');
      const timer = setTimeout(() => {
        timers.delete(timer);
        run({ script, env }, Math.min(delay * 2, 30_000));
      }, delay);
      timers.add(timer);
    });
  }
  for (const entry of target.children) run(entry);
  console.log('Local proxy on 127.0.0.1:' + target.port + '. Waiting for healthy API replicas.');
}

if (import.meta.main) {
  launch().catch(() => {
    console.error('Scale profile could not start. Check settings, local ports and HAProxy 3.');
    process.exitCode = 1;
  });
}
