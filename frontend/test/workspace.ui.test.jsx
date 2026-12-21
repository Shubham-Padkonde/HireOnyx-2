import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Routes, Route, MemoryRouter } from 'react-router-dom';
import { api, request } from '../src/lib/api';
import RecruiterDashboard from '../src/pages/recruiter/RecruiterDashboard';
import ActiveJobs from '../src/pages/recruiter/ActiveJobs';
import Candidates from '../src/pages/recruiter/Candidates';
import Listings from '../src/pages/recruiter/Listings';

vi.mock('../src/lib/api', () => ({
  request: vi.fn(),
  api: {
    jobs: { mine: vi.fn() },
    applications: { summary: vi.fn(), recruiterAll: vi.fn() },
  },
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function show(jobs) {
  request.mockResolvedValue({ email_verified: true, memberships: [] });
  api.jobs.mine.mockResolvedValue({ jobs });
  render(
    <MemoryRouter initialEntries={['/recruiter/dashboard']}>
      <Routes>
        <Route path="/recruiter/dashboard" element={<RecruiterDashboard />} />
        <Route path="/recruiter/candidates" element={<Candidates />} />
      </Routes>
    </MemoryRouter>
  );
}

test('new employers get a verification action without requesting applicant information', async () => {
  show([]);
  expect(await screen.findByText('No jobs submitted yet.')).toBeTruthy();
  expect(screen.getByText(/Verify your first company/)).toBeTruthy();
  expect(api.applications.summary).not.toHaveBeenCalled();
});

test('the dashboard directs an inactive recruiter to renew company access before posting', async () => {
  request.mockResolvedValue({ email_verified: true, memberships: [
    { company: 'Example', review_status: 'approved', company_verified: false, reverify_at: '2001-01-01T00:00:00Z' },
  ] });
  api.jobs.mine.mockResolvedValue({ jobs: [] });
  render(<MemoryRouter><RecruiterDashboard /></MemoryRouter>);
  await screen.findByText('1 company needs reverification');
  expect(screen.getByRole('link', { name: 'Manage companies' }).getAttribute('href')).toBe('/recruiter/onboarding');
  expect(screen.queryByRole('link', { name: 'Post a job' })).toBeNull();
});

test.each([
  ['Dashboard', RecruiterDashboard],
  ['My jobs', ActiveJobs],
])('%s refresh picks up company approval and removes posting access after revocation', async (_, Page) => {
  const access = status => ({ email_verified: true, memberships: [
    { company: 'Demo Transit', review_status: status, company_verified: status === 'approved' },
  ] });
  request.mockResolvedValueOnce(access('pending')).mockResolvedValueOnce(access('approved'))
    .mockResolvedValueOnce(access('revoked'));
  api.jobs.mine.mockResolvedValue({ jobs: [] });
  render(<MemoryRouter><Page /></MemoryRouter>);
  expect(await screen.findByText('1 company request pending')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Post a job' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByRole('link', { name: 'Post a job' })).toBeTruthy();
  expect(screen.getByText('Demo Transit')).toBeTruthy();
  expect(screen.queryByText(/Once your company is verified/)).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('1 request needs attention')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Post a job' })).toBeNull();
  expect(api.jobs.mine).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenCalledTimes(3);
  expect(api.applications.summary).not.toHaveBeenCalled();
});

test('My jobs opens only the just-submitted listing and lets the recruiter collapse it', () => {
  const details = { company: 'Example', location: 'Pune', type: 'full-time',
    review_status: 'pending', company_verified: true, is_active: true };
  const jobs = [{ ...details, id: 'a', title: 'Analyst' }, { ...details, id: 'b', title: 'Designer' }];
  render(
    <MemoryRouter initialEntries={[{ pathname: '/recruiter/jobs', state: { submittedJob: 'b' } }]}>
      <Listings jobs={jobs} reload={vi.fn()} />
    </MemoryRouter>
  );
  expect(screen.getByText(/Company authority verified · Listing pending/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'View listing for Analyst' }).getAttribute('aria-expanded')).toBe('false');
  const selected = screen.getByRole('button', { name: 'View listing for Designer' });
  expect(selected.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(selected);
  expect(screen.queryByText(/Company authority verified/)).toBeNull();
});

test('overview uses anonymous counts and opens candidates filtered to the chosen stage', async () => {
  const recent = { job_id: 'role', status: 'applied', applied_at: new Date().toISOString() };
  const older = { ...recent, status: 'selected', applied_at: new Date(Date.now() - 3 * 86400000).toISOString() };
  api.applications.summary.mockResolvedValue({ applications: [recent, older] });
  api.applications.recruiterAll.mockResolvedValue({ applications: [
    { ...recent, id: '1', job_title: 'Engineer', profiles: { full_name: 'Candidate One' } },
    { ...older, id: '2', job_title: 'Engineer', profiles: { full_name: 'Candidate Two' } },
  ] });
  show([{ id: 'role', title: 'Engineer', company: 'Example', location: 'Pune', is_active: true,
    company_verified: true, review_status: 'approved', application_count: 2 }]);
  const range = await screen.findByLabelText('Application activity range');
  expect(api.applications.recruiterAll).not.toHaveBeenCalled();
  const activity = within(screen.getByRole('list', { name: 'Applications by time' }));
  expect(activity.getAllByRole('listitem')).toHaveLength(12);
  expect(activity.getAllByText('1')).toHaveLength(1);
  fireEvent.change(range, { target: { value: 'week' } });
  expect(activity.getAllByRole('listitem')).toHaveLength(7);
  expect(activity.getAllByText('1')).toHaveLength(2);
  fireEvent.click(screen.getByRole('link', { name: /Selected 1/ }));
  expect(await screen.findByText('Candidate Two')).toBeTruthy();
  expect(screen.queryByText('Candidate One')).toBeNull();
});
