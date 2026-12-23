import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AuthProvider from '../src/context/AuthProvider';
import { clearToken, getToken } from '../src/lib/api';
import Signup from '../src/pages/Signup';

const email = 'candidate@example.test';
const password = 'fictional registration phrase';
const challengeId = '22222222-2222-2222-2222-222222222222';
const replacement = '33333333-3333-3333-3333-333333333333';
const requestUrl = 'https://api.example.test/api/auth/signup/request';
const reply = (body, status = 200) => Response.json({ success: status < 300, ...body }, { status });
const sent = (id = challengeId) => reply({ challengeId: id, resend_after: 60, expires_in: 600 }, 202);
const input = name => screen.getByLabelText(name);
const fill = (name, value) => fireEvent.change(input(name), { target: { value } });
const button = name => screen.getByRole('button', { name });
const click = async name => act(async () => { fireEvent.click(button(name)); });

beforeEach(() => {
  vi.stubEnv('VITE_BACKEND_URL', 'https://api.example.test');
  vi.stubGlobal('fetch', vi.fn());
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  clearToken();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function open(from) {
  render(
    <MemoryRouter initialEntries={[{ pathname: '/signup', state: { from } }]}>
      <AuthProvider>
        <Routes>
          <Route path="/signup" element={<Signup />} />
          <Route path="/login" element={<p>Sign in page</p>} />
          <Route path="/dashboard" element={<p>My applications</p>} />
          <Route path="/recruiter/onboarding" element={<p>Company access</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

async function begin() {
  open();
  expect(screen.queryByLabelText('Full name')).toBeNull();
  expect(screen.queryByLabelText('Password')).toBeNull();
  expect(button('Send verification code').disabled).toBe(true);
  await click('Job Seeker');
  fill('Email address', email.toUpperCase());
  fetch.mockResolvedValueOnce(sent());
  await click('Send verification code');
  expect(fetch).toHaveBeenCalledOnce();
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe(requestUrl);
  expect(options.method).toBe('POST');
  expect(JSON.parse(options.body)).toEqual({ email, role: 'seeker' });
  expect(options.headers.Authorization).toBeUndefined();
  expect(getToken()).toBeNull();
  expect(document.activeElement).toBe(input('Verification code'));
}

function details(code = '01234567') {
  fill('Verification code', code);
  fill('Full name', 'Asha Patel');
  fill('Password', password);
}

test('a late signup reply cannot replace the sign-in page or silently start a session', async () => {
  await begin();
  details();
  const pending = Promise.withResolvers();
  fetch.mockReturnValueOnce(pending.promise);
  await click('Create Account');
  await act(async () => fireEvent.click(screen.getByRole('link', { name: 'Sign in' })));
  await act(async () => pending.resolve(reply({ token: 'session', expiresIn: 3600,
    profile: { id: 'fixture-user', role: 'seeker', email_verified: true } })));
  expect(getToken()).toBeNull();
  expect(screen.getByText('Sign in page')).toBeTruthy();
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
});

test('resend replaces the challenge, preserves profile fields and requires a new code', async () => {
  await begin();
  details();
  expect(button(/Resend code/).disabled).toBe(true);
  act(() => vi.advanceTimersByTime(60000));
  fetch.mockResolvedValueOnce(sent(replacement));
  await click('Resend code');
  expect(input('Verification code').value).toBe('');
  expect(input('Password').value).toBe(password);
  fill('Verification code', '00012345');
  fetch.mockResolvedValueOnce(reply({ token: 'session', expiresIn: 3600, profile: { id: 'fixture-user', role: 'seeker', email_verified: true } }));
  await click('Create Account');
  expect(screen.getByText('My applications')).toBeTruthy();
  const [url, options] = fetch.mock.calls[2];
  expect(url).toBe('https://api.example.test/api/auth/signup');
  expect(JSON.parse(options.body)).toEqual({
    email, role: 'seeker', code: '00012345', fullName: 'Asha Patel', password, challengeId: replacement,
  });
  expect(getToken()).toBe('session');
});

test('editing clears secrets and keeps the role and email bound to the right code', async () => {
  await begin();
  details();
  await click('Change email or account type');
  await click('Continue with current code');
  expect(input('Verification code').value).toBe('');
  expect(input('Password').value).toBe('');
  await click('Change email or account type');
  await click('Recruiter');
  expect(button(/Send verification code/).disabled).toBe(true);
  fill('Email address', 'work@example.test');
  fetch.mockResolvedValueOnce(sent(replacement));
  await click('Send verification code');
  details();
  fetch.mockResolvedValueOnce(reply({ token: 'session', expiresIn: 3600, profile: { id: 'fixture-user', role: 'recruiter', email_verified: true } }));
  await click('Create Account');
  expect(screen.getByText('Company access')).toBeTruthy();
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({
    email: 'work@example.test', role: 'recruiter', challengeId: replacement,
  });
});

test('malformed, rejected and expired codes cannot create a session', async () => {
  await begin();
  details('1234');
  await click('Create Account');
  expect(fetch).toHaveBeenCalledOnce();
  fill('Verification code', '00123456');
  fetch.mockResolvedValueOnce(reply({ error: 'Invalid or expired code.' }, 400));
  await click('Create Account');
  expect(screen.getByRole('alert').textContent).toMatch(/Invalid or expired/);
  act(() => vi.advanceTimersByTime(600000));
  expect(button('Create Account').disabled).toBe(true);
  expect(button('Resend code').disabled).toBe(false);
  expect(getToken()).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});

test.each(['duplicate', 'lost response'])('offers sign-in and recovery after a %s without retrying', async outcome => {
  await begin();
  details();
  if (outcome === 'duplicate') fetch.mockResolvedValueOnce(reply({ error: 'Account exists.' }, 409));
  else fetch.mockRejectedValueOnce(new Error('lost'));
  await click('Create Account');
  expect(screen.getByRole('alert').textContent).toMatch(outcome === 'duplicate' ? /already has/ : /lost the connection/);
  expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login');
  expect(screen.getByRole('link', { name: 'Reset password' }).getAttribute('href')).toBe('/forgot-password');
  expect(screen.queryByLabelText('Password')).toBeNull();
  expect(getToken()).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('a delivery error leaves the email editable and no profile fields visible', async () => {
  open('/post-job');
  expect(button('Recruiter').getAttribute('aria-pressed')).toBe('true');
  fill('Email address', 'work@example.test');
  fetch.mockResolvedValueOnce(reply({ error: 'Wait one minute between codes.' }, 429));
  await click('Send verification code');
  expect(screen.getByRole('alert').textContent).toMatch(/one minute/);
  expect(input('Email address').readOnly).toBe(false);
  expect(screen.queryByLabelText('Password')).toBeNull();
});

test.each(['unavailable', 'lost response'])('requires a fresh code after a resend with %s', async failure => {
  await begin();
  details();
  act(() => vi.advanceTimersByTime(60000));
  if (failure === 'unavailable') fetch.mockResolvedValueOnce(reply({ error: 'Unable to deliver.' }, 503));
  else fetch.mockRejectedValueOnce(new Error('lost'));
  await click('Resend code');
  expect(screen.getByRole('alert').textContent).toMatch(/Request a new code/);
  expect(input('Verification code').value).toBe('');
  expect(input('Verification code').disabled).toBe(true);
  expect(button('Create Account').disabled).toBe(true);
  expect(button('Resend code (60s)').disabled).toBe(true);
  act(() => vi.advanceTimersByTime(59000));
  expect(button('Resend code (1s)').disabled).toBe(true);
  act(() => vi.advanceTimersByTime(1000));
  expect(fetch).toHaveBeenCalledTimes(2);
  fetch.mockResolvedValueOnce(sent(replacement));
  await click('Resend code');
  expect(input('Verification code').disabled).toBe(false);
  expect(input('Password').value).toBe(password);
  expect(button('Create Account').disabled).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a quota rejection on resend keeps the previous challenge usable', async () => {
  await begin();
  details();
  act(() => vi.advanceTimersByTime(60000));
  fetch.mockResolvedValueOnce(reply({ error: 'Daily limit reached.' }, 429));
  await click('Resend code');
  expect(screen.getByRole('alert').textContent).toMatch(/Daily limit/);
  expect(input('Verification code').value).toBe('01234567');
  expect(input('Verification code').disabled).toBe(false);
  fetch.mockResolvedValueOnce(reply({ token: 'session', expiresIn: 3600, profile: { id: 'fixture-user', role: 'seeker', email_verified: true } }));
  await click('Create Account');
  expect(screen.getByText('My applications')).toBeTruthy();
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({ challengeId, code: '01234567' });
});
