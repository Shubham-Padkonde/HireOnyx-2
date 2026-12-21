import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { api, request } from '../src/lib/api';
import { useAuth } from '../src/context/AuthContext';
import MatchingProvider from '../src/components/ai/MatchingProvider';
import JobDetail from '../src/pages/JobDetail';

vi.mock('../src/context/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../src/lib/api', () => ({
  request: vi.fn(),
  api: { applications: { check: vi.fn() }, jobs: { getOne: vi.fn() } },
}));

const job = { id: 'job-1', title: 'Designer', company: 'Fictional Studio', type: 'internship' };
const button = name => screen.findByRole('button', { name });

beforeEach(() => {
  vi.resetAllMocks();
  api.jobs.getOne.mockResolvedValue({ job });
  api.applications.check.mockResolvedValue({ application: null });
});

afterEach(cleanup);

function renderListing(role) {
  useAuth.mockReturnValue({ profile: role ? { role, email_verified: true } : null });
  return render(
    <MemoryRouter initialEntries={['/jobs/job-1']}>
      <MatchingProvider>
        <Routes><Route path="/jobs/:id" element={<JobDetail />} /></Routes>
      </MatchingProvider>
    </MemoryRouter>
  );
}

it('shows safety advice to guests and limits reporting to signed-in seekers', async () => {
  const page = renderListing(null);
  await screen.findByText(/Never pay for a job or share identity documents/);
  expect(screen.queryByRole('button', { name: 'Report job' })).toBeNull();
  page.unmount();
  renderListing('recruiter');
  await screen.findByRole('heading', { name: job.title });
  expect(screen.queryByRole('button', { name: 'Report job' })).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it('allows a seeker to cancel a report without sending or preserving private details', async () => {
  const user = userEvent.setup();
  renderListing('seeker');
  await user.click(await button('Report job'));
  expect(screen.getByRole('dialog', { name: 'Report job' })).toBeTruthy();
  await user.type(screen.getByLabelText(/Details/), 'Example');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(await button('Report job'));
  expect(screen.getByLabelText(/Details/).value).toBe('');
  expect(request).not.toHaveBeenCalled();
});

it('requires a reason and preserves details after an error until the server accepts a report', async () => {
  const user = userEvent.setup();
  request.mockRejectedValueOnce(new Error('Try again later.')).mockResolvedValueOnce({ success: true, status: 'pending' });
  renderListing('seeker');
  await user.click(await button('Report job'));
  await user.click(await button('Send report'));
  expect(request).not.toHaveBeenCalled();
  const details = screen.getByLabelText(/Details/);
  expect(details.maxLength).toBe(1000);
  expect(screen.getByText(/Leave out names/)).toBeTruthy();
  await user.selectOptions(screen.getByLabelText('Category'), 'fee_request');
  await user.type(details, '  Asked for a fee.  ');
  await user.click(await button('Send report'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(details.value).toBe('  Asked for a fee.  ');
  await user.click(await button('Send report'));
  expect(await screen.findByText('Report submitted for review.')).toBeTruthy();
  expect(request).toHaveBeenLastCalledWith('/api/reports', {
    method: 'POST', body: { job_id: job.id, category: 'fee_request', details: 'Asked for a fee.' },
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(await button('Apply Now')).toBeTruthy();
});

it('accepts an empty explanation and acknowledges duplicates without claiming a new report', async () => {
  const user = userEvent.setup();
  api.applications.check.mockResolvedValue({ application: { id: 'existing-application' } });
  request.mockRejectedValueOnce(Object.assign(new Error('Duplicate'), { status: 409 }));
  renderListing('seeker');
  await user.click(await button('Report job'));
  await user.selectOptions(screen.getByLabelText('Category'), 'fraud');
  await user.click(await button('Send report'));
  expect(await screen.findByText(/already reported this job/)).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/reports', {
    method: 'POST', body: { job_id: job.id, category: 'fraud' },
  });
  expect(screen.queryByRole('button', { name: 'Report job' })).toBeNull();
});
