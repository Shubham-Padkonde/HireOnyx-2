import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import toast from 'react-hot-toast';
import { api } from '../src/lib/api';
import { AuthContext } from '../src/context/AuthContext';
import { createSavedWrites } from '../src/components/jobs/savedWrites';
import MatchingProvider from '../src/components/ai/MatchingProvider';
import Jobs from '../src/pages/Jobs';

vi.mock('../src/lib/api', () => ({
  api: { jobs: { list: vi.fn(), save: vi.fn(), saved: vi.fn() } },
}));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const job = {
  id: 'opening', title: 'Transit designer', company: 'Example Studio', location: 'Pune',
  type: 'internship', saved: false,
};
const open = { jobs: [job], total: 1, open_total: 1, saved_total: 0 };
const saved = { ...open, jobs: [{ ...job, saved: true }], saved_total: 1 };

function visit(path = '/jobs') {
  const session = { profile: { role: 'seeker', id: 'candidate' }, savedWrites: createSavedWrites() };
  return render(
    <AuthContext.Provider value={session}>
      <MemoryRouter initialEntries={[path]}><MatchingProvider><Jobs /></MatchingProvider></MemoryRouter>
    </AuthContext.Provider>
  );
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('updates the bookmark and total immediately, blocks repeats and rolls back a failed write in place', async () => {
  const pending = Promise.withResolvers();
  api.jobs.list.mockResolvedValueOnce(open);
  api.jobs.save.mockReturnValueOnce(pending.promise);
  visit();
  const button = await screen.findByRole('button', { name: /Save job · Transit designer/ });
  button.focus();
  fireEvent.click(button);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(screen.getByRole('button', { name: 'Saved 1' })).toBeTruthy();
  fireEvent.click(button);
  expect(api.jobs.save).toHaveBeenCalledTimes(1);
  expect(api.jobs.save).toHaveBeenCalledWith(job.id, true);
  await act(async () => pending.reject(new Error('Try again later')));
  expect(button.getAttribute('aria-pressed')).toBe('false');
  expect(button.getAttribute('aria-busy')).toBe('false');
  expect(screen.getByRole('button', { name: 'Saved 0' })).toBeTruthy();
  expect(document.activeElement).toBe(button);
  expect(toast.error).toHaveBeenCalledWith('Try again later');
});

it('reads the authoritative state after a lost response without replaying a save or double counting it', async () => {
  api.jobs.list.mockResolvedValueOnce(open);
  api.jobs.save.mockRejectedValueOnce(Object.assign(new Error('Timeout'), { outcomeUnknown: true }));
  api.jobs.saved.mockResolvedValueOnce({ saved: true });
  visit();
  const button = await screen.findByRole('button', { name: /Save job · Transit designer/ });
  fireEvent.click(button);
  await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('false'));
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Saved 1' })).toBeTruthy();
  expect(api.jobs.save).toHaveBeenCalledTimes(1);
  expect(api.jobs.saved).toHaveBeenCalledWith(job.id);
});

it('waits for a pending save on navigation before reloading the shortlist', async () => {
  const pending = Promise.withResolvers();
  api.jobs.list.mockResolvedValueOnce(open).mockResolvedValueOnce(saved);
  api.jobs.save.mockReturnValueOnce(pending.promise);
  visit();
  fireEvent.click(await screen.findByRole('button', { name: /Save job · Transit designer/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Saved 1' }));
  await screen.findByText('Loading…');
  expect(api.jobs.list).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve({ saved: true }));
  await screen.findByRole('button', { name: /Remove from saved jobs · Transit designer/ });
  expect(api.jobs.list.mock.lastCall[0].view).toBe('saved');
  expect(toast.success).not.toHaveBeenCalled();
});

it('keeps pending removals visible in Saved until confirmation and recovers from a rejected removal', async () => {
  const pending = Promise.withResolvers();
  api.jobs.list.mockResolvedValueOnce(saved);
  api.jobs.save.mockReturnValueOnce(pending.promise);
  visit('/jobs?view=saved');
  const button = await screen.findByRole('button', { name: /Remove from saved jobs · Transit designer/ });
  fireEvent.click(button);
  expect(button.getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByRole('button', { name: 'Saved 0' })).toBeTruthy();
  expect(screen.getByText(job.title)).toBeTruthy();
  await act(async () => pending.reject(new Error('Try again later')));
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Saved 1' })).toBeTruthy();
  expect(api.jobs.list).toHaveBeenCalledTimes(1);
});
