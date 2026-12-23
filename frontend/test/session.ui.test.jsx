import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from 'react-hot-toast';
import { MemoryRouter } from 'react-router-dom';
import AuthProvider from '../src/context/AuthProvider';
import { useAuth } from '../src/context/AuthContext';
import { ThemeContext } from '../src/context/ThemeContext';
import Navbar from '../src/components/layout/Navbar';
import { api, clearToken, getToken, getAdminToken, request, setToken, setAdminToken } from '../src/lib/api';
import Home from '../src/pages/Home';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  vi.stubEnv('VITE_BACKEND_URL', 'https://demo.example.test');
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  cleanup();
  clearToken();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function Account() {
  const { login, logout, profile } = useAuth();
  return profile
    ? <button onClick={logout}>Sign out</button>
    : <button onClick={() => login('demo@example.test', 'fictional password')}>Sign in</button>;
}

test('a failed revocation warns the user and still clears local identity immediately', async () => {
  const user = userEvent.setup();
  fetch.mockResolvedValueOnce(json({ success: true, token: 'first', profile: { id: 'demo' }, expiresIn: 3600 }))
    .mockResolvedValueOnce(json({ success: false }, 500));
  render(<AuthProvider><Account /><Toaster /></AuthProvider>);
  await user.click(screen.getByText('Sign in'));
  expect(getToken()).toBe('first');
  expect(sessionStorage.getItem('hireonyx_token')).toBeNull();
  await user.click(screen.getByText('Sign out'));
  expect(getToken()).toBeNull();
  expect(screen.getByText('Sign in')).toBeTruthy();
  expect(await screen.findByText(/Server sign-out could not be confirmed/)).toBeTruthy();
  expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer first');
});

test('responses from an earlier session can neither deliver data nor expire the active user', async () => {
  const expired = vi.fn();
  window.addEventListener('hireonyx:expired', expired);
  try {
    for (const status of [200, 401]) {
      const pending = Promise.withResolvers();
      fetch.mockReturnValueOnce(pending.promise);
      setToken('first');
      const old = request('/api/auth/me');
      setToken('second');
      pending.resolve(json({ success: true, profile: { id: 'old' } }, status));
      await expect(old).rejects.toHaveProperty('name', 'AbortError');
      expect(expired).not.toHaveBeenCalled();
      expect(getToken()).toBe('second');
    }
  } finally { window.removeEventListener('hireonyx:expired', expired); }
});

test('the invited home page links to open jobs and distinguishes a failed list from an empty list', async () => {
  vi.stubEnv('VITE_STAGING_ACCESS', 'true');
  const user = userEvent.setup();
  fetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(json({ success: true, jobs: [] }));
  render(<MemoryRouter><AuthProvider><Home /></AuthProvider></MemoryRouter>);
  await screen.findByRole('alert');
  expect(screen.queryByText(/No open listings/)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText(/No open listings/);
  const guide = screen.getByRole('button', { name: /Compare your skills/ });
  expect(screen.getByText(/Only you see the comparison/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Browse open roles' }).getAttribute('href')).toBe('/jobs');
  await user.click(guide);
  expect(screen.queryByRole('link', { name: 'Browse open roles' })).toBeNull();
  await user.click(guide);
  expect(screen.getByRole('link', { name: 'Browse open roles' })).toBeTruthy();
  expect(screen.queryByText(/verified employers|active scanning|24 hours/i)).toBeNull();
});

test.each([
  ['true', '/login'],
  ['false', '/signup'],
])('the header and skills guide match the invited access setting (%s)', async (staging, recruiterLink) => {
  vi.stubEnv('VITE_STAGING_ACCESS', staging);
  fetch.mockResolvedValueOnce(json({ success: true, jobs: [] }));
  render(
    <MemoryRouter>
      <AuthProvider>
        <ThemeContext.Provider value={{ dark: false, toggle: vi.fn() }}><Navbar /></ThemeContext.Provider>
        <Home />
      </AuthProvider>
    </MemoryRouter>
  );
  await screen.findByText(/No open listings/);
  expect(screen.getByRole('link', { name: 'Post a job' }).getAttribute('href')).toBe(recruiterLink);
  expect(screen.getByRole('link', { name: 'How data is used' }).getAttribute('href')).toBe('/privacy');
  if (staging === 'true') {
    expect(screen.getByRole('link', { name: 'Staging' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Create account' })).toBeNull();
    expect(screen.getByText(/Invited testers only/)).toBeTruthy();
  } else {
    expect(document.body.textContent).not.toMatch(/\bdemo\b|staging|fictional|test inbox|invited testers|sample frontend job/i);
    expect(screen.getByRole('link', { name: 'Create account' }).getAttribute('href')).toBe('/signup');
    expect(screen.getByText(/Sign in as a candidate and choose a PDF/)).toBeTruthy();
  }
  expect(screen.getByRole('link', { name: 'Browse open roles' }).getAttribute('href')).toBe('/jobs');
  expect(screen.queryByText(/Interactive example|Try a skill match|React and CSS|50%/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'CSS' })).toBeNull();
});

test('an admin token stays off ordinary requests and stale admin responses are discarded on lock', async () => {
  setToken('session');
  setAdminToken('elevation');
  fetch.mockResolvedValueOnce(json({ success: true }));
  await request('/api/auth/me');
  expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('X-Admin-Session');
  const pending = Promise.withResolvers();
  fetch.mockReturnValueOnce(pending.promise);
  const old = request('/api/review/recruiters');
  expect(fetch.mock.calls[1][1].headers['X-Admin-Session']).toBe('elevation');
  setAdminToken(null);
  pending.resolve(json({ success: true, recruiters: ['private'] }));
  await expect(old).rejects.toHaveProperty('name', 'AbortError');
  await expect(request('/api/review/recruiters')).rejects.toThrow(/Unlock admin/);
  expect(fetch).toHaveBeenCalledTimes(2);
  setAdminToken('new-elevation');
  setToken('different-login');
  expect(getAdminToken()).toBeNull();
});

function ReviewAccess() {
  const { adminActive, unlockAdmin } = useAuth();
  return adminActive
    ? <p>Admin unlocked</p>
    : <button onClick={() => unlockAdmin('123456')}>Unlock</button>;
}

test('page exit clears admin access locally and sends a lock for the same login', async () => {
  const user = userEvent.setup();
  setToken('session');
  fetch.mockResolvedValueOnce(json({ success: true, adminToken: 'elevation', expiresIn: 600 }))
    .mockResolvedValueOnce(json({ success: true }));
  render(<AuthProvider><ReviewAccess /></AuthProvider>);
  await user.click(screen.getByText('Unlock'));
  await screen.findByText('Admin unlocked');
  expect(getAdminToken()).toBe('elevation');
  window.dispatchEvent(new Event('pagehide'));
  expect(getAdminToken()).toBeNull();
  await screen.findByText('Unlock');
  expect(fetch.mock.calls[1][0]).toMatch(/\/api\/admin\/lock$/);
  expect(fetch.mock.calls[1][1].headers['X-Admin-Session']).toBe('elevation');
  expect(getToken()).toBe('session');
});

test('PDF requests use the tab session, discard stale responses and reject other content', async () => {
  const pdf = () => new Response('%PDF-1.7', { headers: { 'Content-Type': 'application/pdf' } });
  const pending = Promise.withResolvers();
  fetch.mockReturnValueOnce(pending.promise);
  setToken('first');
  setAdminToken('privileged');
  const old = api.applications.resume('job/1');
  expect(fetch.mock.calls[0][0]).toBe('https://demo.example.test/api/applications/job%2F1/resume');
  const options = fetch.mock.calls[0][1];
  expect(options).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store' });
  expect(options.headers.Authorization).toBe('Bearer first');
  expect(options.headers).not.toHaveProperty('X-Admin-Session');
  setToken('second');
  pending.resolve(pdf());
  await expect(old).rejects.toHaveProperty('name', 'AbortError');
  for (const res of [
    new Response('not a PDF', { headers: { 'Content-Type': 'application/pdf' } }),
    new Response('%PDF-1.7', { headers: { 'Content-Type': 'text/html' } }),
    json({ success: true }),
  ]) {
    fetch.mockResolvedValueOnce(res);
    await expect(api.applications.resume('app')).rejects.toThrow(/unavailable/);
  }
  fetch.mockResolvedValueOnce(json({ error: 'Application unavailable.' }, 404));
  await expect(api.applications.resume('app')).rejects.toHaveProperty('status', 404);
  fetch.mockResolvedValueOnce(pdf());
  expect((await api.applications.resume('app')).type).toBe('application/pdf');
});

test('an empty 401 still closes the active account but cannot sign out the next account', async () => {
  const user = userEvent.setup();
  fetch.mockResolvedValueOnce(json({ success: true, token: 'first', profile: { id: 'demo' }, expiresIn: 3600 }));
  render(<AuthProvider><Account /></AuthProvider>);
  await user.click(screen.getByText('Sign in'));
  const late = Promise.withResolvers();
  fetch.mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(json({ success: true, token: 'second', profile: { id: 'other' }, expiresIn: 3600 }));
  const previous = api.auth.me();
  await expect(api.auth.me()).rejects.toHaveProperty('status', 401);
  await user.click(await screen.findByText('Sign in'));
  late.resolve(new Response('Unavailable', { status: 401 }));
  await expect(previous).rejects.toHaveProperty('name', 'AbortError');
  expect(getToken()).toBe('second');
  expect(screen.getByText('Sign out')).toBeTruthy();
});

test('back-forward cache clears private views without signing out other tabs', async () => {
  const user = userEvent.setup();
  fetch.mockResolvedValueOnce(json({ success: true, token: 'first', profile: { id: 'demo' }, expiresIn: 3600 }));
  render(<AuthProvider><Account /></AuthProvider>);
  await user.click(screen.getByText('Sign in'));
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
  expect(getToken()).toBe('first');
  window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  expect(getToken()).toBeNull();
  expect(screen.queryByText('Sign out')).toBeNull();
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  await screen.findByText('Sign in');
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('a sign-in that finishes after the page is frozen cannot resurrect its session', async () => {
  const user = userEvent.setup();
  const late = Promise.withResolvers();
  fetch.mockReturnValueOnce(late.promise);
  render(<AuthProvider><Account /></AuthProvider>);
  await user.click(screen.getByText('Sign in'));
  window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  late.resolve(json({ success: true, token: 'late', profile: { id: 'old' }, expiresIn: 3600 }));
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  await screen.findByText('Sign in');
  expect(getToken()).toBeNull();
});

test('a changed listing can be distinguished from a duplicate submission', async () => {
  setToken('session');
  fetch.mockResolvedValueOnce(json({ success: false, code: 'LISTING_CHANGED', error: 'Review the latest listing.' }, 409));
  await expect(api.applications.create(new FormData())).rejects.toMatchObject({ status: 409, code: 'LISTING_CHANGED' });
});

test('a lost write response is distinct from a confirmed rejection, and only null means no submission', async () => {
  setToken('session');
  fetch.mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(json({}))
    .mockResolvedValueOnce(json({ success: false, error: 'Invalid PDF.' }, 400))
    .mockResolvedValueOnce(json({ success: true }))
    .mockResolvedValueOnce(json({ success: true, application: { id: 'other', job_id: 'different' } }))
    .mockResolvedValueOnce(json({ success: true, application: null }));
  await expect(api.applications.create(new FormData())).rejects.toHaveProperty('outcomeUnknown', true);
  await expect(api.applications.create(new FormData())).rejects.toHaveProperty('outcomeUnknown', true);
  await expect(api.applications.create(new FormData())).rejects.toHaveProperty('status', 400);
  await expect(api.applications.check('job')).rejects.toThrow(/Could not confirm/);
  await expect(api.applications.check('job')).rejects.toThrow(/Could not confirm/);
  await expect(api.applications.check('job')).resolves.toHaveProperty('application', null);
});
