import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from 'react-hot-toast';
import { MemoryRouter } from 'react-router-dom';
import AuthProvider from '../src/context/AuthProvider';
import { useAuth } from '../src/context/AuthContext';
import { clearToken, getToken, request, setToken } from '../src/lib/api';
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

test('the home page labels its interactive example and distinguishes a failed list from an empty list', async () => {
  const user = userEvent.setup();
  fetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(json({ success: true, jobs: [] }));
  render(<MemoryRouter><AuthProvider><Home /></AuthProvider></MemoryRouter>);
  await screen.findByRole('alert');
  expect(screen.queryByText(/No open listings/)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText(/No open listings/);
  expect(screen.getByText('Interactive example')).toBeTruthy();
  expect(screen.getByText('50%')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'React' }));
  expect(screen.getByText('0%')).toBeTruthy();
  expect(screen.queryByText(/verified employers|active scanning|24 hours/i)).toBeNull();
});
