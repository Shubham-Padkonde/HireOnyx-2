import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, request, clearToken, setToken, setAdminToken } from './api';
import { isRender, isStarting, subscribeToStartup } from './renderWake';

let base;
let next = 0;
const json = (data, status = 200) => Response.json(data, { status });
const ok = () => json({ success: true, jobs: [] });
const ready = () => json({ status: 'ok' });
const gateway = (status = 502) => new Response('<h1>Starting</h1>', { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const read = signal => request('/api/jobs', { auth: false, signal });

beforeEach(() => {
  vi.useFakeTimers();
  base = 'https://test-' + ++next + '.onrender.com';
  vi.stubEnv('VITE_BACKEND_URL', base);
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  clearToken();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  expect(isStarting()).toBe(false);
});

test.each(['jobs.vellnorth.com', 'hireonyx.vellnorth.com'])('%s wakes its own API before a cold sign-in', async host => {
  base = 'https://' + host;
  vi.stubEnv('VITE_BACKEND_URL', base);
  expect(isRender(base)).toBe(true);
  expect(isRender('http://' + host)).toBe(false);
  expect(isRender(base + '.example.org')).toBe(false);
  expect(isRender('https://other.vellnorth.com')).toBe(false);
  fetch.mockResolvedValueOnce(ready()).mockResolvedValueOnce(ok());
  await request('/api/auth/login', { method: 'POST', auth: false, body: {} });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([base + '/api/health', base + '/api/auth/login']);
});

test('gateway, loading page and starting API recover under one deadline with a slow-service notice', async () => {
  const notices = [];
  const release = subscribeToStartup(() => notices.push(isStarting()));
  fetch.mockResolvedValueOnce(gateway()).mockResolvedValueOnce(gateway(200))
    .mockResolvedValueOnce(json({ status: 'starting' }, 503)).mockResolvedValueOnce(ready()).mockResolvedValueOnce(ok());
  const result = read();
  await vi.advanceTimersByTimeAsync(3100);
  expect(isStarting()).toBe(true);
  await vi.advanceTimersByTimeAsync(3000);
  await expect(result).resolves.toMatchObject({ jobs: [] });
  expect(notices).toEqual([true, false]);
  release();
  expect(fetch.mock.calls.map(([url]) => url.slice(base.length))).toEqual([
    '/api/jobs', '/api/health', '/api/health', '/api/health', '/api/jobs',
  ]);
  await vi.advanceTimersByTimeAsync(900_000);
  expect(fetch).toHaveBeenCalledTimes(5);
});

test('multiple callers share only public readiness, and cancelling one does not cancel the other', async () => {
  const one = new AbortController();
  const hold = Promise.withResolvers();
  fetch.mockRejectedValueOnce(new TypeError('network')).mockReturnValueOnce(hold.promise).mockResolvedValueOnce(ok());
  const first = read(one.signal);
  await vi.advanceTimersByTimeAsync(0);
  const second = read();
  one.abort();
  await expect(first).rejects.toHaveProperty('name', 'AbortError');
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(false);
  hold.resolve(ready());
  await expect(second).resolves.toMatchObject({ success: true });
  expect(fetch).toHaveBeenCalledTimes(3);
});

test('the last cancellation ends backoff without another request', async () => {
  const abort = new AbortController();
  fetch.mockImplementation(async () => gateway());
  const result = read(abort.signal);
  await vi.advanceTimersByTimeAsync(1000);
  abort.abort();
  await expect(result).rejects.toHaveProperty('name', 'AbortError');
  await vi.advanceTimersByTimeAsync(100_000);
  expect(fetch).toHaveBeenCalledTimes(2);
});

function stalledRead(url, { signal }) {
  return new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

test.each([
  ['/api/jobs?location=Pune', signal => api.jobs.list({ location: 'Pune' }, signal)],
  ['/api/jobs/locations', signal => api.jobs.locations(signal)],
])('a stalled public %s leaves time to wake and retry with the original query', async (path, start) => {
  fetch.mockImplementationOnce(stalledRead).mockResolvedValueOnce(ready()).mockResolvedValueOnce(ok());
  const result = start();
  await vi.advanceTimersByTimeAsync(14_999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(result).resolves.toHaveProperty('success', true);
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  expect(fetch.mock.calls[2][1].signal.aborted).toBe(false);
  expect(fetch.mock.calls.map(([url]) => url.slice(base.length))).toEqual([path, '/api/health', path]);
});

test('a new search cancels a stalled read before any readiness probe or replay', async () => {
  const controller = new AbortController();
  fetch.mockImplementationOnce(stalledRead);
  const result = api.jobs.list({ location: 'Pune' }, controller.signal);
  controller.abort();
  await expect(result).rejects.toHaveProperty('name', 'AbortError');
  await vi.advanceTimersByTimeAsync(120_000);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('a public listing waits out an API 503 even if CORS hides Retry-After', async () => {
  fetch.mockResolvedValueOnce(json({ status: 'starting' }, 503)).mockResolvedValueOnce(ready()).mockResolvedValueOnce(ok());
  const result = api.jobs.list({ limit: 6 });
  await vi.advanceTimersByTimeAsync(1999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(result).resolves.toHaveProperty('success', true);
  expect(fetch.mock.calls.map(([url]) => url.slice(base.length))).toEqual([
    '/api/jobs?limit=6', '/api/health', '/api/jobs?limit=6',
  ]);
});

test('cancelling during a database wake-up stops the pending search', async () => {
  const controller = new AbortController();
  fetch.mockResolvedValueOnce(json({ success: false }, 503));
  const result = api.jobs.list({}, controller.signal);
  await vi.advanceTimersByTimeAsync(1000);
  controller.abort();
  await expect(result).rejects.toHaveProperty('name', 'AbortError');
  await vi.advanceTimersByTimeAsync(120_000);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('a generic server error remains visible without retrying', async () => {
  fetch.mockResolvedValueOnce(json({ success: false, error: 'Unable to complete the request.' }, 500));
  await expect(api.jobs.list()).rejects.toHaveProperty('status', 500);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('the public listing timer never shortens a private shortlist request', async () => {
  setToken('example');
  const pending = Promise.withResolvers();
  fetch.mockReturnValueOnce(pending.promise);
  const result = api.jobs.list({ view: 'saved' });
  await vi.advanceTimersByTimeAsync(16_000);
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(false);
  pending.resolve(ok());
  await expect(result).resolves.toHaveProperty('success', true);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('no credentials or PDF go to the probe and a failed write is never replayed', async () => {
  setToken('sample');
  const data = new FormData();
  data.append('resume', new Blob(['sample']));
  fetch.mockResolvedValueOnce(ready()).mockResolvedValueOnce(gateway());
  await expect(request('/api/applications', { method: 'POST', body: data })).rejects.toHaveProperty('outcomeUnknown', true);
  expect(fetch.mock.calls[0]).toEqual([base + '/api/health', expect.objectContaining({
    credentials: 'omit', headers: { Accept: 'application/json' }, referrerPolicy: 'no-referrer',
  })]);
  expect(fetch.mock.calls[0][1].body).toBeUndefined();
  expect(fetch.mock.calls[1][1].body).toBe(data);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('a cold request with a session change or a locked admin never sends the private operation', async () => {
  setToken('example');
  setAdminToken('initial');
  const hold = Promise.withResolvers();
  fetch.mockReturnValueOnce(hold.promise);
  const result = request('/api/review/jobs/id', { method: 'PATCH', body: {} });
  setAdminToken(null);
  hold.resolve(ready());
  await expect(result).rejects.toHaveProperty('name', 'AbortError');
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('health traffic is bounded and failed readiness does not send the sign-in form', async () => {
  fetch.mockImplementation(async () => gateway(504));
  const result = expect(request('/api/auth/login', { method: 'POST', auth: false, body: {} }))
    .rejects.toThrow('Your request was not sent');
  await vi.advanceTimersByTimeAsync(122_000);
  await result;
  expect(fetch).toHaveBeenCalledTimes(14);
  expect(fetch.mock.calls.every(([url]) => url === base + '/api/health')).toBe(true);
});

test('a login sent just before the readiness deadline has its own response window', async () => {
  const wake = new AbortController();
  const reply = new AbortController();
  const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    if (ms === 120_000) return wake.signal;
    if (ms === 30_000) return reply.signal;
    return nativeTimeout(ms);
  });
  const body = Promise.withResolvers();
  fetch.mockResolvedValueOnce(ready()).mockReturnValueOnce(body.promise);
  const result = request('/api/auth/login', { method: 'POST', auth: false, body: {} });
  await vi.advanceTimersByTimeAsync(0);
  expect(fetch.mock.calls.map(([url]) => url.slice(base.length))).toEqual(['/api/health', '/api/auth/login']);
  const login = fetch.mock.calls[1][1];
  wake.abort();
  expect(login.signal.aborted).toBe(false);
  reply.abort();
  expect(login.signal.aborted).toBe(true);
  body.reject(new DOMException('Timed out', 'TimeoutError'));
  await expect(result).rejects.toMatchObject({ outcomeUnknown: true, message: expect.stringContaining('timed out') });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('a warm API requires no extra check until a period of inactivity', async () => {
  fetch.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok()).mockResolvedValueOnce(ready()).mockResolvedValueOnce(ok());
  await read();
  const send = () => request('/api/auth/forgot-password', { method: 'POST', auth: false, body: {} });
  await send();
  expect(fetch).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(15 * 60_000);
  await send();
  expect(fetch.mock.calls[2][0]).toBe(base + '/api/health');
  expect(fetch).toHaveBeenCalledTimes(4);
});

test.each([401,403,404,409,429])('does not retry HTTP %i', async status => {
  fetch.mockResolvedValueOnce(json({ success: false, error: 'Rejected.' }, status));
  await expect(read()).rejects.toHaveProperty('status', status);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('leaving during wake-up cancels even an unsigned form submission', async () => {
  const hold = Promise.withResolvers();
  fetch.mockReturnValueOnce(hold.promise);
  const result = request('/api/auth/login', { method: 'POST', auth: false, body: {} });
  window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  await expect(result).rejects.toHaveProperty('name', 'AbortError');
  hold.resolve(ready());
  await vi.advanceTimersByTimeAsync(1000);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('a repeated gateway failure ends after one read retry', async () => {
  fetch.mockResolvedValueOnce(gateway(503)).mockResolvedValueOnce(ready()).mockResolvedValueOnce(gateway());
  await expect(read()).rejects.toThrow('Unable to reach HireOnyx');
  expect(fetch).toHaveBeenCalledTimes(3);
});

test('a sign-out after inactivity is immediate and never waits for health', async () => {
  setToken('example');
  fetch.mockResolvedValueOnce(ok());
  await request('/api/auth/logout', { method: 'POST', timeout: 5000 });
  expect(fetch.mock.calls.map(call => call[0])).toEqual([base + '/api/auth/logout']);
});

test('resume waits for readiness and recovers once if Render replaces an instance mid-check', async () => {
  const handle = '7'.repeat(64);
  fetch.mockResolvedValueOnce(ready()).mockResolvedValueOnce(gateway(503))
    .mockResolvedValueOnce(ready()).mockResolvedValueOnce(ok());
  await request('/api/auth/resume', { method: 'POST', handle, auth: false });
  expect(fetch.mock.calls.map(([url]) => url.slice(base.length))).toEqual([
    '/api/health', '/api/auth/resume', '/api/health', '/api/auth/resume',
  ]);
  for (const [, options] of fetch.mock.calls) {
    if (options.method === 'POST') {
      expect(options.credentials).toBe('include');
      expect(options.headers['X-HireOnyx-Session']).toBe(handle);
      expect(options.body).toBeUndefined();
    } else {
      expect(options.credentials).toBe('omit');
      expect(options.headers['X-HireOnyx-Session']).toBeUndefined();
    }
  }
});

test.each([401, 403, 429])('resume never retries a refusal (%i)', async status => {
  fetch.mockResolvedValueOnce(ready()).mockResolvedValueOnce(json({ success: false }, status));
  await expect(request('/api/auth/resume', { method: 'POST', handle: '8'.repeat(64), auth: false }))
    .rejects.toHaveProperty('status', status);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('the overall deadline still cancels the public body after the header timer ends', async () => {
  const overall = new AbortController();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(overall.signal);
  const reading = Promise.withResolvers();
  fetch.mockImplementationOnce(async (url, { signal }) => ({
    ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }),
    json: () => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      reading.resolve(signal);
    }),
  }));
  const result = api.jobs.locations();
  const signal = await reading.promise;
  expect(AbortSignal.timeout).toHaveBeenCalledWith(120_000);
  await vi.advanceTimersByTimeAsync(16_000);
  expect(signal.aborted).toBe(false);
  overall.abort(new DOMException('Timed out', 'TimeoutError'));
  await expect(result).rejects.toThrow(/request timed out/i);
  expect(signal.aborted).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
});
