import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { AuthContext } from '../src/context/AuthContext';
import { clearToken, getToken, setToken } from '../src/lib/api';
import Login from '../src/pages/Login';
import ForgotPassword from '../src/pages/ForgotPassword';

const job = '/jobs/11111111-1111-1111-1111-111111111111';
const email = 'test@example.test';
const code = '00123456';
const password = 'fictional new password';
const field = name => screen.getByLabelText(name);
const fill = (name, value) => fireEvent.change(field(name), { target: { value } });
const button = name => screen.getByRole('button', { name });
const link = name => screen.getByRole('link', { name });
const ok = () => new Response(JSON.stringify({ success: true }));
const failure = (error, status = 400) => new Response(JSON.stringify({ success: false, error }), { status });

function Verification() {
  const { state } = useLocation();
  return <p>Verify to continue to {state?.from}</p>;
}

function show(pathname = '/forgot-password', profile = null) {
  vi.stubEnv('VITE_BACKEND_URL', 'https://api.example.test');
  vi.stubGlobal('fetch', vi.fn());
  const login = vi.fn().mockResolvedValue({ profile: { role: 'seeker', email_verified: false } });
  render(
    <MemoryRouter initialEntries={[{ pathname, state: { from: job } }]}>
      <AuthContext.Provider value={{ profile, login }}>
        <Routes>
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/login" element={<Login />} />
          <Route path="/account" element={<p>Account settings</p>} />
          <Route path="/verify-email" element={<Verification />} />
        </Routes>
      </AuthContext.Provider>
    </MemoryRouter>
  );
  return { user: userEvent.setup(), login };
}

function credentials(next = password, confirm = next) {
  fill('Reset code', code);
  fill('New password', next);
  fill('Confirm new password', confirm);
}

function submitRecovery(action) {
  fill('Email address', email);
  if (action === 'Reset password') {
    fireEvent.click(button('I already have a code'));
    credentials();
  }
  fireEvent.click(button(action));
}

afterEach(() => {
  cleanup();
  clearToken();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('sign-in explains account cooldown only for rejected credentials', async () => {
  const { user, login } = show('/login');
  login.mockResolvedValueOnce({ error: { status: 401, message: 'Invalid email or password.' } })
    .mockResolvedValueOnce({ error: { status: 429, message: 'Too many requests. Try again in a minute.' } })
    .mockResolvedValueOnce({ error: new Error('Connection lost.') });
  fill('Email address', email);
  fill('Password', password);
  await user.click(button('Sign in'));
  expect(screen.getByRole('alert').textContent).toMatch(/Invalid email or password.*wait up to five minutes or reset your password/);
  await user.click(button('Sign in'));
  expect(screen.getByRole('alert').textContent).toBe('Too many requests. Try again in a minute.');
  await user.click(button('Sign in'));
  expect(screen.getByRole('alert').textContent).toBe('Connection lost.');
});

test('login links to recovery and the recovered account must sign in again before returning to verification', async () => {
  const { user, login } = show('/login');
  fetch.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok());
  await user.click(link('Forgot password?'));
  fill('Email address', email);
  await user.click(button('Send reset code'));
  await screen.findByLabelText('Reset code');
  expect(screen.getByText(/If an eligible account/)).toBeTruthy();
  expect(button(/Resend code/).disabled).toBe(true);
  credentials();
  await user.click(button('Reset password'));
  await screen.findByText('Password reset complete');
  expect(login).not.toHaveBeenCalled();
  expect(getToken()).toBeNull();
  expect(screen.queryByLabelText('Reset code')).toBeNull();
  expect(screen.queryByLabelText('New password')).toBeNull();
  expect(fetch.mock.calls.map(([url, options]) => [url, options.method, JSON.parse(options.body)])).toEqual([
    ['https://api.example.test/api/auth/forgot-password', 'POST', { email }],
    ['https://api.example.test/api/auth/reset-password', 'POST', { email, code, newPassword: password }],
  ]);
  await user.click(link('Sign in'));
  fill('Email address', email);
  fill('Password', password);
  await user.click(button('Sign in'));
  await screen.findByText('Verify to continue to ' + job);
});

test('a reopened recovery page supports an existing code and never adds authorization headers', async () => {
  const { user } = show();
  setToken('stale-login');
  fetch.mockResolvedValueOnce(failure('Invalid or expired code.'));
  fill('Email address', email);
  await user.click(button('I already have a code'));
  expect(fetch).not.toHaveBeenCalled();
  credentials();
  await user.click(button('Reset password'));
  expect((await screen.findByRole('alert')).textContent).toBe('Invalid or expired code.');
  expect(fetch.mock.calls[0][1].headers.Authorization).toBeUndefined();
  expect(button('Reset password').disabled).toBe(false);
  await user.click(button('Change email address'));
  expect(field('Email address').value).toBe(email);
  await user.click(button('I already have a code'));
  for (const name of ['New password', 'Confirm new password', 'Reset code']) expect(field(name).value).toBe('');
});

test('incomplete codes and invalid or mismatched passwords never reach the server', async () => {
  const { user } = show();
  fill('Email address', email);
  await user.click(button('I already have a code'));
  credentials();
  fill('Reset code', '1234');
  expect(field('Reset code').checkValidity()).toBe(false);
  await user.click(button('Reset password'));
  for (const [next, confirmation] of [['tiny'], ['😀'.repeat(8)], ['😀'.repeat(19)], [' '.repeat(17)], [password, 'different']]) {
    credentials(next, confirmation);
    await user.click(button('Reset password'));
    expect(screen.getByRole('alert')).toBeTruthy();
  }
  expect(fetch).not.toHaveBeenCalled();
});

test('a failed request can be retried, simultaneous submissions stay blocked and the resend timer clears the old code', async () => {
  show();
  const pending = Promise.withResolvers();
  fetch.mockResolvedValueOnce(failure('Please try later.', 429)).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(ok());
  fill('Email address', email);
  fireEvent.click(button('Send reset code'));
  await screen.findByText('Please try later.');
  fireEvent.click(button('Send reset code'));
  expect(button('Requesting…').disabled).toBe(true);
  expect(button('I already have a code').disabled).toBe(true);
  vi.useFakeTimers();
  await act(async () => pending.resolve(ok()));
  fill('Reset code', code);
  expect(button(/Resend code/).disabled).toBe(true);
  await act(async () => { vi.advanceTimersByTime(60000); });
  await act(async () => fireEvent.click(button('Resend code')));
  expect(field('Reset code').value).toBe('');
  expect(button(/Resend code/).disabled).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch.mock.calls.every(([, options]) => !options.headers.Authorization)).toBe(true);
});

test('a signed-in user goes to the authenticated change-password page', async () => {
  show('/forgot-password', { role: 'seeker' });
  await screen.findByText('Account settings');
  expect(fetch).not.toHaveBeenCalled();
});

test('editing an address preserves independent cooldowns while allowing entry of an existing code', async () => {
  show();
  vi.useFakeTimers();
  fetch.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok());
  fill('Email address', email);
  await act(async () => fireEvent.click(button('Send reset code')));
  fireEvent.click(button('Change email address'));
  expect(button('Send reset code (60s)').disabled).toBe(true);
  fill('Email address', email.toUpperCase());
  fireEvent.submit(field('Email address').form);
  expect(fetch).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(15_000));
  fill('Email address', 'corrected@example.test');
  await act(async () => fireEvent.click(button('Send reset code')));
  expect(button('Resend code (60s)').disabled).toBe(true);
  fireEvent.click(button('Change email address'));
  fill('Email address', email.toUpperCase());
  expect(button('Send reset code (45s)').disabled).toBe(true);
  fireEvent.click(button('I already have a code'));
  expect(button('Resend code (45s)').disabled).toBe(true);
  expect(field('Reset code').readOnly).toBe(false);
  act(() => vi.advanceTimersByTime(45_000));
  expect(button('Resend code').disabled).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('a lost response allows checking an existing code or signing in without replaying a request', async () => {
  const { user } = show();
  fetch.mockRejectedValue(new TypeError('Connection lost'));
  fill('Email address', email);
  await user.click(button('Send reset code'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/Check your inbox/);
  expect(button(/Resend code/).disabled).toBe(true);
  credentials();
  await user.click(button('Reset password'));
  expect(screen.getByRole('alert').textContent).toMatch(/signing in with your new password/);
  expect(link('Back to sign in').getAttribute('href')).toBe('/login');
  expect(fetch).toHaveBeenCalledTimes(2);
});

test.each([
  ['Send reset code', '/api/auth/forgot-password'],
  ['Reset password', '/api/auth/reset-password'],
])('leaving during %s aborts the request and ignores a late reply', async (action, path) => {
  show();
  const pending = Promise.withResolvers();
  fetch.mockReturnValueOnce(pending.promise);
  submitRecovery(action);
  const [url, options] = fetch.mock.calls[0];
  expect(new URL(url).pathname).toBe(path);
  expect(options.method).toBe('POST');
  expect(options.signal.aborted).toBe(false);
  fireEvent.click(link('Back to sign in'));
  await screen.findByLabelText('Password');
  expect(options.signal.aborted).toBe(true);
  // The server may already have handled the POST. Never replay it on return.
  await act(async () => pending.resolve(ok()));
  expect(field('Password').value).toBe('');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(fetch).toHaveBeenCalledOnce();
});

test.each(['Send reset code', 'Reset password'])('leaving before readiness prevents %s from being sent', async action => {
  show();
  vi.stubEnv('VITE_BACKEND_URL', 'https://recovery-' + (action === 'Reset password' ? 'reset' : 'code') + '.onrender.com');
  const pending = Promise.withResolvers();
  fetch.mockReturnValueOnce(pending.promise);
  submitRecovery(action);
  const [url, options] = fetch.mock.calls[0];
  expect(new URL(url).pathname).toBe('/api/health');
  expect(options.body).toBeUndefined();
  fireEvent.click(link('Back to sign in'));
  await screen.findByLabelText('Password');
  expect(options.signal.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json({ status: 'ok' })));
  expect(fetch).toHaveBeenCalledOnce();
});
