import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../src/lib/api';
import Review from '../src/pages/Review';
import PostJob from '../src/pages/PostJob';
import Candidates from '../src/pages/recruiter/Candidates';
import Reports from '../src/pages/recruiter/Reports';
import ActiveJobs from '../src/pages/recruiter/ActiveJobs';

vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'reviewer' } }) }));
vi.mock('../src/lib/api', () => ({
  api: {
    review: { jobs: vi.fn(), membership: vi.fn(), job: vi.fn() },
    jobs: { create: vi.fn(), mine: vi.fn(), applicants: vi.fn(), update: vi.fn() },
    applications: { getOne: vi.fn(), updateStatus: vi.fn(), summary: vi.fn(), recruiterAll: vi.fn() },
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
  render(<MemoryRouter><PostJob /></MemoryRouter>);
  for (const [label, text] of [
    [/Role title/, job.title], [/Company/, job.company], [/Location/, job.location],
    [/Job description/, 'Lead the art team.'], [/Requirements/, 'Portfolio.'], [/Skills/, 'Figma, SVG, figma'],
  ]) {
    await user.type(screen.getByLabelText(label), text);
  }
  await user.click(screen.getByRole('button', { name: /Submit for review/ }));
  expect(api.jobs.create).toHaveBeenCalledWith(expect.objectContaining({ skills_required: ['Figma', 'SVG'] }));
  expect(api.jobs.create.mock.calls[0][0]).not.toHaveProperty('review_status');
});

test('pending roles are readable by the recruiter but have no applicant link or approval override', async () => {
  const user = userEvent.setup();
  api.jobs.mine.mockResolvedValue({ jobs: [job] });
  api.jobs.update.mockResolvedValue({ job: { ...job, is_active: false } });
  render(<MemoryRouter><ActiveJobs /></MemoryRouter>);
  await screen.findByText(job.title);
  expect(screen.queryByRole('link', { name: /Applicants/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Pause' }));
  expect(api.jobs.update).toHaveBeenCalledWith(job.id, { is_active: false });
});

test('reviewers confirm independent mailbox and hiring checks before approving a listing', async () => {
  const user = userEvent.setup();
  const verified = { ...job, company_verified: true };
  api.review.jobs.mockResolvedValueOnce({ jobs: [job] }).mockResolvedValue({ jobs: [verified] });
  api.review.membership.mockResolvedValue({});
  api.review.job.mockResolvedValue({});
  render(<Review />);
  const email = await screen.findByLabelText(/verified work email/);
  await user.type(email, job.recruiter_email);
  const button = screen.getByRole('button', { name: 'Verify company access' });
  await user.click(button);
  expect(api.review.membership).not.toHaveBeenCalled();
  await user.click(screen.getByLabelText(/controls the work mailbox/));
  await user.click(screen.getByLabelText(/hiring authority/));
  await user.click(button);
  expect(api.review.membership).toHaveBeenCalledWith(job.membership_id, {
    company_verified: true, work_email: job.recruiter_email, mailbox_verified: true, authority_verified: true,
  });
  await screen.findByText('Company authority verified');
  await user.click(screen.getByText(job.title));
  await user.click(screen.getByRole('button', { name: 'Approve listing' }));
  expect(api.review.job).toHaveBeenCalledWith(job.id, { review_status: 'approved' });
});

test('reviewers see no actions on their own jobs', async () => {
  api.review.jobs.mockResolvedValue({ jobs: [{ ...job, recruiter_id: 'reviewer', company_verified: true }] });
  render(<Review />);
  await screen.findByText(/Another reviewer/);
  expect(screen.queryByText(/Approve listing|Revoke company access|Reject listing/)).toBeNull();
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
  expect(api.applications.updateStatus).toHaveBeenCalledWith(app.id, 'reviewing');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByText('Fictional document.')).toBeNull());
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
