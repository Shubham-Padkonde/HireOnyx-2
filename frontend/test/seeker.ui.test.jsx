import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { api, request } from '../src/lib/api';
import ApplyModal from '../src/components/applications/ApplyModal';
import MatchingProvider from '../src/components/ai/MatchingProvider';
import WhyMatched from '../src/components/ai/WhyMatched';
import Jobs from '../src/pages/Jobs';
import JobDetail from '../src/pages/JobDetail';
import SeekerDashboard from '../src/pages/seeker/SeekerDashboard';

vi.mock('../src/lib/api', () => ({
  request: vi.fn(),
  api: { applications: { create: vi.fn(), check: vi.fn(), mine: vi.fn() }, jobs: { list: vi.fn(), getOne: vi.fn() } },
}));
vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({ profile: { role: 'seeker', email_verified: true } }),
}));

const job = {
  id: 'job-1', title: 'Engineer', company: 'Example', type: 'internship', location: 'Pune',
};
const demoPDF = () => new File(['fictional demo'], 'demo.pdf', { type: 'application/pdf' });
function upload(file = demoPDF()) {
  const input = document.querySelector('input[type=file]');
  fireEvent.change(input, { target: { files: [file] } });
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
});
afterEach(cleanup);

describe('application text preview', () => {
  it('imports more than 6,000 characters and submits only the edited text and letter', async () => {
    const text = 'Professional experience. '.repeat(350);
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    request.mockResolvedValueOnce({ profile: { rawText: text, skills: [] } });
    api.applications.create.mockResolvedValueOnce({ application: { id: 'app-1' } });
    render(<ApplyModal job={job} onClose={vi.fn()} onSuccess={onSuccess} />);
    await user.type(screen.getByLabelText(/Cover Letter/), 'Example letter');
    upload();
    await screen.findByText(/Imported text/);
    expect(request.mock.calls[0][1].body.get('resume').name).toBe('resume.pdf');
    const preview = screen.getByLabelText(/Paste text/);
    expect(preview.value).toBe(text);
    fireEvent.change(preview, { target: { value: 'Edited demo' } });
    await user.click(screen.getByRole('button', { name: 'Submit Application' }));
    expect(api.applications.create).toHaveBeenCalledWith({
      job_id: job.id, resume_text: 'Edited demo', cover_letter: 'Example letter',
    });
    expect(onSuccess).toHaveBeenCalledWith({ id: 'app-1' });
  });

  it('preserves the form on oversized, scanned, unreadable or overlong PDFs and a paused job', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    render(<ApplyModal job={job} onClose={vi.fn()} onSuccess={onSuccess} />);
    const cover = screen.getByLabelText(/Cover Letter/);
    const preview = screen.getByLabelText(/Paste text/);
    await user.type(cover, 'Keep my letter');
    await user.type(preview, 'Keep my text');
    upload({ type: 'application/pdf', size: 5 * 1024 * 1024 + 1 });
    await screen.findByText(/exceeds the 5 MB/);
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce({ profile: { rawText: '  ' } });
    upload();
    await screen.findByText(/No readable text/);
    request.mockRejectedValueOnce(new Error('Cannot read this PDF.'));
    upload();
    await screen.findByText(/Cannot read this PDF/);
    request.mockRejectedValueOnce(new Error('The extracted text exceeds 30,000 characters.'));
    upload();
    await screen.findByText(/exceeds 30,000/);
    expect(cover.value).toBe('Keep my letter');
    expect(preview.value).toBe('Keep my text');
    api.applications.create.mockRejectedValueOnce(new Error('Job is no longer open.'));
    await user.click(screen.getByRole('button', { name: 'Submit Application' }));
    await screen.findByText(/no longer open/);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(cover.value).toBe('Keep my letter');
    expect(preview.value).toBe('Keep my text');
  });
});

describe('skill matching', () => {
  function listings(account) {
    return (
      <MemoryRouter>
        <MatchingProvider key={account}>
          <Jobs />
        </MatchingProvider>
      </MemoryRouter>
    );
  }

  it('sends one page of IDs, displays zero, and clears account-specific state', async () => {
    const jobs = Array.from({ length: 51 }, (_, index) => ({ ...job, id: `job-${index}` }));
    api.jobs.list.mockImplementation(async ({ page, limit }) => ({
      total: jobs.length, jobs: jobs.slice((page - 1) * limit, page * limit),
    }));
    localStorage.setItem('hireonyx_resume_profile', 'legacy');
    request.mockResolvedValueOnce({ profile: { skills: ['React'], rawText: 'fictional private text' } });
    request.mockImplementation(async (url, { body }) => {
      expect(url).toBe('/api/ai/match-jobs');
      return { matches: body.jobIds.map(jobId => ({ jobId, matchScore: 0, aiAvailable: false })) };
    });
    const { rerender } = render(listings('account-a'));
    await screen.findByText('51 roles found');
    upload();
    await screen.findAllByText('Keyword match · 0%');
    expect(request.mock.calls[1][1].body).toEqual({
      profile: { skills: ['React'] }, useAI: false, jobIds: jobs.slice(0, 10).map(({ id }) => id),
    });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findAllByText('Keyword match · 0%');
    expect(request.mock.calls[2][1].body.jobIds).toEqual(jobs.slice(10, 20).map(({ id }) => id));
    rerender(listings('account-b'));
    await screen.findByText('51 roles found');
    expect(screen.queryByText(/React/)).toBeNull();
    expect(screen.queryAllByText(/0%/)).toHaveLength(0);
    expect(screen.queryByText(/Clear skills/)).toBeNull();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('discards a late parse result if the user signs out during an upload', async () => {
    api.jobs.list.mockResolvedValue({ jobs: [job], total: 1 });
    const pending = Promise.withResolvers();
    request.mockReturnValueOnce(pending.promise);
    const { rerender } = render(listings('account-a'));
    upload();
    const signal = request.mock.calls[0][1].signal;
    rerender(listings('account-b'));
    expect(signal.aborted).toBe(true);
    await act(async () => pending.resolve({ profile: { skills: ['Python'], rawText: 'Demo' } }));
    expect(screen.queryByText(/Python/)).toBeNull();
    expect(screen.queryByText(/Clear skills/)).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('shows unavailable after a match request fails, with no fabricated score', async () => {
    api.jobs.list.mockResolvedValueOnce({ jobs: [job], total: 1 });
    request.mockResolvedValueOnce({ profile: { skills: ['React'], rawText: 'React' } });
    request.mockRejectedValueOnce(new Error('Unavailable'));
    render(listings('account-a'));
    upload();
    await screen.findByText('Match unavailable');
    expect(screen.queryByText(/\d+%/)).toBeNull();
  });

  it('never requests AI without a separate choice and explains a blended score', async () => {
    const user = userEvent.setup();
    request.mockImplementation(async (url, { body }) => {
      if (url === '/api/ai/health') return { aiEnabled: true };
      return {
        match: { matchScore: body.useAI ? 74 : 50, keywordScore: 50, aiScore: body.useAI ? 90 : null, aiAvailable: body.useAI },
      };
    });
    const { rerender } = render(<WhyMatched key="one" skills={['React']} jobId="one" />);
    await screen.findByText('Keyword match · 50%');
    const externalCalls = () => request.mock.calls.filter(([, options]) => options.body?.useAI);
    expect(externalCalls()).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: /Share skills/ }));
    await screen.findByText('AI + keyword match · 74%');
    expect(screen.getByText(/40% keyword overlap .*60% AI estimate/)).toBeTruthy();
    expect(externalCalls()[0][1].body).toEqual({ jobId: 'one', profile: { skills: ['React'] }, useAI: true });
    rerender(<WhyMatched key="two" skills={['React']} jobId="two" />);
    await screen.findByText('Keyword match · 50%');
    expect(externalCalls()).toHaveLength(1);
  });

  it('returns to keyword mode if the model is unavailable', async () => {
    const user = userEvent.setup();
    request.mockImplementation(async url => url === '/api/ai/health'
      ? { aiEnabled: true }
      : { match: { matchScore: 50, keywordScore: 50, aiAvailable: false } });
    render(<WhyMatched skills={['React']} jobId="one" />);
    await user.click(await screen.findByRole('button', { name: /Share skills/ }));
    await waitFor(() => expect(screen.getByText(/AI unavailable/)).toBeTruthy());
    expect(screen.getByText('Keyword match · 50%')).toBeTruthy();
  });
});

describe('listing visibility and application status', () => {
  it('keeps closed applications in history without a dead public link', async () => {
    api.applications.mine.mockResolvedValueOnce({
      applications: [{ ...job, id: 'app-1', jobs: { ...job, available: false }, job_id: job.id, status: 'selected' }],
    });
    render(<MemoryRouter><MatchingProvider><SeekerDashboard /></MatchingProvider></MemoryRouter>);
    await screen.findByText('Engineer');
    expect(screen.getByText('Selected')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Engineer/ })).toBeNull();
  });

  it('does not display verification, invented scores or a second Apply button', async () => {
    api.jobs.getOne.mockResolvedValueOnce({ job });
    api.applications.check.mockResolvedValueOnce({ application: { id: 'app-1' } });
    render(
      <MemoryRouter initialEntries={['/jobs/job-1']}>
        <MatchingProvider><Routes><Route path="/jobs/:id" element={<JobDetail />} /></Routes></MatchingProvider>
      </MemoryRouter>
    );
    await screen.findByText('Application Submitted');
    expect(screen.queryByText(/Verified/i)).toBeNull();
    expect(screen.queryByText(/\d+%/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Apply/ })).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('supports title and location variants, legacy skill records and reset', async () => {
    const user = userEvent.setup();
    const jobs = [
      { ...job, title: 'ML Developer', location: 'Bengaluru', skills_required: [null, ['legacy'], 'Python'] },
      { ...job, id: 'job-2', title: 'Designer' },
    ];
    api.jobs.list.mockImplementation(async params => (
      params.search ? { jobs: [jobs[0]], total: 1 } : { jobs, total: 2 }
    ));
    render(<MemoryRouter><MatchingProvider><Jobs /></MatchingProvider></MemoryRouter>);
    await screen.findByText('2 roles found');
    await user.type(screen.getByRole('searchbox'), 'Python');
    await user.click(screen.getByRole('radio', { name: 'Bangalore' }));
    await user.click(screen.getByRole('radio', { name: 'Data & ML' }));
    expect(await screen.findByText('ML Developer')).toBeTruthy();
    expect(screen.queryByText('Designer')).toBeNull();
    expect(api.jobs.list.mock.lastCall[0]).toMatchObject({ search: 'Python', location: 'bangalore', role: 'data', page: 1 });
    await user.click(screen.getByRole('radio', { name: 'Engineering' }));
    expect(await screen.findByText('ML Developer')).toBeTruthy();
    await user.click(screen.getByText('Reset all'));
    expect(await screen.findByText('2 roles found')).toBeTruthy();
  });
});
