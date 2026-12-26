import { pagePath } from './listPages';
import { isRender, renderRequest } from './renderWake';
import { tabHandle } from './sessionTab';

// Keep bearer credentials in this tab's memory only. Remove the previous storage
// key even when no one is logged in after the upgrade.
try {
  sessionStorage.removeItem('hireonyx_token');
} catch {
  // Session storage may be disabled.
}
let token = null;
let adminToken = null;
export const setAdminToken = value => { adminToken = value; };
export const getAdminToken = () => adminToken;
export const getToken = () => token;
export const setToken = value => { if (value !== token) adminToken = null; token = value; };
export const clearToken = () => { token = null; adminToken = null; };

export async function request(path, { method = 'GET', body, auth = true, signal, timeout, pdf = false, handle, idempotencyKey, publicListings = false } = {}) {
  const base = import.meta.env.VITE_BACKEND_URL?.replace(/\/$/, '');
  if (!base) throw new Error('The API address has not been configured.');
  const headers = { Accept: pdf ? 'application/pdf, application/json' : 'application/json' };
  const credential = auth ? getToken() : null;
  if (auth && !credential) throw new Error('Please sign in first.');
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (credential) headers.Authorization = 'Bearer ' + credential;
  const ending = path === '/api/auth/logout' || path === '/api/auth/password';
  const tab = ending ? tabHandle() : handle;
  if (tab) headers['X-HireOnyx-Session'] = tab;
  const privileged = path.startsWith('/api/review/') || path === '/api/admin/lock';
  const elevation = privileged ? getAdminToken() : null;
  if (privileged && !elevation) throw new Error('Unlock admin access to continue.');
  if (elevation) headers['X-Admin-Session'] = elevation;
  const multipart = body instanceof FormData;
  if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
  const render = isRender(base);
  let deadline = AbortSignal.timeout(timeout ?? (render ? 120_000 : 40_000));
  const active = signal ? AbortSignal.any([deadline, signal]) : deadline;
  let res, json, file, transportError, sent = false;
  const send = (requestSignal = active) => {
    // Allow the full cold-start budget before sending credentials, but bound
    // the login itself (including a stalled body after receiving the cookie).
    let sending = requestSignal;
    if (path === '/api/auth/login') {
      active.throwIfAborted();
      // A slow wake-up must not use up the response time for the single POST.
      // Keep any explicit caller deadline and always respect navigation.
      deadline = AbortSignal.timeout(30_000);
      const parent = timeout === undefined ? signal : active;
      sending = parent ? AbortSignal.any([parent, deadline]) : deadline;
    }
    sent = true;
    return fetch(base + path, {
      method, headers, credentials: tab ? 'include' : 'omit', redirect: 'error', cache: 'no-store',
      ...((path === '/api/auth/logout' || path === '/api/admin/lock') && { keepalive: true }),
      signal: sending,
      ...(body !== undefined && { body: multipart ? body : JSON.stringify(body) }),
    });
  };
  try {
    // Explicit short deadlines (logout and admin lock) must revoke immediately.
    res = render && timeout === undefined
      ? await renderRequest(base, {
        read: method === 'GET' && !pdf, signal: active,
        publicListings: publicListings && !auth && !tab,
        // This specific POST is a read-only check of an existing session.
        // It neither rotates credentials nor extends the original deadline.
        resume: path === '/api/auth/resume' && method === 'POST' && Boolean(tab) && body === undefined,
        stillCurrent: () => (!credential || credential === getToken()) && (!elevation || elevation === getAdminToken()),
      }, send)
      : await send();
    if (pdf && res.ok) {
      const blob = await res.blob();
      if (blob.type.split(';')[0] === 'application/pdf' && await blob.slice(0, 5).text() === '%PDF-') {
        file = blob;
      }
    } else {
      json = await res.json();
    }
  } catch (error) {
    if (signal?.aborted || (!sent && error.name === 'AbortError')) throw error;
    if (!sent) throw new Error('Could not connect to HireOnyx. Your request was not sent. Please try again.', { cause: error });
    transportError = new Error(deadline.aborted
      ? 'The request timed out. Check for changes before retrying.'
      : 'Unable to reach HireOnyx. Please try again.', { cause: error });
    // The server may have completed a write even when its reply was lost.
    transportError.outcomeUnknown = method !== 'GET';
    // Even a non-JSON rejection is definitive for login recovery.
    if (path === '/api/auth/login' && res) transportError.status = res.status;
  }
  // Check identity and status even when an intermediary returned an empty or
  // unreadable body. A delayed response must never expire a different session.
  if (elevation && path !== '/api/admin/lock') {
    if (elevation !== getAdminToken()) throw new DOMException('Admin locked', 'AbortError');
    if (json?.code === 'ADMIN_LOCKED') window.dispatchEvent(new Event('hireonyx:admin-expired'));
  }
  if (credential && credential !== getToken() && path !== '/api/auth/logout') throw new DOMException('Session changed', 'AbortError');
  if (credential && credential === getToken() && res?.status === 401) {
    window.dispatchEvent(new Event('hireonyx:expired'));
    throw Object.assign(new Error('Please sign in again.'), { status: 401 });
  }
  if (transportError) throw transportError;
  if (pdf && res.ok) {
    if (!file) throw new Error('The Resume PDF is unavailable.');
    return file;
  }
  if (!res.ok || json?.success !== true) {
    const error = new Error(typeof json?.error === 'string' ? json.error : 'Request failed.');
    error.status = res.status;
    if (typeof json?.code === 'string') error.code = json.code;
    if (res.ok && method !== 'GET' && json?.success !== false) error.outcomeUnknown = true;
    throw error;
  }
  return json;
}

async function login(data, handle, signal) {
  try {
    return await request('/api/auth/login', { method: 'POST', body: data, auth: false, handle, signal });
  } catch (error) {
    if (signal?.aborted || !handle || !error.outcomeUnknown ||
        (error.status !== undefined && error.status !== 200)) throw error;
    // Only this attempt's fresh selector can find its HttpOnly cookie. Check
    // once, without a password, bearer token, retry loop or extended expiry.
    try {
      const result = await request('/api/auth/resume', {
        method: 'POST', auth: false, handle, signal, timeout: 12_000,
      });
      signal?.throwIfAborted();
      if (result.sessionRestorable === true && typeof result.profile?.email === 'string' &&
          result.profile.email.trim().toLowerCase() === data.email.trim().toLowerCase()) return result;
    } catch {
      signal?.throwIfAborted();
    }
    throw new Error('We couldn’t confirm this sign-in. Check your connection and sign in again.', { cause: error });
  }
}

const idPath = id => encodeURIComponent(id);
export const api = {
  auth: {
    signup: (data, handle, signal) => request('/api/auth/signup', { method: 'POST', body: data, auth: false, handle, signal }),
    login,
    resume: (handle, signal) => request('/api/auth/resume', { method: 'POST', auth: false, handle, signal }),
    me: () => request('/api/auth/me'),
    logout: () => request('/api/auth/logout', { method: 'POST', timeout: 5000 }),
  },
  jobs: {
    locations: signal => request('/api/jobs/locations', { auth: false, signal, publicListings: true }),
    list: async (params = {}, signal) => {
      const privateList = params.view !== undefined;
      const filters = new URLSearchParams(params);
      if (/\s/.test((params.search || '').trim())) filters.set('match', 'all');
      const session = getToken();
      const load = () => request((privateList ? '/api/jobs/shortlist?' : '/api/jobs?') + filters,
        { auth: privateList, signal, publicListings: !privateList });
      try {
        return await load();
      } catch (error) {
        // During a rolling deployment an older API rejects this optional
        // parameter. Retry the same listing GET once, preserving all filters.
        if (filters.get('directory') !== 'pages' || error.status !== 400 ||
            error.message !== 'Invalid job filters or page size.') throw error;
        signal?.throwIfAborted();
        if (getToken() !== session) throw new DOMException('Session changed', 'AbortError');
        filters.delete('directory');
        return load();
      }
    },
    saved: (id, signal) => request('/api/jobs/' + idPath(id) + '/saved', { signal }),
    save: (id, enabled) => request('/api/jobs/' + idPath(id) + '/saved', { method: enabled ? 'POST' : 'DELETE' }),
    getOne: id => request('/api/jobs/' + idPath(id), { auth: false }),
    mine: (page, signal) => request(pagePath('/api/jobs/mine', page), { signal }),
    create: (data, idempotencyKey) => request('/api/jobs', { method: 'POST', body: data, idempotencyKey }),
    update: (id, body) => request('/api/jobs/' + idPath(id), { method: 'PATCH', body }),
    applicants: (id, page, signal) => request(pagePath('/api/jobs/' + idPath(id) + '/applicants', page), { signal }),
  },
  applications: {
    create: (data, idempotencyKey) => request('/api/applications', { method: 'POST', body: data, idempotencyKey }),
    mine: (page, signal) => request(pagePath('/api/applications/mine', page), { signal }),
    check: async jobId => {
      const result = await request('/api/applications/check/' + idPath(jobId));
      const { application } = result;
      // Only an explicit null confirms that this candidate has no record.
      if (application !== null && (!application?.id || application.job_id !== jobId)) {
        throw new Error('Could not confirm your application.');
      }
      return result;
    },
    recruiterAll: (page, signal) => request(pagePath('/api/applications/recruiter', page), { signal }),
    summary: (page, signal) => request(pagePath('/api/applications/recruiter?summary=true&dedupe=1', page), { signal }),
    getOne: id => request('/api/applications/' + idPath(id)),
    resume: (id, signal) => request('/api/applications/' + idPath(id) + '/resume', { signal, pdf: true }),
    updateStatus: (id, status, expectedStatus) => request('/api/applications/' + idPath(id), {
      method: 'PATCH', body: { status, expectedStatus },
    }),
  },
};
