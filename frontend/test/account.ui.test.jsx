import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthContext } from '../src/context/AuthContext';
import { ThemeContext } from '../src/context/ThemeContext';
import Navbar from '../src/components/layout/Navbar';
import Account from '../src/pages/Account';
import { clearToken, getToken, setToken } from '../src/lib/api';

afterEach(() => {
  cleanup();
  clearToken();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const current = 'fictional old password';
const replacement = 'fictional new password';

function show(role = 'seeker') {
  vi.stubEnv('VITE_BACKEND_URL', 'https://api.example.test');
  vi.stubGlobal('fetch', vi.fn());
  setToken('demo-session');
  const profile = { role, email: 'account@example.test' };
  render(
    <MemoryRouter initialEntries={['/account']}>
      <ThemeContext.Provider value={{ dark: false }}>
        <AuthContext.Provider value={{ profile, user: profile, clearSession: clearToken }}>
          <Navbar />
          <Routes>
            <Route path="/account" element={<Account />} />
            <Route path="/login" element={<h1>Sign in again</h1>} />
          </Routes>
        </AuthContext.Provider>
      </ThemeContext.Provider>
    </MemoryRouter>
  );
  return userEvent.setup();
}

function fill(next = replacement, confirmation = next) {
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: current } });
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: next } });
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: confirmation } });
}

test.each(['seeker', 'recruiter'])('%s can reach account settings through both navigation layouts', async role => {
  const user = show(role);
  expect(screen.getByRole('link', { name: 'Account' }).getAttribute('href')).toBe('/account');
  await user.click(screen.getByRole('button', { name: 'Open menu' }));
  expect(screen.getAllByRole('link', { name: 'Account' }).map(link => link.getAttribute('href'))).toEqual(['/account', '/account']);
});

test('password changes send only the authenticated password pair and clear the local session after success', async () => {
  const user = show();
  fetch.mockResolvedValue(new Response(JSON.stringify({ success: true })));
  fill();
  await user.click(screen.getByRole('button', { name: 'Change password' }));
  await screen.findByText('Sign in again');
  expect(getToken()).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe('https://api.example.test/api/auth/password');
  expect(options.headers.Authorization).toBe('Bearer demo-session');
  expect(options.method).toBe('POST');
  expect(JSON.parse(options.body)).toEqual({ currentPassword: current, newPassword: replacement });
});

test('weak, oversized, unchanged or mismatched passwords stay local', async () => {
  const user = show();
  for (const [next, confirm] of [['too short'], ['😀'.repeat(8)], ['😀'.repeat(19)], [current], [replacement, 'mismatch']]) {
    fill(next, confirm);
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(screen.getByRole('alert')).toBeTruthy();
  }
  expect(fetch).not.toHaveBeenCalled();
  expect(getToken()).toBe('demo-session');
});

test('incorrect current password preserves the session and displays the server error', async () => {
  const user = show();
  fetch.mockResolvedValue(new Response(JSON.stringify({ success: false, error: 'Incorrect current password.' }), { status: 403 }));
  fill();
  await user.click(screen.getByRole('button', { name: 'Change password' }));
  await screen.findByText('Incorrect current password.');
  expect(getToken()).toBe('demo-session');
  expect(screen.getByRole('button', { name: 'Change password' }).disabled).toBe(false);
});
