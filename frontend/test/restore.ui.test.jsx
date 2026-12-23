import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import Login from '../src/pages/Login';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AuthProvider from '../src/context/AuthProvider';
import { useAuth } from '../src/context/AuthContext';
import { clearToken, getAdminToken, getToken, request } from '../src/lib/api';

const reply = (status = 200) => Response.json(status === 200
  ? { success: true, profile: { id: 'user', role: 'seeker' }, token: 'memory-only', expiresIn: 51, sessionRestorable: true }
  : { success: false, error: 'Unavailable' }, { status });
const slot = '1'.repeat(64);

function Example() {
  const { login, logout, profile, restoreFailed } = useAuth();
  return profile ? <button onClick={logout}>Sign out</button> : <>
    {restoreFailed && <span>Session unavailable</span>}
    <button onClick={() => login('a@example.test', 'sample')}>Sign in</button>
  </>;
}

const view = () => render(<StrictMode><AuthProvider><Example /></AuthProvider></StrictMode>);

function Page() {
  const { pathname, search } = useLocation();
  return <span>{pathname + search}</span>;
}

function signIn(from) {
  render(<StrictMode><MemoryRouter initialEntries={[{ pathname: '/login', state: { from } }]}>
    <AuthProvider><Routes>
      <Route path="/login" element={<Login />} />
      <Route path="*" element={<Page />} />
    </Routes></AuthProvider>
  </MemoryRouter></StrictMode>);
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'example@example.test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'fictional sign-in phrase' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

beforeEach(() => {
  vi.stubEnv('VITE_BACKEND_URL', 'https://careers.hireonyx.example');
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  cleanup();
  clearToken();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('leaving for password recovery prevents a late login response from creating a session', async () => {
  const pending = Promise.withResolvers();
  fetch.mockReturnValueOnce(pending.promise);
  signIn('/dashboard');
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByText('Forgot password?'));
  await screen.findByText('/forgot-password');
  // Even if the transport ignores abort and delivers a complete reply.
  await act(async () => pending.resolve(reply()));
  expect(getToken()).toBeNull();
  expect(sessionStorage.getItem('hx-tab')).toBeNull();
  expect(screen.getByText('/forgot-password')).toBeTruthy();
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
});

test('a completed login returns to the requested job search once', async () => {
  fetch.mockResolvedValueOnce(reply());
  signIn('/jobs?q=React&location=Pune');
  await screen.findByText('/jobs?q=React&location=Pune');
  expect(fetch).toHaveBeenCalledOnce();
  expect(getToken()).toBe('memory-only');
});

const resumeReply = (email = 'Example@example.test') => Response.json({
  success: true, profile: { id: 'user', role: 'seeker', email },
  token: 'confirmed', expiresIn: 35, sessionRestorable: true,
});

test('a stalled sign-in checks only its own session without replaying a password', async () => {
  vi.stubEnv('VITE_BACKEND_URL', 'https://lost-login.onrender.com');
  const controller = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => ms === 30_000 ? controller.signal : timeout(ms));
  fetch.mockResolvedValueOnce(Response.json({ status: 'ok' }))
    .mockImplementationOnce((_, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }))
    .mockResolvedValueOnce(resumeReply());
  signIn('/jobs?view=saved');
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  controller.abort(new DOMException('Request timed out', 'TimeoutError'));
  await screen.findByText('/jobs?view=saved');
  expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    '/api/health', '/api/auth/login', '/api/auth/resume',
  ]);
  const [, original, check] = fetch.mock.calls.map(([, options]) => options);
  expect(check.body).toBeUndefined();
  expect(check.headers.Authorization).toBeUndefined();
  expect(check.headers['X-HireOnyx-Session']).toBe(original.headers['X-HireOnyx-Session']);
  expect(sessionStorage.getItem('hx-tab')).toBe(original.headers['X-HireOnyx-Session']);
  expect(getToken()).toBe('confirmed');
});

test.each([401, 429, 503])('an unreadable login rejection (%s) never triggers recovery', async status => {
  fetch.mockResolvedValueOnce(new Response(null, { status }));
  signIn('/dashboard');
  await screen.findByRole('alert');
  expect(fetch).toHaveBeenCalledOnce();
  expect(getToken()).toBeNull();
});

test.each(['missing', 'different account', 'unavailable'])('an interrupted login stays signed out when recovery is %s', async reason => {
  fetch.mockResolvedValueOnce(new Response(null))
    .mockResolvedValueOnce(reason === 'different account' ? resumeReply('other@example.test') : reply(reason === 'missing' ? 401 : 503));
  signIn('/dashboard');
  expect((await screen.findByRole('alert')).textContent).toContain('sign in again');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(getToken()).toBeNull();
  expect(sessionStorage.getItem('hx-tab')).toBeNull();
});

test('leaving sign-in also cancels its read-only recovery check', async () => {
  const pending = Promise.withResolvers();
  fetch.mockRejectedValueOnce(new TypeError('connection lost')).mockReturnValueOnce(pending.promise);
  signIn('/dashboard');
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByText('Forgot password?'));
  await screen.findByText('/forgot-password');
  await act(async () => pending.resolve(resumeReply()));
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  expect(getToken()).toBeNull();
  expect(sessionStorage.getItem('hx-tab')).toBeNull();
});

test('login saves only the selector, resume waits before routing, logout clears the selector even offline', async () => {
  const pending = Promise.withResolvers();
  fetch.mockResolvedValueOnce(reply()).mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(Response.json({ success: true })).mockRejectedValueOnce(new TypeError('offline'));
  const original = view();
  fireEvent.click(screen.getByText('Sign in'));
  await screen.findByText('Sign out');
  const handle = sessionStorage.getItem('hx-tab');
  expect(handle).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify([localStorage, sessionStorage])).not.toContain('memory-only');
  expect(fetch.mock.calls[0][1].headers['X-HireOnyx-Session']).toBe(handle);
  original.unmount();
  clearToken();
  view();
  expect(screen.queryByRole('button')).toBeNull();
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls[1][0]).toMatch(/\/auth\/resume$/);
  expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'POST', credentials: 'include',
    headers: { 'X-HireOnyx-Session': handle } });
  expect(fetch.mock.calls[1][1].headers.Authorization).toBeUndefined();
  pending.resolve(reply());
  await screen.findByText('Sign out');
  expect(getAdminToken()).toBeNull();
  await request('/api/auth/me');
  expect(fetch.mock.calls[2][1].credentials).toBe('omit');
  expect(fetch.mock.calls[2][1].headers['X-HireOnyx-Session']).toBeUndefined();
  fireEvent.click(screen.getByText('Sign out'));
  expect(sessionStorage.getItem('hx-tab')).toBeNull();
  expect(fetch.mock.calls[3][1]).toMatchObject({ keepalive: true, headers: { 'X-HireOnyx-Session': handle } });
  expect(getToken()).toBeNull();
});

test.each([401, 403])('an invalid session (%s) returns to guest access without a retry loop', async status => {
  sessionStorage.setItem('hx-tab', slot);
  fetch.mockResolvedValueOnce(reply(status));
  view();
  await screen.findByText('Sign in');
  expect(screen.getByText('Session unavailable')).toBeTruthy();
  expect(sessionStorage.getItem('hx-tab')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('a same-account sign-out clears the open view without resending logout or broadcasting credentials', async () => {
  const channels = [];
  vi.stubGlobal('BroadcastChannel', class {
    constructor(name) {
      this.name = name;
      this.postMessage = vi.fn();
      this.close = vi.fn();
      channels.push(this);
    }
  });
  sessionStorage.setItem('hx-tab', slot);
  fetch.mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(Response.json({ success: true }));
  view();
  await screen.findByText('Sign out');
  const channel = channels.at(-1);
  expect(channel.name).toBe('hireonyx:signout:user');
  act(() => channel.onmessage({ data: 'signed-out' }));
  await screen.findByText('Sign in');
  expect(getToken()).toBeNull();
  expect(channel.close).toHaveBeenCalledOnce();
  expect(channel.postMessage).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Sign in'));
  fireEvent.click(await screen.findByText('Sign out'));
  expect(channels.at(-1).postMessage.mock.calls).toEqual([['signed-out']]);
});

test('a transient failure does not sign out or display protected content and a user can retry', async () => {
  sessionStorage.setItem('hx-tab', slot);
  fetch.mockResolvedValueOnce(reply(503)).mockResolvedValueOnce(reply());
  view();
  const retry = await screen.findByText('Try again');
  expect(screen.queryByText(/^Sign (in|out)$/)).toBeNull();
  expect(sessionStorage.getItem('hx-tab')).toBe(slot);
  fireEvent.click(retry);
  await screen.findByText('Sign out');
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('history restoration checks the server again and never restores the frozen view', async () => {
  sessionStorage.setItem('hx-tab', slot);
  fetch.mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply(401));
  view();
  await screen.findByText('Sign out');
  act(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  expect(getToken()).toBeNull();
  expect(screen.queryByText('Sign out')).toBeNull();
  act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await screen.findByText('Sign in');
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('a delayed session check cannot revive a sign-in forgotten in this tab', async () => {
  sessionStorage.setItem('hx-tab', slot);
  const pending = Promise.withResolvers();
  fetch.mockReturnValueOnce(pending.promise);
  view();
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  sessionStorage.removeItem('hx-tab');
  pending.resolve(reply());
  await screen.findByText('Sign in');
  expect(getToken()).toBeNull();
});
