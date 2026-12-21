import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { api, request } from '../src/lib/api';
import MatchingProvider from '../src/components/ai/MatchingProvider';
import SeekerDashboard from '../src/pages/seeker/SeekerDashboard';

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({ profile: { role: 'seeker', email_verified: true } }),
}));
vi.mock('../src/lib/api', () => ({
  request: vi.fn(),
  api: { applications: { mine: vi.fn(), resume: vi.fn() } },
}));

const application = {
  id: 'submission-id', job_id: 'job-id', status: 'reviewing', applied_at: '2026-08-10T10:00:00Z',
  jobs: { available: false, title: 'Designer', company: 'Fictional Design Lab', location: 'Pune' },
};
const submission = {
  ...application, full_name: 'Candidate', email: 'demo@example.test',
  cover_letter: 'Fictional cover letter', resume_text: 'Fictional résumé',
};
const path = '/api/submissions/submission-id';
const button = name => screen.findByRole('button', { name });

beforeEach(() => {
  vi.resetAllMocks();
  api.applications.mine.mockResolvedValue({ applications: [application] });
});

afterEach(cleanup);

function renderPage() {
  return render(<MemoryRouter><MatchingProvider><SeekerDashboard /></MatchingProvider></MemoryRouter>);
}

it('loads private text only on demand and can keep an application after starting withdrawal', async () => {
  request.mockResolvedValue({ submission });
  const user = userEvent.setup();
  renderPage();
  const trigger = await button(/View submission for Designer/);
  expect(request).not.toHaveBeenCalled();
  await user.click(trigger);
  expect(await screen.findByText(submission.resume_text)).toBeTruthy();
  expect(screen.getByText(submission.cover_letter)).toBeTruthy();
  expect(screen.getByText(/demo@example.test/)).toBeTruthy();
  expect(request).toHaveBeenCalledWith(path, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  await user.click(await button('Withdraw application'));
  expect(screen.getByText(/You cannot undo this/)).toBeTruthy();
  expect(screen.getByText(/queue any privately stored PDF for deletion/)).toBeTruthy();
  await user.click(await button('Keep application'));
  expect(await screen.findByText(submission.resume_text)).toBeTruthy();
  await user.click(await button('Close'));
  expect(screen.queryByText(submission.resume_text)).toBeNull();
  expect(request.mock.calls.every(([, options]) => !options.method)).toBe(true);
  expect(screen.getByText('Reviewing')).toBeTruthy();
});

it('requires final confirmation and removes only the withdrawn application once the server confirms', async () => {
  const second = { ...application, id: 'second', jobs: { ...application.jobs, title: 'Developer' } };
  api.applications.mine.mockResolvedValue({ applications: [application, second] });
  const pending = Promise.withResolvers();
  request.mockResolvedValueOnce({ submission }).mockReturnValueOnce(pending.promise);
  const user = userEvent.setup();
  renderPage();
  await user.click(await button(/View submission for Designer/));
  await user.click(await button('Withdraw application'));
  expect(request).toHaveBeenCalledTimes(1);
  await user.click(await button('Withdraw permanently'));
  expect(request).toHaveBeenLastCalledWith(path, { method: 'DELETE' });
  expect((await button('Withdrawing…')).disabled).toBe(true);
  expect(screen.queryByText(/Application withdrawn/)).toBeNull();
  await act(async () => pending.resolve({ success: true }));
  expect(await screen.findByText(/Application withdrawn/)).toBeTruthy();
  expect(screen.queryByText('Designer')).toBeNull();
  expect(screen.queryByText(submission.resume_text)).toBeNull();
  expect(await button(/View submission for Developer/)).toBeTruthy();
});

it('keeps the application listed if the server cannot confirm withdrawal', async () => {
  request.mockResolvedValueOnce({ submission }).mockRejectedValueOnce(new Error('Timeout'));
  const user = userEvent.setup();
  renderPage();
  await user.click(await button(/View submission/));
  await user.click(await button('Withdraw application'));
  await user.click(await button('Withdraw permanently'));
  expect(await screen.findByText(/could not confirm withdrawal/)).toBeTruthy();
  await user.click(await button('Close'));
  expect(await button(/View submission for Designer/)).toBeTruthy();
  expect(screen.queryByText(/Application withdrawn/)).toBeNull();
});

it('fetches the PDF only on request and cancels a download if submission details close', async () => {
  request.mockResolvedValue({ submission: { ...submission, has_resume_pdf: true } });
  const pending = Promise.withResolvers();
  api.applications.resume.mockReturnValueOnce(pending.promise);
  const user = userEvent.setup();
  renderPage();
  await user.click(await button(/View submission/));
  const download = await button('Download résumé (PDF)');
  expect(screen.queryByText(submission.resume_text)).toBeNull();
  expect(api.applications.resume).not.toHaveBeenCalled();
  await user.click(download);
  expect(api.applications.resume).toHaveBeenCalledWith(application.id, expect.any(AbortSignal));
  const signal = api.applications.resume.mock.calls[0][1];
  expect(signal.aborted).toBe(false);
  expect(download.disabled).toBe(true);
  await user.click(await button('Close'));
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve(new Blob(['%PDF-1.7'], { type: 'application/pdf' })));
});
