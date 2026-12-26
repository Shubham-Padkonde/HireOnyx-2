import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';

const chrome = process.env.CHROME_PATH ||
  ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
const worker = readFileSync(new URL('../backend/src/services/publicStartup.js', import.meta.url));

test('a returning visitor recovers the same search without caching, credentials or write retries', async t => {
  let ready = false;
  const requests = [];
  const server = createServer((req, res) => {
    const { url, method, headers } = req;
    requests.push({ method, url, cookie: headers.cookie, referer: headers.referer });
    res.setHeader('Cache-Control', 'no-store');
    if (url === '/hireonyx-startup.js') {
      res.setHeader('Content-Type', 'application/javascript');
      res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'");
      return res.end(worker);
    }
    if (url === '/api/health') {
      ready = true;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ status: 'ok' }));
    }
    res.setHeader('Content-Type', 'text/html');
    if (url === '/' || (ready && url === '/jobs?location=Pune' && method === 'GET')) {
      return res.end('<h1>Ready</h1>');
    }
    res.statusCode = 502;
    res.end('<h1>Gateway error</h1>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
  await page.goto(origin);
  await page.context().addCookies([{ url: origin, name: 'test', value: 'fictional', httpOnly: true }]);
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/hireonyx-startup.js', { updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
  });
  const search = origin + '/jobs?location=Pune';
  const response = await page.goto(search);
  assert.equal(response.status(), 503);
  assert.equal(response.headers()['cache-control'], 'no-store');
  await page.getByRole('heading', { name: 'Connecting to the job board' }).waitFor();
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
  await page.getByRole('heading', { name: 'Ready' }).waitFor({ timeout: 12000 });
  assert.equal(page.url(), search);
  assert.equal(requests.filter(req => req.url === '/jobs?location=Pune').length, 2);
  const health = requests.filter(req => req.url === '/api/health');
  assert.equal(health.length, 1);
  assert.equal(health[0].cookie, undefined);
  assert.equal(health[0].referer, undefined);
  assert.deepEqual(await page.evaluate(() => caches.keys()), []);
  for (const route of ['/api/jobs', '/jobs', '/api/applications']) {
    const status = await page.evaluate(async path => (await fetch(path, { method: 'POST' })).status, route);
    assert.equal(status, 502);
    assert.equal(requests.filter(req => req.url === route && req.method === 'POST').length, 1);
  }
  for (const route of ['/login', '/admin/jobs', '/api/jobs']) {
    const res = await page.goto(origin + route);
    assert.equal(res.status(), 502);
    assert.equal(res.fromServiceWorker(), false);
  }
});
