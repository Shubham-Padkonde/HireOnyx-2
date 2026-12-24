// Independent of the API process, database, mail provider and npm packages.
// No command line or environment option can change the destination.
const { setTimeout: delay } = require('node:timers/promises');
const renderOrigin = 'https://hireonyx-public.onrender.com';
const publicOrigins = ['https://hireonyx.vellnorth.com', 'https://jobs.vellnorth.com'];
const checks = [
  { path: '/api/health', type: 'application/json', valid(body, now) {
    let result;
    try { result = JSON.parse(body); } catch { return false; }
    const stamp = Date.parse(result?.timestamp);
    return result?.status === 'ok' && Math.abs(stamp - now) <= 60_000 &&
      new Date(stamp).toISOString() === result.timestamp;
  } },
  { path: '/login', type: 'text/html', valid(body) {
    // Verify the local Vite entry point without fetching or running scripts.
    return body.includes('<title>HireOnyx') && body.includes('<div id="root"></div>') &&
      !/<base\b/i.test(body) &&
      /<script type="module" crossorigin src="\/assets\/index-[\w-]{8,}\.js"><\/script>/.test(body);
  } },
];

async function probe(origin, check, fetchImpl, now, timeout) {
  try {
    const response = await fetchImpl(origin + check.path, {
      method: 'GET', credentials: 'omit', redirect: 'manual', cache: 'no-store',
      headers: { Accept: check.type }, signal: AbortSignal.timeout(timeout),
    });
    const status = response.status;
    if (status !== 200) {
      await response.body?.cancel();
      // Select a pinned origin only on Render's exact login redirect.
      if (origin === renderOrigin && check.path === '/login' && status === 302) {
        const location = response.headers.get('location');
        const target = publicOrigins.find(candidate => location === candidate + '/login');
        if (target) return { cutover: target };
      }
      return { reason: 'HTTP ' + status, retry: [408, 500, 502, 503, 504].includes(status) };
    }
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (type !== check.type) {
      await response.body?.cancel();
      return { reason: 'unexpected content type', retry: true };
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 64 * 1024) return { reason: 'response exceeds 64 KiB', retry: false };
      chunks.push(chunk);
    }
    if (!check.valid(Buffer.concat(chunks).toString('utf8'), now())) {
      return { reason: 'unexpected or stale content', retry: true };
    }
    return null;
  } catch {
    // Never log returned text, headers, addresses or provider diagnostics.
    return { reason: 'connection failed or timed out', retry: true };
  }
}

async function checkUptime({ fetchImpl = fetch, now = Date.now, sleep = delay } = {}) {
  const deadline = now() + 120_000;
  let origin = renderOrigin;
  let problem;
  for (let attempt = 1; attempt <= 7; attempt++) {
    let ready = true;
    const pending = [...checks];
    while (pending.length) {
      const check = pending.shift();
      const remaining = deadline - now();
      const result = remaining > 0 && await probe(origin, check, fetchImpl, now, Math.min(15_000, remaining));
      if (remaining <= 0 || now() > deadline) return { ok: false, message: origin + check.path + ' failed (deadline exceeded)' };
      if (!result) continue;
      if (result.cutover) {
        // Recheck both pages on the new origin and stay there for retries.
        origin = result.cutover;
        pending.push(...checks);
        continue;
      }
      problem = origin + check.path + ' failed (' + result.reason + ')';
      if (!result.retry) return { ok: false, message: problem };
      ready = false;
      break;
    }
    if (ready) return { ok: true, message: origin + ' health and login HTML passed on attempt ' + attempt };
    if (attempt === 7 || now() + 15_000 >= deadline) break;
    await sleep(15_000);
  }
  return { ok: false, message: problem };
}

if (require.main === module) {
  checkUptime().then(({ ok, message }) => {
    console.log(message);
    if (!ok) process.exitCode = 1;
  }).catch(() => {
    console.error('Availability check could not run.');
    process.exitCode = 1;
  });
}

module.exports = { checkUptime };
