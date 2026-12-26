import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../src/lib/api';
import MatchingProvider from '../src/components/ai/MatchingProvider';
import Jobs from '../src/pages/Jobs';

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 'candidate', role: 'seeker', email_verified: true } }),
}));
vi.mock('../src/lib/api', () => ({
  api: { jobs: { list: vi.fn() }, applications: { create: vi.fn() } },
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('keeps employer links out of saved jobs, PDF comparison and the application API', async () => {
  const external = {
    board:'sample', posting:'321', reviewed:'2026-12-23', title:'Analyst',
    company:'Sample Studio', location:'Pune', detail:'Hybrid', summary:'Review data.',
  };
  const result = { jobs:[], total:0, open_total:0, saved_total:0, employer_total:1 };
  api.jobs.list.mockResolvedValueOnce({ ...result, employer_jobs:[external] })
    .mockResolvedValueOnce({ ...result, employer_jobs:[] })
    .mockResolvedValueOnce({ ...result, employer_jobs:[external] });
  render(<MemoryRouter><MatchingProvider><Jobs /></MatchingProvider></MemoryRouter>);
  await screen.findByRole('link', {name:/Analyst at Sample Studio/});
  expect(document.querySelector('input[type=file]')).toBeNull();
  expect(screen.queryByRole('button',{name:/Compare your skills|Save job|Apply now/i})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Saved 0'}));
  await screen.findByText('Only jobs that accept applications on HireOnyx can be saved.');
  expect(api.jobs.list.mock.lastCall[0].view).toBe('saved');
  expect(screen.queryByRole('link',{name:/Analyst at Sample Studio/})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Open roles 1'}));
  await screen.findByRole('link',{name:/Analyst at Sample Studio/});
  expect(api.jobs.list.mock.lastCall[0].view).toBe('all');
  expect(api.applications.create).not.toHaveBeenCalled();
});

it('keeps later pages of employer links reachable even after the final native result', async () => {
  const external = {
    board:'sample', posting:'321', reviewed:'2026-12-23', title:'Analyst',
    company:'Sample Studio', location:'Pune', detail:'Hybrid', summary:'Review data.',
  };
  const result = { jobs:[], total:0, open_total:0, saved_total:0, employer_total:11 };
  api.jobs.list.mockResolvedValueOnce({ ...result, employer_jobs:[external] })
    .mockResolvedValueOnce({ ...result, employer_jobs:[{ ...external, posting:'322', title:'Coordinator' }] });
  render(<MemoryRouter><MatchingProvider><Jobs /></MatchingProvider></MemoryRouter>);
  await screen.findByRole('link', { name:/Analyst at Sample Studio/ });
  expect(api.jobs.list.mock.lastCall[0]).not.toHaveProperty('directory');
  fireEvent.click(screen.getByRole('button', { name:'Next' }));
  await screen.findByRole('link', { name:/Coordinator at Sample Studio/ });
  expect(api.jobs.list.mock.lastCall[0]).toMatchObject({ page:2, directory:'pages' });
  expect(screen.getByText('Page 2 of 2')).toBeTruthy();
  expect(screen.getByRole('button', { name:'Next' }).disabled).toBe(true);
  expect(screen.queryByText('No open roles yet')).toBeNull();
});
