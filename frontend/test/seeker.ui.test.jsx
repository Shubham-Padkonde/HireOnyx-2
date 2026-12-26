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
  id: 'job-1', revision: 7, title: 'Engineer', company: 'Example', type: 'internship', location: 'Pune',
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

describe('PDF applications', () => {
  it('shows the submitting address and requires an explicit choice for a reviewer account', async () => {
    const user = userEvent.setup();
    const reviewer = { is_reviewer: true, email: 'reviewer@example.test' };
    api.applications.create.mockResolvedValueOnce({ application: { id: 'confirmed' } });
    render(<ApplyModal job={job} applicant={reviewer} onClose={vi.fn()} onSuccess={vi.fn()} />);
    expect(screen.getByText(reviewer.email)).toBeTruthy();
    await user.upload(screen.getByLabelText('Choose Resume (PDF)'), demoPDF());
    const submit = screen.getByRole('button', { name: 'Submit Application' });
    expect(submit.disabled).toBe(true);
    fireEvent.submit(submit.form);
    expect(api.applications.create).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: /my admin account/ }));
    await user.click(submit);
    expect(api.applications.create).toHaveBeenCalledTimes(1);
    expect(api.applications.create.mock.calls[0][0].has('email')).toBe(false);
  });

  it('uploads a single PDF only on submission, with a generic filename and optional letter', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    api.applications.create.mockResolvedValueOnce({ application: { id: 'app-1' } });
    render(<ApplyModal job={job} onClose={vi.fn()} onSuccess={onSuccess} />);
    const submit = screen.getByRole('button', { name: 'Submit Application' });
    expect(submit.disabled).toBe(true);
    expect(screen.getAllByRole('textbox')).toEqual([screen.getByLabelText(/Cover Letter/)]);
    await user.type(screen.getByLabelText(/Cover Letter/), 'Example letter');
    const pdf = demoPDF();
    await user.upload(screen.getByLabelText('Choose Resume (PDF)'), pdf);
    expect(screen.getByText('demo.pdf')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
    expect(api.applications.create).not.toHaveBeenCalled();
    await user.click(submit);
    const body = api.applications.create.mock.calls[0][0];
    expect(body).toBeInstanceOf(FormData);
    expect([...body.keys()].sort()).toEqual(['cover_letter', 'job_id', 'resume', 'revision']);
    expect(body.get('job_id')).toBe(job.id);
    expect(body.get('revision')).toBe('7');
    expect(body.get('cover_letter')).toBe('Example letter');
    expect(body.get('resume')).toMatchObject({ name: 'resume.pdf', type: 'application/pdf', size: pdf.size });
    expect(onSuccess).toHaveBeenCalledWith({ id: 'app-1' });
  });

  it('clears invalid replacements and never submits a removed file or multiple PDFs', async () => {
    const user = userEvent.setup();
    render(<ApplyModal job={job} onClose={vi.fn()} onSuccess={vi.fn()} />);
    const submit = screen.getByRole('button', { name: 'Submit Application' });
    upload();
    upload({ name: 'large.pdf', type: 'application/pdf', size: 5 * 1024 * 1024 + 1 });
    expect(screen.getByRole('alert').textContent).toMatch(/exceeds the 5 MB/);
    expect(screen.queryByText('demo.pdf')).toBeNull();
    expect(submit.disabled).toBe(true);
    for (const file of [
      new File(['sample'], 'example.txt', { type: 'application/pdf' }),
      new File(['sample'], 'example.pdf', { type: 'text/plain' }),
      new File([], 'empty.pdf', { type: 'application/pdf' }),
    ]) {
      upload(file);
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(submit.disabled).toBe(true);
    }
    const picker = screen.getByRole('button', { name: 'Choose Resume (PDF)' });
    fireEvent.drop(picker, { dataTransfer: { files: [demoPDF(), demoPDF()] } });
    expect(screen.getByRole('alert').textContent).toMatch(/one PDF/);
    fireEvent.drop(picker, { dataTransfer: { files: [demoPDF()] } });
    expect(submit.disabled).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Remove Resume' }));
    expect(submit.disabled).toBe(true);
    expect(screen.queryByText('demo.pdf')).toBeNull();
    await user.click(submit);
    expect(request).not.toHaveBeenCalled();
    expect(api.applications.create).not.toHaveBeenCalled();
  });

  it('preserves the letter after an unreadable PDF or paused job and lets the applicant replace the file', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    render(<ApplyModal job={job} onClose={vi.fn()} onSuccess={onSuccess} />);
    const cover = screen.getByLabelText(/Cover Letter/);
    await user.type(cover, 'Keep my letter');
    upload();
    api.applications.create.mockRejectedValueOnce(new Error('Cannot read this PDF.'))
      .mockRejectedValueOnce(new Error('Job is no longer open.'));
    const submit = screen.getByRole('button', { name: 'Submit Application' });
    await user.click(submit);
    await screen.findByText(/Cannot read this PDF/);
    upload(new File(['replacement file'], 'revised.pdf', { type: 'application/pdf' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('revised.pdf')).toBeTruthy();
    await user.click(submit);
    await screen.findByText(/no longer open/);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(cover.value).toBe('Keep my letter');
    expect(api.applications.create.mock.calls[1][0].get('resume').size).toBe('replacement file'.length);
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
    request.mockResolvedValueOnce({ profile: { skills: ['React'] } });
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

  it('allows matching errors without suggesting a text application or submitting a Resume', async () => {
    api.jobs.list.mockResolvedValue({ jobs: [job], total: 1 });
    render(listings('account-a'));
    await screen.findByText(job.title);
    for (const message of ['No readable text found.', 'The extracted text exceeds 30,000 characters.']) {
      request.mockRejectedValueOnce(new Error(message));
      upload();
      await screen.findByText(message, { exact: false });
      expect(screen.queryByText(/paste/i)).toBeNull();
    }
    expect(api.applications.create).not.toHaveBeenCalled();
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
  it('only labels the application count as a total once all pages have loaded', async () => {
    const application = { id: 'app-1', jobs: job, job_id: job.id, status: 'reviewing' };
    const second = { ...job, id: 'job-2', title: 'Analyst' };
    api.applications.mine.mockResolvedValueOnce({
      applications: [application], pagination: { page: 1, has_more: true },
    }).mockResolvedValueOnce({
      applications: [{ ...application, id: 'app-2', jobs: second, job_id: second.id }],
      pagination: { page: 2, has_more: false },
    });
    render(<MemoryRouter><MatchingProvider><SeekerDashboard /></MatchingProvider></MemoryRouter>);
    await screen.findByText('Engineer');
    expect(document.querySelector('.ap-counts').textContent).toContain('1 loaded');
    fireEvent.click(screen.getByRole('button', { name: 'Load more applications' }));
    await screen.findByText('Analyst');
    expect(document.querySelector('.ap-counts').textContent).toContain('2 total');
  });

  it('refreshes statuses on demand without resetting search or filters or submitting again', async () => {
    const application = { id: 'app-1', jobs: job, job_id: job.id, status: 'applied' };
    const pending = Promise.withResolvers();
    api.applications.mine.mockResolvedValueOnce({ applications: [application] })
      .mockReturnValueOnce(pending.promise);
    render(<MemoryRouter><MatchingProvider><SeekerDashboard /></MatchingProvider></MemoryRouter>);
    await screen.findByText('Engineer');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Pune' } });
    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'reviewing' } });
    expect(screen.getByText('No matching applications')).toBeTruthy();
    expect(api.applications.mine).toHaveBeenCalledTimes(1);
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    fireEvent.click(refresh);
    expect(refresh.disabled).toBe(true);
    fireEvent.click(refresh);
    await act(async () => pending.resolve({ applications: [{ ...application, status: 'reviewing' }] }));
    expect(screen.getByText('Reviewing')).toBeTruthy();
    expect(screen.getByRole('searchbox').value).toBe('Pune');
    expect(screen.getByLabelText('Filter by status').value).toBe('reviewing');
    expect(refresh.disabled).toBe(false);
    expect(api.applications.mine).toHaveBeenCalledTimes(2);
    expect(api.applications.create).not.toHaveBeenCalled();
  });

  it('retains the previous list after a failed refresh and retries without reloading the page', async () => {
    const application = { id: 'app-1', jobs: job, job_id: job.id, status: 'reviewing' };
    api.applications.mine.mockResolvedValueOnce({ applications: [application] })
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ applications: [{ ...application, status: 'selected' }] });
    render(<MemoryRouter><MatchingProvider><SeekerDashboard /></MatchingProvider></MemoryRouter>);
    await screen.findByText('Reviewing');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Offline');
    expect(screen.getByText('Reviewing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('Selected');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.applications.mine).toHaveBeenCalledTimes(3);
  });

  it('keeps closed applications in history without a dead public link', async () => {
    api.applications.mine.mockResolvedValueOnce({
      applications: [{ ...job, id: 'app-1', jobs: { ...job, available: false }, job_id: job.id, status: 'selected' }],
    });
    render(<MemoryRouter><MatchingProvider><SeekerDashboard /></MatchingProvider></MemoryRouter>);
    await screen.findByText('Engineer');
    expect(screen.getByText('Selected')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Engineer/ })).toBeNull();
  });

  it('shows the Indian calendar dates for both a listing and a submission across IST midnight', async () => {
    api.jobs.getOne.mockResolvedValueOnce({ job: { ...job, created_at: '2026-12-21T18:29:59Z' } });
    api.applications.check.mockResolvedValueOnce({ application: { id: 'app-1', applied_at: '2026-12-21T18:30:00Z' } });
    render(
      <MemoryRouter initialEntries={['/jobs/job-1']}>
        <MatchingProvider><Routes><Route path="/jobs/:id" element={<JobDetail />} /></Routes></MatchingProvider>
      </MemoryRouter>
    );
    await screen.findByText('Application Submitted');
    expect(screen.getByText('Posted 21 Dec 2026')).toBeTruthy();
    expect(screen.getByText('22 Dec 2026')).toBeTruthy();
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

describe('confirming application status on an unreliable connection', () => {
  function openListing() {
    render(
      <MemoryRouter initialEntries={['/jobs/job-1']}>
        <MatchingProvider><Routes><Route path="/jobs/:id" element={<JobDetail />} /></Routes></MatchingProvider>
      </MemoryRouter>
    );
  }

  it.each([undefined, '1', 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'withholds actions when the displayed listing revision is invalid (%j)', async revision => {
      api.jobs.getOne.mockResolvedValueOnce({ job: { ...job, revision } });
      openListing();
      await screen.findByRole('button', { name: 'Review updated job' });
      expect(screen.queryByRole('button', { name: 'Apply Now' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Report job' })).toBeNull();
      expect(api.applications.check).not.toHaveBeenCalled();
      expect(api.applications.create).not.toHaveBeenCalled();
    }
  );

  it('discards a stale draft and requires a fresh decision and file after reviewing the updated listing', async () => {
    const updated = { ...job, title: 'Updated role', description: 'Updated responsibilities', revision: 8 };
    api.jobs.getOne.mockResolvedValueOnce({ job }).mockResolvedValueOnce({ job: updated });
    api.applications.check.mockResolvedValue({ application: null });
    api.applications.create
      .mockRejectedValueOnce(Object.assign(new Error('Listing changed.'), { status: 409, code: 'LISTING_CHANGED' }))
      .mockResolvedValueOnce({ application: { id: 'app-1' } });
    openListing();
    fireEvent.click(await screen.findByRole('button', { name: 'Apply Now' }));
    upload();
    fireEvent.change(screen.getByLabelText(/Cover Letter/), { target: { value: 'Previous draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Application' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Your application was not sent');
    expect(api.applications.create.mock.calls[0][0].get('revision')).toBe('7');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply Now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Report job' })).toBeNull();
    expect(api.jobs.getOne).toHaveBeenCalledTimes(1);
    expect(api.applications.check).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Review updated job' }));
    await screen.findByRole('heading', { name: updated.title });
    expect(screen.getByText(updated.description)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Apply Now' }));
    expect(api.applications.check).toHaveBeenCalledTimes(2);
    expect(api.applications.create).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/Cover Letter/).value).toBe('');
    const submit = screen.getByRole('button', { name: 'Submit Application' });
    expect(submit.disabled).toBe(true);
    upload();
    fireEvent.click(submit);
    await screen.findByText('Application Submitted');
    const second = api.applications.create.mock.calls[1][0];
    expect(second.get('revision')).toBe('8');
    expect(second.has('cover_letter')).toBe(false);
  });

  it('lets the user recheck a status without losing the listing or submitting a document', async () => {
    api.jobs.getOne.mockResolvedValueOnce({ job });
    api.applications.check.mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ application: { id: 'app-1', job_id: job.id } });
    openListing();
    const retry = await screen.findByRole('button', { name: 'Check again' });
    expect(screen.queryByRole('button', { name: 'Apply Now' })).toBeNull();
    fireEvent.click(retry);
    await screen.findByText('Application Submitted');
    expect(api.jobs.getOne).toHaveBeenCalledTimes(1);
    expect(api.applications.check).toHaveBeenCalledTimes(2);
    expect(api.applications.create).not.toHaveBeenCalled();
  });

  it.each([{ outcomeUnknown: true }, { status: 409 }, { status: 503 }])(
    'checks the existing application before re-uploading a PDF after %j', async error => {
      const onSuccess = vi.fn();
      const existing = { id: 'app-1', job_id: job.id };
      api.applications.create.mockRejectedValueOnce(Object.assign(new Error('Check your application.'), error));
      api.applications.check.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ application: existing });
      render(<ApplyModal job={job} onClose={vi.fn()} onSuccess={onSuccess} />);
      upload();
      fireEvent.click(screen.getByRole('button', { name: 'Submit Application' }));
      const confirm = await screen.findByRole('button', { name: 'Check submission' });
      expect(screen.queryByRole('button', { name: 'Submit Application' })).toBeNull();
      expect(api.applications.check).not.toHaveBeenCalled();
      fireEvent.click(confirm);
      await screen.findByText(/Check again before submitting/);
      expect(onSuccess).not.toHaveBeenCalled();
      fireEvent.click(confirm);
      await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(existing, true));
      expect(api.applications.check).toHaveBeenCalledWith(job.id);
      expect(api.applications.create).toHaveBeenCalledTimes(1);
    }
  );

  it('preserves the draft and waits for an explicit retry after confirming no record exists', async () => {
    const onSuccess = vi.fn();
    const saved = { id: 'app-1', job_id: job.id };
    api.applications.create.mockResolvedValueOnce({}).mockResolvedValueOnce({ application: saved });
    api.applications.check.mockResolvedValueOnce({ application: null });
    render(<ApplyModal job={job} onClose={vi.fn()} onSuccess={onSuccess} />);
    upload();
    const letter = screen.getByLabelText(/Cover Letter/);
    fireEvent.change(letter, { target: { value: 'Demo letter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Application' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Check submission' }));
    const retry = await screen.findByRole('button', { name: 'Submit Application' });
    expect(letter.value).toBe('Demo letter');
    expect(retry.disabled).toBe(false);
    expect(api.applications.create).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(saved));
    expect(api.applications.create.mock.calls[1][0].get('cover_letter')).toBe('Demo letter');
  });
});
