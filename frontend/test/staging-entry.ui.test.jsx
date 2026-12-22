import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AuthContext } from '../src/context/AuthContext';
import Login from '../src/pages/Login';
import ForgotPassword from '../src/pages/ForgotPassword';
import Signup from '../src/pages/Signup';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function CurrentPath() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="path">{pathname + search + hash}</output>;
}

function open(pathname, { staging = 'true', state, profile = { role: 'seeker', is_reviewer: true } } = {}) {
  vi.stubEnv('VITE_STAGING_ACCESS', staging);
  vi.stubEnv('VITE_BACKEND_URL', 'https://api.example.test');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true })));
  const login = vi.fn().mockResolvedValue({ profile });
  render(
    <MemoryRouter initialEntries={[{ pathname, state }]}>
      <AuthContext.Provider value={{ profile: null, login }}>
        <CurrentPath />
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="*" element={null} />
        </Routes>
      </AuthContext.Provider>
    </MemoryRouter>
  );
  return login;
}

const email = 'tester@example.test';
const password = 'fictional setup password';
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = name => fireEvent.click(screen.getByRole('button', { name }));
const follow = name => fireEvent.click(screen.getByRole('link', { name }));
const path = () => screen.getByTestId('path').textContent;

test('invited admin sets a password with a reset code, signs in again and keeps the admin destination', async () => {
  const login = open('/login', { state: { from: '/admin/jobs' } });
  expect(screen.queryByText('Create an account')).toBeNull();
  follow('Set up password');
  expect(path()).toBe('/forgot-password');
  expect(screen.getByText(/tester’s Resend inbox/)).toBeTruthy();
  fill('Email address', email);
  submit('Send setup code');
  await screen.findByLabelText('Reset code');
  expect(path()).toBe('/forgot-password');
  fill('Reset code', '01234567');
  fill('New password', 'short');
  fill('Confirm new password', 'short');
  submit('Set password');
  expect(screen.getByRole('alert').textContent).toMatch(/at least 15 characters/);
  expect(fetch).toHaveBeenCalledTimes(1);
  fill('New password', password);
  fill('Confirm new password', password);
  submit('Set password');
  await screen.findByText('Password set');
  expect(login).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Reset code')).toBeNull();
  expect(fetch.mock.calls.map(([url, options]) => [url, options.method, JSON.parse(options.body)])).toEqual([
    ['https://api.example.test/api/auth/forgot-password', 'POST', { email }],
    ['https://api.example.test/api/auth/reset-password', 'POST', { email, code: '01234567', newPassword: password }],
  ]);
  follow('Sign in');
  expect(path()).toBe('/login');
  expect(screen.getByText('Admin sign-in')).toBeTruthy();
  fill('Email address', email);
  fill('Password', password);
  submit('Sign in');
  await screen.findByText('/admin/jobs');
});

test('staging signup leads to invitation setup without sending email or opening registration', async () => {
  open('/signup');
  await screen.findByRole('heading', { name: 'Set up password' });
  expect(path()).toBe('/forgot-password');
  expect(screen.queryByText('Create Account')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  [{ role: 'seeker', is_reviewer: true }, '/admin'],
  [{ role: 'seeker', email_verified: false }, '/verify-email'],
  [{ role: 'recruiter', email_verified: false }, '/recruiter/onboarding'],
])('staging sends %o to its own first sign-in destination', async (profile, expected) => {
  open('/login', { profile });
  fill('Email address', email);
  fill('Password', password);
  submit('Sign in');
  await screen.findByText(expected);
});

test('the regular build retains registration and ignores staging setup flags in navigation state', () => {
  open('/login', { staging: 'false', state: { setup: true } });
  expect(screen.queryByText('Set up password')).toBeNull();
  follow('Create an account');
  expect(path()).toBe('/signup');
  expect(screen.getByRole('heading', { name: 'Create your account' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Send verification code' })).toBeTruthy();
  expect(screen.queryByLabelText('Password')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
