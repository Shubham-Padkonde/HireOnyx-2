// Render Free can answer a cold request with an HTML interstitial, a gateway
// error, or a CORS network error before our server has even received it.
export function isRender(base) {
  try {
    const { protocol, hostname } = new URL(base);
    return protocol === 'https:' && (hostname.endsWith('.onrender.com') ||
      hostname === 'hireonyx.vellnorth.com' || hostname === 'jobs.vellnorth.com');
  } catch {
    return false;
  }
}

const listeners = new Set();
const pending = new Map();
const lastReady = new Map();
let slowRequests = 0;

export function subscribeToStartup(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isStarting() { return slowRequests > 0; }

function changeCount(by) {
  slowRequests += by;
  listeners.forEach(notify => notify());
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

function transient(response) {
  return [502, 503, 504].includes(response.status) ||
    (response.ok && /^text\/html\b/i.test(response.headers?.get('content-type') || ''));
}

const options = { credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' };

async function probe(base, signal) {
  // No credentials, application data, query strings or periodic keep-alive.
  for (let i = 0; i < 14; i++) {
    if (i) await pause(Math.min(1000 * 2 ** i, 8000), signal);
    signal.throwIfAborted();
    if (navigator.onLine === false) break;
    try {
      const response = await fetch(base + '/api/health', {
        ...options, headers: { Accept: 'application/json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      });
      if (transient(response)) {
        await response.body?.cancel();
        continue;
      }
      if (!response.ok) break;
      if ((await response.json())?.status !== 'ok') break;
      lastReady.set(base, Date.now());
      return;
    } catch {
      signal.throwIfAborted();
    }
  }
  throw new Error('HireOnyx is unavailable. Check your connection and try again shortly.');
}

// Share only the readiness check, never a user's request, signal, or reply.
// The final caller leaving cancels both the network request and its backoff.
async function waitForServer(base, signal) {
  signal.throwIfAborted();
  let entry = pending.get(base);
  if (!entry) {
    const controller = new AbortController();
    entry = { controller, users: 0, promise: probe(base, controller.signal) };
    pending.set(base, entry);
  }
  entry.users++;
  const cancelled = Promise.withResolvers();
  const cancel = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await Promise.race([entry.promise, cancelled.promise]);
  } finally {
    signal.removeEventListener('abort', cancel);
    if (--entry.users === 0) {
      pending.delete(base);
      entry.controller.abort();
    }
  }
}

// A stalled gateway must leave time for readiness and the one allowed retry.
// Stop the short timer as soon as headers arrive. The original deadline still
// covers the response body, any backoff, and the retry.
async function firstListingRead(send, signal) {
  const stalled = new AbortController();
  const timer = setTimeout(() => {
    stalled.abort(new DOMException('No response from the job board.', 'TimeoutError'));
  }, 15_000);
  try {
    return await send(AbortSignal.any([signal, stalled.signal]));
  } finally {
    clearTimeout(timer);
  }
}

export async function renderRequest(base, { read, publicListings = false, resume = false, signal, stillCurrent }, send) {
  const canRetry = read || resume;
  let visible = false;
  const notice = setTimeout(() => { visible = true; changeCount(1); }, 3000);
  const readyAt = lastReady.get(base);
  const cold = !readyAt || Date.now() - readyAt >= 10 * 60_000 || Date.now() < readyAt;
  const initialPage = window.location.href;
  // A frozen tab can reappear with the same URL and a new session.
  const leaving = new AbortController();
  const cancel = () => leaving.abort();
  window.addEventListener('pagehide', cancel, { once: true });
  const waitSignal = AbortSignal.any([signal, leaving.signal]);
  try {
    // A first public read can double as the readiness check. Even though
    // resume is read-only, wait for readiness before sending its cookie.
    // Writes and downloads are sent at most once.
    if (pending.has(base) || (!read && cold)) await waitForServer(base, waitSignal);
    for (let attempt = 0; ; attempt++) {
      waitSignal.throwIfAborted();
      if (!stillCurrent() || (!read && initialPage !== window.location.href)) {
        throw new DOMException('The page or session changed.', 'AbortError');
      }
      let response;
      try {
        if (read && publicListings) {
          response = attempt === 0 ? await firstListingRead(send, waitSignal) : await send(waitSignal);
        } else {
          response = await send();
        }
      } catch (error) {
        lastReady.delete(base);
        if (!canRetry || attempt || signal.aborted || navigator.onLine === false || error.name === 'AbortError') throw error;
      }
      if (response && !transient(response)) {
        if (response.ok) lastReady.set(base, Date.now());
        return response;
      }
      lastReady.delete(base);
      if (!canRetry || attempt) return response;
      await response?.body?.cancel();
      // The API asks for two seconds on startup. Its health check may be
      // ready before a database-backed search, and cross-origin responses
      // can hide Retry-After. Never immediately repeat that same search.
      if (read && publicListings && response?.status === 503 &&
          /^application\/json\b/i.test(response.headers?.get('content-type') || '')) {
        await pause(2000, waitSignal);
      }
      await waitForServer(base, waitSignal);
    }
  } finally {
    window.removeEventListener('pagehide', cancel);
    clearTimeout(notice);
    if (visible) changeCount(-1);
  }
}
