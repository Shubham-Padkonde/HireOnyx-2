import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Admin from '../src/pages/Admin';
import { useAuth } from '../src/context/AuthContext';
import { request } from '../src/lib/api';

vi.mock('../src/context/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../src/lib/api', () => ({ request: vi.fn() }));

const profile = { id: 'reviewer', email: 'demo+review@example.test', is_reviewer: true };
const auth = { profile, adminActive: false, refreshProfile: vi.fn(), unlockAdmin: vi.fn() };
const seed = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const page = () => (
  <MemoryRouter initialEntries={['/admin']}>
    <Routes>
      <Route path="/admin/*" element={<Admin />} />
      <Route path="/" element={<p>Public home</p>} />
    </Routes>
  </MemoryRouter>
);
const button = name => screen.getByRole('button', { name });
const qr = () => screen.queryByRole('img', { name: 'Authenticator setup QR code' });
const enter = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function start() {
  request.mockResolvedValueOnce({ needsEnrollment: true }).mockResolvedValueOnce({ resend_after: 60 });
  const view = render(page());
  fireEvent.click(await screen.findByRole('button', { name: 'Send email code' }));
  await screen.findByLabelText('Email code');
  expect(button('Confirm email').disabled).toBe(true);
  expect(button(/Resend code/).disabled).toBe(true);
  expect(qr()).toBeNull();
  enter('Email code', '00123456');
  return view;
}

async function pair() {
  const view = await start();
  request.mockResolvedValueOnce({ secret: seed, expires_in: 300 });
  await act(async () => { fireEvent.click(button('Confirm email')); });
  expect(qr()?.tagName).toBe('svg');
  return view;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('VITE_STAGING_ACCESS', 'true');
  auth.refreshProfile.mockResolvedValue({ ...profile, email_verified: true });
  useAuth.mockReturnValue(auth);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test('staging enrollment requires a reviewer and an explicit staging build', () => {
  useAuth.mockReturnValue({ ...auth, profile: { ...profile, is_reviewer: false } });
  render(page());
  expect(screen.getByText('Public home')).toBeTruthy();
  cleanup();
  useAuth.mockReturnValue(auth);
  vi.stubEnv('VITE_STAGING_ACCESS', 'false');
  render(page());
  expect(screen.getByLabelText('Authenticator code')).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
});

test('restricted owner setup uses its own endpoint and issuer after server approval', async () => {
  vi.stubEnv('VITE_STAGING_ACCESS', undefined);
  vi.stubEnv('HIREONYX_INITIAL_SETUP', 'true');
  useAuth.mockReturnValue({ ...auth, profile: { ...profile, is_reviewer: false } });
  render(page());
  expect(screen.getByText('Public home')).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
  cleanup();
  useAuth.mockReturnValue(auth);
  await pair();
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/api/admin/setup', '/api/admin/setup/request', '/api/admin/setup/confirm',
  ]);
  expect(document.body.innerHTML).not.toContain(seed);
  expect(document.body.innerHTML).not.toContain('otpauth:');
  fireEvent.click(button('Enter a setup key instead'));
  expect(screen.getByText('HireOnyx', { selector: 'strong' })).toBeTruthy();
  expect(screen.queryByText('HireOnyx staging')).toBeNull();
  expect(JSON.stringify(request.mock.calls)).not.toContain(seed);
});

test('resend uses elapsed time after returning to the tab and never sends automatically', async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  await start();
  clock.mockReturnValue(now + 59_999);
  fireEvent(document, new Event('visibilitychange'));
  expect(button('Resend code (1s)').disabled).toBe(true);
  clock.mockReturnValue(now + 60_000);
  fireEvent(document, new Event('visibilitychange'));
  expect(button('Resend code').disabled).toBe(false);
  expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValueOnce({ resend_after: 30 });
  await act(async () => { fireEvent.click(button('Resend code')); });
  expect(button('Resend code (30s)').disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(3);
});

test('an enrolled reviewer gets only the usual unlock prompt', async () => {
  request.mockResolvedValueOnce({ needsEnrollment: false });
  render(page());
  await screen.findByLabelText('Authenticator code');
  expect(screen.queryByText('Send email code')).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});

test('setup renders a local QR after the email check and removes it on successful unlock', async () => {
  const persist = vi.spyOn(Storage.prototype, 'setItem');
  const view = await pair();
  expect(auth.refreshProfile).toHaveBeenCalledOnce();
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/api/admin/enrollment', '/api/admin/enrollment/request', '/api/admin/enrollment/confirm',
  ]);
  expect(request.mock.calls[2][1]).toMatchObject({ body: { code: '00123456' }, method: 'POST' });
  expect(document.body.innerHTML).not.toContain(seed);
  expect(document.body.innerHTML).not.toContain('otpauth:');
  expect(qr().querySelector('path')).toBeTruthy();
  expect(qr().querySelector('image')).toBeNull();
  fireEvent.click(button('Enter a setup key instead'));
  expect(screen.getByText(seed)).toBeTruthy();
  expect(screen.getByText('HireOnyx staging')).toBeTruthy();
  fireEvent.click(button('Hide setup key'));
  expect(screen.queryByText(seed)).toBeNull();
  auth.unlockAdmin.mockResolvedValue({ success: true });
  enter('Authenticator code', '012345');
  await act(async () => { fireEvent.click(button('Unlock admin')); });
  expect(auth.unlockAdmin).toHaveBeenCalledWith('012345');
  useAuth.mockReturnValue({ ...auth, adminActive: true });
  request.mockResolvedValueOnce({ pending_jobs: 0 });
  await act(async () => { view.rerender(page()); });
  expect(qr()).toBeNull();
  expect(JSON.stringify(request.mock.calls)).not.toContain(seed);
  expect(persist).not.toHaveBeenCalled();
});

test('page exit hides an expanded setup key and aborts a late challenge response', async () => {
  await pair();
  fireEvent.click(button('Enter a setup key instead'));
  fireEvent(window, new Event('pagehide'));
  expect(qr()).toBeNull();
  expect(document.body.innerHTML).not.toContain(seed);
  cleanup();
  await start();
  let resolve;
  request.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  fireEvent.click(button('Confirm email'));
  fireEvent(window, new Event('pagehide'));
  expect(request.mock.calls.at(-1)[1].signal.aborted).toBe(true);
  await act(async () => resolve({ secret: seed, expires_in: 300 }));
  expect(qr()).toBeNull();
});

test('setup clears on expiry and retry rechecks eligibility before rendering anything sensitive', async () => {
  await start();
  vi.useFakeTimers();
  request.mockResolvedValueOnce({ secret: seed, expires_in: 300 });
  await act(async () => { fireEvent.click(button('Confirm email')); });
  expect(qr()).toBeTruthy();
  act(() => vi.advanceTimersByTime(300_000));
  expect(qr()).toBeNull();
  request.mockResolvedValueOnce({ needsEnrollment: false });
  await act(async () => { fireEvent.click(button('Try again')); });
  expect(screen.getByLabelText('Authenticator code')).toBeTruthy();
  expect(request.mock.calls.at(-1)[0]).toBe('/api/admin/enrollment');
});

test('a rejected code is cleared, errors stay generic and invalid setup data cannot render a QR', async () => {
  await start();
  request.mockRejectedValueOnce(new Error(seed));
  fireEvent.click(button('Confirm email'));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Email code').value).toBe('');
  expect(document.body.innerHTML).not.toContain(seed);
  enter('Email code', '87654321');
  request.mockResolvedValueOnce({ secret: 'bad', expires_in: 300 });
  fireEvent.click(button('Confirm email'));
  await screen.findByText(/Could not load the setup key/);
  expect(qr()).toBeNull();
  expect(auth.refreshProfile).not.toHaveBeenCalled();
});
