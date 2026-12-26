import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { MemoryRouter } from 'react-router-dom';
import { api, request } from '../src/lib/api';
import PostJob from '../src/pages/PostJob';
import Candidates from '../src/pages/recruiter/Candidates';
import Reports from '../src/pages/recruiter/Reports';
import ActiveJobs from '../src/pages/recruiter/ActiveJobs';

vi.mock('../src/lib/api', () => ({
  request: vi.fn(),
  api: {
    jobs: { create: vi.fn(), mine: vi.fn(), applicants: vi.fn(), update: vi.fn() },
    applications: { getOne: vi.fn(), resume: vi.fn(), updateStatus: vi.fn(), summary: vi.fn(), recruiterAll: vi.fn() },
  },
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const job = {
  id: 'job', membership_id: 'company-link', recruiter_id: 'recruiter',
  recruiter_name: 'Example Recruiter', recruiter_email: 'contact@example.test',
  title: 'Art director', company: 'Demo Film', type: 'remote', location: 'Remote',
  review_status: 'pending', company_verified: false, is_active: true, application_count: 0,
};

test('new postings include final pasted skills and go to review', async () => {
  const user = userEvent.setup();
  api.jobs.create.mockResolvedValue({ job });
  request.mockResolvedValue({ email_verified: true, memberships: [
    { company: job.company, membership_id: 'a', company_verified: true, review_status: 'approved' },
    { company: 'Unapproved', membership_id: 'b', company_verified: false, review_status: 'pending' },
    { company: 'Other approved', membership_id: 'c', company_verified: true, review_status: 'approved' },
  ] });
  render(<MemoryRouter><PostJob /></MemoryRouter>);
  const select = await screen.findByLabelText(/Approved company/);
  expect(screen.queryByRole('option', { name: 'Unapproved' })).toBeNull();
  await user.selectOptions(select, job.company);
  await user.type(screen.getByLabelText(/Role title/), job.title);
  await user.type(screen.getByLabelText(/Location/), job.location);
  for (const [label, text] of [
    [/Job description/, 'Lead the art team.'], [/Requirements/, 'Portfolio.'], [/Skills/, 'Figma, SVG, figma'],
  ]) {
    await user.click(screen.getByLabelText(label));
    await user.paste(text);
  }
  await user.click(screen.getByRole('button', { name: /Submit for review/ }));
  expect(api.jobs.create).toHaveBeenCalledWith(
    expect.objectContaining({ company: job.company, skills_required: ['Figma', 'SVG'] }),
    expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  );
  expect(api.jobs.create.mock.calls[0][0]).not.toHaveProperty('review_status');
});

test('retries a lost posting with the same idempotency key and rotates it after an edit', async () => {
  const user = userEvent.setup();
  api.jobs.create.mockRejectedValueOnce(new Error('Lost response'))
    .mockRejectedValueOnce(new Error('Lost response')).mockResolvedValueOnce({ job });
  request.mockResolvedValue({ email_verified: true, memberships: [
    { company: job.company, membership_id: 'a', company_verified: true, review_status: 'approved' },
  ] });
  render(<MemoryRouter><PostJob /></MemoryRouter>);
  const title = await screen.findByLabelText(/Role title/);
  for (const [field, value] of [
    [title, job.title], [screen.getByLabelText(/Location/), job.location],
    [screen.getByLabelText(/Job description/), 'Design a new catalogue.'],
    [screen.getByLabelText(/Requirements/), 'Portfolio.'],
  ]) fireEvent.change(field, { target: { value } });
  const submit = screen.getByRole('button', { name: /Submit for review/ });
  await user.click(submit);
  expect(api.jobs.create).toHaveBeenCalledTimes(1);
  await user.click(submit);
  const first = api.jobs.create.mock.calls[0][1];
  expect(api.jobs.create.mock.calls[1][1]).toBe(first);
  fireEvent.change(title, { target: { value: job.title + ' II' } });
  await user.click(submit);
  expect(api.jobs.create.mock.calls[2][1]).not.toBe(first);
});

test('pending roles are readable by the recruiter but have no applicant link or approval override', async () => {
  const user = userEvent.setup();
  api.jobs.mine.mockResolvedValue({ jobs: [job] });
  request.mockResolvedValue({ email_verified: true, memberships: [] });
  api.jobs.update.mockResolvedValue({ job: { ...job, is_active: false } });
  render(<MemoryRouter><ActiveJobs /></MemoryRouter>);
  await screen.findByText(job.title);
  expect(screen.queryByRole('link', { name: /Applicants/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Pause' }));
  expect(api.jobs.update).toHaveBeenCalledWith(job.id, { is_active: false });
});

test('applicant view works for a paused job and loads private documents only when opened', async () => {
  const user = userEvent.setup();
  const app = {
    id: 'application', job_title: job.title, status: 'applied',
    profiles: { full_name: 'Example Applicant', email: 'applicant@example.test' },
  };
  api.jobs.applicants.mockResolvedValue({ job: { ...job, is_active: false }, applicants: [app] });
  api.applications.getOne.mockResolvedValue({ application: { ...app, resume_text: 'Fictional document.' } });
  api.applications.updateStatus.mockResolvedValue({ application: { id: app.id, status: 'reviewing' } });
  render(<MemoryRouter><Candidates jobId={job.id} /></MemoryRouter>);
  await screen.findByText(app.profiles.full_name);
  expect(api.applications.getOne).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: /View application/ }));
  await screen.findByText('Fictional document.');
  await user.click(screen.getByRole('button', { name: 'Mark reviewing' }));
  expect(api.applications.updateStatus).toHaveBeenCalledWith(app.id, 'reviewing', 'applied');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByText('Fictional document.')).toBeNull());
  expect(screen.getByText('Reviewing')).toBeTruthy();
});

test('a stale recruiter decision refreshes the list without retrying or overwriting the winner', async () => {
  const user = userEvent.setup();
  const warning = vi.spyOn(toast, 'error').mockImplementation(() => {});
  const app = {
    id: 'application', job_title: job.title, status: 'applied',
    profiles: { full_name: 'Example Applicant', email: 'applicant@example.test' },
  };
  api.applications.recruiterAll.mockResolvedValueOnce({ applications: [app] })
    .mockResolvedValueOnce({ applications: [{ ...app, status: 'selected' }] });
  api.applications.getOne.mockResolvedValue({ application: app });
  api.applications.updateStatus.mockResolvedValueOnce({ application: { ...app, status: 'reviewing' } })
    .mockRejectedValueOnce(Object.assign(new Error('Application changed'), { status: 409, code: 'APPLICATION_CHANGED' }));
  render(<MemoryRouter><Candidates /></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: /View application/ }));
  await user.click(await screen.findByRole('button', { name: 'Mark reviewing' }));
  await user.click(await screen.findByRole('button', { name: 'Reject' }));
  await screen.findByText('Selected');
  expect(api.applications.updateStatus.mock.calls).toEqual([
    [app.id, 'reviewing', 'applied'], [app.id, 'rejected', 'reviewing'],
  ]);
  expect(api.applications.recruiterAll).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(warning).toHaveBeenCalledWith(expect.stringMatching(/status changed elsewhere/i));
  warning.mockRestore();
});

test('a pending status change cannot be dismissed and submitted again', async () => {
  const user = userEvent.setup();
  const app = {
    id: 'application', job_title: job.title, status: 'applied',
    profiles: { full_name: 'Example Applicant', email: 'applicant@example.test' },
  };
  const pending = Promise.withResolvers();
  api.jobs.applicants.mockResolvedValue({ job, applicants: [app] });
  api.applications.getOne.mockResolvedValue({ application: app });
  api.applications.updateStatus.mockReturnValue(pending.promise);
  render(<MemoryRouter><Candidates jobId={job.id} /></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: /View application/ }));
  await user.click(await screen.findByRole('button', { name: 'Mark reviewing' }));
  expect(screen.getByRole('status').textContent).toContain('Saving application status');
  const close = screen.getByRole('button', { name: 'Close application' });
  expect(close.disabled).toBe(true);
  await user.click(close);
  await user.keyboard('{Escape}');
  fireEvent.pointerDown(document.body);
  expect(screen.getByRole('dialog')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Reject' }));
  expect(api.applications.updateStatus).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve({ application: { ...app, status: 'reviewing' } }));
  expect(close.disabled).toBe(false);
  await user.click(close);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText('Reviewing')).toBeTruthy();
});

test('reports use anonymous summaries and display retry on failure', async () => {
  const user = userEvent.setup();
  api.jobs.mine.mockResolvedValue({ jobs: [job] });
  api.applications.summary.mockRejectedValueOnce(new Error('Temporarily unavailable')).mockResolvedValue({ applications: [] });
  render(<MemoryRouter><Reports /></MemoryRouter>);
  await screen.findByRole('alert');
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText('No applications yet');
  expect(api.applications.recruiterAll).not.toHaveBeenCalled();
  expect(screen.queryByText(/Match score|Response rate/i)).toBeNull();
});

test.each([
  ['email needs confirmation', false, 'approved', true],
  ['company pending', true, 'pending', false],
  ['company revoked', true, 'revoked', false],
  ['company access stale', true, 'approved', false],
])('posting form stays locked when %s', async (_, email_verified, review_status, company_verified) => {
  request.mockResolvedValue({ email_verified, memberships: [{ company: job.company, review_status, company_verified }] });
  render(<MemoryRouter><PostJob /></MemoryRouter>);
  await screen.findByText('Company approval required');
  expect(screen.queryByLabelText(/Role title/)).toBeNull();
  expect(api.jobs.create).not.toHaveBeenCalled();
});

test('a rejected listing can be revised for the same employer only and returns to review', async () => {
  request.mockResolvedValueOnce({ email_verified: true, memberships: [
    { company: job.company, membership_id: 'a', company_verified: true, review_status: 'approved' },
    { company: 'Other approved', membership_id: 'c', company_verified: true, review_status: 'approved' },
  ] }).mockResolvedValueOnce({});
  api.jobs.mine.mockResolvedValue({ jobs: [{
    ...job, company_verified: true, review_status: 'rejected', can_resubmit: true,
    description: 'Design demo layouts', requirements: 'A portfolio', review_reason: 'Use the approved title.',
  }] });
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/post-job?resubmit=job']}><PostJob /></MemoryRouter>);
  await screen.findByText(/Use the approved title/);
  expect(screen.getByLabelText(/Approved company/).disabled).toBe(true);
  await user.type(screen.getByLabelText(/Role title/), ' II');
  await user.click(screen.getByRole('button', { name: 'Resubmit for review' }));
  expect(request).toHaveBeenCalledWith('/api/jobs/job/resubmit', {
    method: 'POST', body: expect.objectContaining({ title: 'Art director II', company: job.company }),
  });
  expect(api.jobs.create).not.toHaveBeenCalled();
});

test('rechecks access on PDF download and reports loss of access without exposing a file URL', async () => {
  const user = userEvent.setup();
  const app = {
    id: 'application', job_title: job.title, status: 'applied',
    profiles: { full_name: 'Example Applicant', email: 'applicant@example.test' },
  };
  api.jobs.applicants.mockResolvedValue({ job, applicants: [app] });
  api.applications.getOne.mockResolvedValue({ application: { ...app, has_resume_pdf: true } });
  api.applications.resume.mockRejectedValueOnce(new Error('Application unavailable.'));
  render(<MemoryRouter><Candidates jobId={job.id} /></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: /View application/ }));
  const download = await screen.findByRole('button', { name: 'Download Resume (PDF)' });
  expect(api.applications.resume).not.toHaveBeenCalled();
  await user.click(download);
  expect(api.applications.resume).toHaveBeenCalledWith(app.id, expect.any(AbortSignal));
  expect((await screen.findByRole('alert')).textContent).toBe('Application unavailable.');
  expect(document.querySelector('a[href^="blob:"]')).toBeNull();
});

test.each([1, 2])('reports show the right unit for %d submissions', async count => {
  api.jobs.mine.mockResolvedValue({ jobs: [{ ...job, company_verified: true, review_status: 'approved' }] });
  const applications = Array.from({ length: count }, () => ({
    job_id: job.id, applied_at: '2026-12-23T00:00:00Z', status: 'reviewing',
  }));
  api.applications.summary.mockResolvedValue({ applications });
  render(<MemoryRouter><Reports /></MemoryRouter>);
  const row = (await screen.findByRole('heading', {name: job.title})).closest('a');
  expect(row.querySelector('.hr-rank span').textContent).toBe(count === 1 ? 'application' : 'applications');
});

test('reports count all managed jobs and submissions once when both page boundaries shift', async () => {
  const first = { ...job, company_verified: true, review_status: 'approved' };
  const second = { ...first, id: 'job-2', title: 'Analyst' };
  const app = { id: 'app-1', job_id: first.id, applied_at: '2026-12-23T00:00:00Z', status: 'reviewing' };
  api.jobs.mine.mockResolvedValueOnce({ jobs: [first], pagination: { page: 1, has_more: true } })
    .mockResolvedValueOnce({ jobs: [first, second], pagination: { page: 2, has_more: false } });
  api.applications.summary.mockResolvedValueOnce({ applications: [app], pagination: { page: 1, has_more: true } })
    .mockResolvedValueOnce({
      applications: [{ ...app, status: 'selected' }, { ...app, id: 'app-2', job_id: second.id }],
      pagination: { page: 2, has_more: false },
    });
  render(<MemoryRouter><Reports /></MemoryRouter>);
  await screen.findByRole('heading', { name: second.title });
  expect(screen.getByText('2 open')).toBeTruthy();
  expect(screen.getByText('1 in review')).toBeTruthy();
  expect([...document.querySelectorAll('.hr-rank strong')].map(node => node.textContent)).toEqual(['1', '1']);
  expect(api.applications.recruiterAll).not.toHaveBeenCalled();
});
