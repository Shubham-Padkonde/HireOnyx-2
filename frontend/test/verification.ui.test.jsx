import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { api, request } from '../src/lib/api';
import { AuthContext } from '../src/context/AuthContext';
import MatchingProvider from '../src/components/ai/MatchingProvider';
import Jobs from '../src/pages/Jobs';
import JobDetail from '../src/pages/JobDetail';
import SeekerDashboard from '../src/pages/seeker/SeekerDashboard';
import VerifyEmail from '../src/pages/VerifyEmail';
import Signup from '../src/pages/Signup';
import Login from '../src/pages/Login';

vi.mock('../src/lib/api', () => ({
  request: vi.fn(),
  api: { applications: { check: vi.fn(), mine: vi.fn() }, jobs: { getOne: vi.fn(), list: vi.fn() } },
}));

const job = { id: '11111111-2222-3333-4444-555555555555', revision: 1, title: 'Engineer', company: 'Example', type: 'internship' };
const jobPath = '/jobs/' + job.id;
const seeker = { role: 'seeker', email: 'candidate@example.test', email_verified: false };
const refresh = vi.fn();
const button = name => screen.findByRole('button', { name });
const link = name => screen.findByRole('link', { name });

function Session({ initialProfile }) {
  const [profile, setProfile] = useState(initialProfile);
  async function refreshProfile() {
    const result = await refresh();
    setProfile(result);
    return result;
  }
  async function authenticate() {
    setProfile(seeker);
    return { profile: seeker };
  }
  return (
    <AuthContext.Provider value={{ profile, refreshProfile, login: authenticate, signup: async details => {
      const profile = { ...seeker, email_verified: details.code === '01234567' };
      setProfile(profile);
      return { profile };
    } }}>
      <MatchingProvider>
        <Routes>
          <Route path="/jobs" element={<Jobs />} />
          <Route path="/jobs/:id" element={<JobDetail />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/dashboard" element={<SeekerDashboard />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/login" element={<Login />} />
        </Routes>
      </MatchingProvider>
    </AuthContext.Provider>
  );
}

function open(start, profile = seeker) {
  return render(
    <MemoryRouter initialEntries={[start]}><Session initialProfile={profile} /></MemoryRouter>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.jobs.list.mockResolvedValue({ jobs: [job], total: 1 });
  api.jobs.getOne.mockResolvedValue({ job });
  api.applications.check.mockResolvedValue({ application: null });
  api.applications.mine.mockResolvedValue({ applications: [] });
  refresh.mockResolvedValue({ ...seeker, email_verified: true });
});
afterEach(cleanup);

it('lets an unverified seeker browse but requires verification before applying or reporting', async () => {
  const user = userEvent.setup();
  open(jobPath);
  await screen.findByRole('heading', { name: job.title });
  expect(screen.queryByRole('button', { name: 'Apply Now' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Report job' })).toBeNull();
  expect(api.applications.check).not.toHaveBeenCalled();
  await user.click(await link(/Verify email to apply/));
  expect(await screen.findByText(seeker.email)).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
  await user.click(await link('Back to job'));
  await screen.findByRole('heading', { name: job.title });
  expect(request).not.toHaveBeenCalled();
});

it.each(['/login', '/signup'])('returns the candidate from %s to the correct job only after confirming the email', async path => {
  const signup = path === '/signup';
  const user = userEvent.setup();
  open({ pathname: path, state: { from: jobPath } }, null);
  await user.type(screen.getByLabelText('Email address'), seeker.email);
  expect(request).not.toHaveBeenCalled();
  if (signup) {
    const challengeId = '99999999-2222-3333-4444-555555555555';
    request.mockResolvedValueOnce({ success: true, challengeId, resend_after: 60, expires_in: 600 });
    await user.click(await button(/Job Seeker/));
    await user.click(await button('Send verification code'));
    expect(request).toHaveBeenCalledWith('/api/auth/signup/request', {
      method: 'POST', auth: false, body: { email: seeker.email, role: 'seeker' },
    });
    expect((await button(/Resend code/)).disabled).toBe(true);
    await user.type(screen.getByLabelText('Full name'), 'Demo Candidate');
    await user.type(screen.getByLabelText('Verification code'), '01234567');
    await user.type(screen.getByLabelText('Password'), 'fictional seeker passphrase');
    await user.click(await button('Create Account'));
    expect(request).toHaveBeenCalledOnce();
  } else {
    request.mockResolvedValueOnce({ success: true, resend_after: 60 })
      .mockResolvedValueOnce({ success: true, email_verified: true });
    await user.type(screen.getByLabelText('Password'), 'fictional seeker passphrase');
    await user.click(await button('Sign in'));
    await screen.findByText(/return to this job/);
    expect(request).not.toHaveBeenCalled();
    await user.click(await button('Send verification code'));
    expect(request).toHaveBeenCalledWith('/api/email/request', { method: 'POST' });
    expect((await button(/Resend code/)).disabled).toBe(true);
    expect((await button('Confirm email')).disabled).toBe(true);
    await user.type(screen.getByLabelText('Verification code'), '01234567');
    await user.click(await button('Confirm email'));
    expect(request).toHaveBeenCalledWith('/api/email/confirm', { method: 'POST', body: { code: '01234567' } });
  }
  await button('Report job');
  await user.click(await button('Apply Now'));
  expect(screen.getByText(/email your verified address/)).toBeTruthy();
  expect(api.jobs.getOne).toHaveBeenCalledWith(job.id);
  expect(api.applications.check).toHaveBeenCalledWith(job.id);
  expect(refresh).toHaveBeenCalledTimes(signup ? 0 : 1);
});

it('keeps the dashboard accessible and handles unavailable delivery, invalid codes and a failed profile refresh', async () => {
  const user = userEvent.setup();
  open('/dashboard');
  await user.click(await link('Verify email'));
  request.mockRejectedValueOnce(new Error('Email delivery unavailable.'))
    .mockRejectedValueOnce(new Error('Invalid or expired code.'))
    .mockResolvedValueOnce({ email_verified: true });
  await user.click(await button('Send verification code'));
  await screen.findByText('Email delivery unavailable.');
  await user.type(screen.getByLabelText('Verification code'), '00000000');
  await user.click(await button('Confirm email'));
  await screen.findByText('Invalid or expired code.');
  expect(refresh).not.toHaveBeenCalled();
  refresh.mockRejectedValueOnce(new Error('Network error.'));
  await user.clear(screen.getByLabelText('Verification code'));
  await user.type(screen.getByLabelText('Verification code'), '12345678');
  await user.click(await button('Confirm email'));
  await screen.findByText('Network error.');
  expect(screen.queryByLabelText('Verification code')).toBeNull();
  await user.click(await button('Refresh verification status'));
  await screen.findByRole('heading', { name: 'My Applications' });
  expect(screen.queryByRole('link', { name: 'Verify email' })).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
});

it('never follows an external or privileged return URL after verification', async () => {
  for (const from of ['//example.test', '/admin', '/jobs/' + job.id + '?next=https://example.test']) {
    const page = open({ pathname: '/verify-email', state: { from } }, { ...seeker, email_verified: true });
    await screen.findByRole('heading', { name: 'My Applications' });
    page.unmount();
  }
  expect(request).not.toHaveBeenCalled();
});

it('requires email verification for matching and PDF import but preserves access to previous submissions', async () => {
  api.applications.mine.mockResolvedValue({ applications: [
    { id: 'old', job_id: job.id, status: 'reviewing', applied_at: '2026-12-18', jobs: job },
  ] });
  const user = userEvent.setup();
  const dashboard = open('/dashboard');
  expect(await button(/View submission for Engineer/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Upload a PDF/ })).toBeNull();
  dashboard.unmount();
  open('/jobs');
  await screen.findByText('1 role found');
  expect(screen.queryByRole('button', { name: /Upload a PDF/ })).toBeNull();
  expect(request).not.toHaveBeenCalled();
  await user.click(await link('Verify your email'));
  request.mockResolvedValueOnce({ email_verified: true });
  await user.type(screen.getByLabelText('Verification code'), '00001234');
  await user.click(await button('Confirm email'));
  expect(await button(/Upload a PDF/)).toBeTruthy();
  expect(await screen.findByText('1 role found')).toBeTruthy();
});

it('can refresh a verification completed in another tab without asking for another code', async () => {
  const user = userEvent.setup();
  open('/verify-email');
  request.mockRejectedValueOnce(Object.assign(new Error('Email already verified.'), { status: 409 }));
  await user.click(await button('Send verification code'));
  await screen.findByText('Email already verified.');
  await user.click(await button('Refresh verification status'));
  await screen.findByRole('heading', { name: 'My Applications' });
  expect(request).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledOnce();
});

it('accepts an existing code after the same session reloads without retaining it or requesting another', async () => {
  const user = userEvent.setup();
  const page = open('/verify-email');
  request.mockResolvedValueOnce({ resend_after: 60 }).mockResolvedValueOnce({ email_verified: true });
  await user.click(await button('Send verification code'));
  await user.type(screen.getByLabelText('Verification code'), '01234567');
  page.unmount();
  open('/verify-email');
  expect(screen.getByText(/still use it after refreshing this tab/)).toBeTruthy();
  expect(screen.getByLabelText('Verification code').value).toBe('');
  await user.type(screen.getByLabelText('Verification code'), '01234567');
  await user.click(await button('Confirm email'));
  await screen.findByRole('heading', { name: 'My Applications' });
  expect(request.mock.calls.map(([path]) => path)).toEqual(['/api/email/request', '/api/email/confirm']);
  expect(refresh).toHaveBeenCalledOnce();
});

it('checks status instead of repeating a verification after a lost response', async () => {
  const user = userEvent.setup();
  open('/verify-email');
  request.mockRejectedValue(Object.assign(new Error('Connection lost'), { outcomeUnknown: true }));
  await user.click(await button('Send verification code'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/Check your inbox/);
  expect((await button(/Send verification code/)).disabled).toBe(true);
  await user.type(screen.getByLabelText('Verification code'), '01234567');
  await user.click(await button('Confirm email'));
  expect(screen.queryByLabelText('Verification code')).toBeNull();
  await user.click(await button('Refresh verification status'));
  await screen.findByRole('heading', { name: 'My Applications' });
  expect(request).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledOnce();
});

it('retries the requested listing in place after a temporary outage', async () => {
  const user = userEvent.setup();
  api.jobs.getOne.mockRejectedValueOnce(new Error('Service starting.'));
  open(jobPath);
  expect((await screen.findByRole('alert')).textContent).toBe('Service starting.');
  await user.click(await button('Try again'));
  expect(await screen.findByRole('heading', { name: job.title })).toBeTruthy();
  expect(api.jobs.getOne).toHaveBeenCalledTimes(2);
});

it('keeps Saved selected when clearing search filters and makes PDF matching optional', async () => {
  const user = userEvent.setup();
  api.jobs.list.mockImplementation(async ({ search }) => search
    ? { jobs: [], total: 0, open_total: 0, saved_total: 0 }
    : { jobs: [{ ...job, saved: true }], total: 1, open_total: 15, saved_total: 1 });
  open('/jobs?view=saved&q=missing', { ...seeker, id: 'current', email_verified: true });
  await user.click(await button('Clear filters'));
  await screen.findByText('Engineer');
  expect(api.jobs.list.mock.lastCall[0]).toMatchObject({ view: 'saved', search: '', page: 1 });
  expect((await button('Saved 1')).getAttribute('aria-pressed')).toBe('true');
  const compare = await button('Upload a PDF to compare skills');
  expect(compare.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: 'Choose a Resume PDF' })).toBeNull();
  await user.click(compare);
  expect(await button('Choose a Resume PDF')).toBeTruthy();
  expect(compare.getAttribute('aria-expanded')).toBe('true');
  await user.keyboard('{Enter}');
  expect(compare.getAttribute('aria-expanded')).toBe('false');
  expect(request).not.toHaveBeenCalled();
});
