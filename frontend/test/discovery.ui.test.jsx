import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import MatchingProvider from '../src/components/ai/MatchingProvider';
import { api } from '../src/lib/api';
import { cities, jobsUrl } from '../src/lib/places';
import Home from '../src/pages/Home';
import Jobs from '../src/pages/Jobs';
import JobDetail from '../src/pages/JobDetail';
import Locations from '../src/pages/Locations';

vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: null }) }));
vi.mock('../src/lib/api', () => ({
  api: { jobs: { list: vi.fn(), getOne: vi.fn(), locations: vi.fn(async () => ({ counts: {} })) } },
}));

const job = {
  id: 'opening', company: 'Example', title: 'Design Engineer', location: 'Bengaluru',
  type: 'full-time', description: 'Build tools for teams.',
};
function visit(path) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <MatchingProvider>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/locations" element={<Locations />} />
          <Route path="/jobs" element={<Jobs />} />
          <Route path="/jobs/:id" element={<JobDetail />} />
        </Routes>
      </MatchingProvider>
    </MemoryRouter>
  );
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('takes both search fields from the home page to the correct results, including aliases', async () => {
  api.jobs.list.mockResolvedValueOnce({ jobs: [] }).mockResolvedValueOnce({ total: 1, jobs: [job] });
  visit('/');
  await screen.findByText(/No open listings yet/);
  fireEvent.change(screen.getByRole('searchbox', { name: 'Job title, skill or company' }), { target: { value: ' C++ & SQL ' } });
  fireEvent.change(screen.getByLabelText('Location'), { target: { value: '  Bangalore ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Find jobs' }));
  await screen.findByText(job.title);
  expect(api.jobs.list.mock.lastCall[0]).toMatchObject({ search: 'C++ & SQL', location: 'Bengaluru', page: 1 });
});

it('keeps jobs and every city reachable on the home page without moving the location rail', async () => {
  api.jobs.list.mockResolvedValueOnce({ jobs: [job] });
  visit('/');
  expect((await screen.findByRole('link', { name: /Design Engineer/ })).getAttribute('href')).toBe('/jobs/opening');
  const places = within(screen.getByRole('region', { name: 'By location' }));
  for (const city of cities) {
    const link = places.getByRole('link', { name: city });
    expect(link.getAttribute('href')).toBe(jobsUrl('', city));
    expect(link.querySelector('img')).toBeTruthy();
  }
  expect(places.getByRole('link', { name: 'All locations' }).getAttribute('href')).toBe('/locations');
});

it('advances the displayed hiring guide chapter when the handbook is activated', async () => {
  api.jobs.list.mockResolvedValueOnce({ jobs: [] });
  visit('/');
  await screen.findByText(/No open listings yet/);
  const next = screen.getByRole('button', { name: 'Show next chapter, Track your application' });
  fireEvent.click(next);
  expect(screen.getByRole('button', { name: 'Track your application' }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('button', { name: 'Compare your skills' }).getAttribute('aria-expanded')).toBe('false');
});

it('offers a distinct destination and photo for each featured place', () => {
  api.jobs.locations.mockReturnValueOnce(new Promise(() => {}));
  visit('/locations');
  const pictures = cities.map(city => {
    const link = screen.getByRole('link', { name: city });
    expect(link.getAttribute('href')).toBe(jobsUrl('', city));
    const image = link.querySelector('img');
    return [image.src, image.style.left, image.style.top].join('/');
  });
  expect(new Set(pictures).size).toBe(cities.length);
  expect(jobsUrl(' C++ & SQL ', ' BANGALORE ')).toBe('/jobs?q=C%2B%2B+%26+SQL&location=Bengaluru');
});

it('describes known totals without substituting a zero for a missing count', async () => {
  api.jobs.locations.mockResolvedValueOnce({ counts: { Bengaluru: 1, Pune: 0, Remote: 5, Mumbai: -1 } });
  visit('/locations');
  await screen.findByText('1 open role');
  for (const [city, label] of [['Bengaluru','1 open role'], ['Pune','No open roles yet'], ['Remote','5 open roles']]) {
    const card = screen.getByRole('link', { name: city });
    expect(document.getElementById(card.getAttribute('aria-describedby')).textContent).toBe(label);
  }
  for (const city of ['Mumbai', 'Delhi']) {
    expect(screen.getByRole('link', { name: city }).hasAttribute('aria-describedby')).toBe(false);
  }
});

it('keeps the location index usable if the totals service is offline', async () => {
  api.jobs.locations.mockRejectedValueOnce(new Error('Offline'));
  visit('/locations');
  const pune = await screen.findByRole('link', { name: 'Pune' });
  expect(pune.getAttribute('href')).toBe('/jobs?location=Pune');
  expect(screen.queryByText('No open roles yet')).toBeNull();
});

it('keeps an unlisted city visible with no matches and offers a fresh remote search', async () => {
  api.jobs.list.mockResolvedValueOnce({ total: 0, jobs: [] })
    .mockResolvedValueOnce({ total: 1, jobs: [{ ...job, location: 'Remote' }] });
  visit('/locations');
  const city = screen.getByLabelText('City or region');
  fireEvent.change(city, { target: { value: '  Jaipur  ' } });
  fireEvent.submit(city.form);
  await screen.findByText('No roles match your search.');
  expect(screen.getByText('Jobs in Jaipur')).toBeTruthy();
  expect(document.querySelector('.hx-picture img').getAttribute('src')).toBe('/images/team.webp');
  expect(api.jobs.list.mock.calls[0][0].location).toBe('Jaipur');
  fireEvent.click(screen.getByText('Browse remote jobs'));
  await screen.findByText(job.title);
  expect(api.jobs.list.mock.lastCall[0]).toMatchObject({ location: 'remote', page: 1, search: '', types: '' });
});

it('restores keywords, city, job types and page when returning from a job', async () => {
  api.jobs.list.mockResolvedValue({ total: 17, jobs: [job] });
  api.jobs.getOne.mockResolvedValue({ job });
  visit('/jobs?q=Design&location=Bengaluru&type=full-time&type=contract&page=2');
  fireEvent.click(await screen.findByText(job.title));
  await screen.findByText('About the role');
  fireEvent.click(screen.getByText('All jobs'));
  await screen.findByText(job.title);
  expect(api.jobs.list.mock.lastCall[0]).toMatchObject({
    location: 'Bengaluru', search: 'Design', types: 'full-time,contract', page: 2,
  });
});

it('links job skills and locations to safe searches and keeps other roles separate', async () => {
  api.jobs.getOne.mockResolvedValue({ job: {
    ...job, location: 'Mysuru & Coorg', skills_required: ['C++', 'C++', 'R&D'],
  } });
  api.jobs.list.mockResolvedValue({ jobs: [job, { ...job, id: 'two', title: 'UX Engineer' }] });
  visit('/jobs/opening');
  const other = await screen.findByRole('link', { name: /UX Engineer/ });
  expect(other.getAttribute('href')).toBe('/jobs/two');
  expect(screen.getAllByText(job.title)).toHaveLength(1);
  expect(screen.getByText('Not listed')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'C++' }).getAttribute('href')).toBe('/jobs?q=C%2B%2B');
  expect(screen.getByRole('link', { name: 'R&D' }).getAttribute('href')).toBe('/jobs?q=R%26D');
  const location = screen.getByRole('link', { name: /Jobs in Mysuru/ });
  expect(location.getAttribute('href')).toBe('/jobs?location=Mysuru+%26+Coorg');
  expect(location.querySelector('img').getAttribute('src')).toBe('/images/team.webp');
});

it('does not block the application when additional roles are unavailable', async () => {
  api.jobs.getOne.mockResolvedValue({ job: { ...job, location: 'Remote', salary_min: 35000 } });
  api.jobs.list.mockRejectedValue(new Error('Listings unavailable'));
  visit('/jobs/opening');
  expect((await screen.findByRole('link', { name: 'Sign in to Apply' })).getAttribute('href')).toBe('/login');
  expect(screen.getByText('From ₹35,000')).toBeTruthy();
  expect(screen.queryByText('More open roles')).toBeNull();
  expect(screen.getByRole('link', { name: 'Remote jobs' }).getAttribute('href')).toBe('/jobs?location=Remote');
});

it('copies the public job URL without query parameters or fragments', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  try {
    api.jobs.getOne.mockResolvedValue({ job });
    api.jobs.list.mockResolvedValue({ jobs: [job] });
    visit('/jobs/opening?source=personal#private');
    fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(window.location.origin + '/jobs/opening');
    expect(screen.queryByText('More open roles')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('shows Remote once per listing and keeps distinct city and work type information', async () => {
  api.jobs.list.mockResolvedValue({ total: 3, jobs: [
    { ...job, type: 'remote', location: 'Remote' },
    { ...job, id: 'next', type: 'remote', location: 'Pune', title: 'Editor' },
    { ...job, id: 'third', location: 'Remote', title: 'Animator' },
  ] });
  visit('/');
  const first = await screen.findByRole('link', { name: /Design Engineer/ });
  expect(within(first).getAllByText('Remote')).toHaveLength(1);
  expect(screen.getByRole('link', { name: /Editor.*Pune.*Remote/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /Animator.*Remote.*Full-time/ })).toBeTruthy();
});

it('keeps city and pay order when the monthly target changes and when removing just that target', async () => {
  api.jobs.list.mockResolvedValue({ jobs: [job], total: 1 });
  visit('/jobs?location=Bengaluru&minSalary=45000&sort=salary');
  await screen.findByText(job.title);
  expect(api.jobs.list.mock.lastCall[0]).toMatchObject({ minSalary: 45000, sort: 'salary', location: 'Bengaluru' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Monthly target' }), { target: { value: '80000' } });
  await screen.findByText(job.title);
  expect(api.jobs.list.mock.lastCall[0]).toMatchObject({ minSalary: 80000, page: 1, sort: 'salary' });
  fireEvent.click(screen.getByRole('button', { name: /Remove pay filter/ }));
  await screen.findByText(job.title);
  expect(api.jobs.list.mock.lastCall[0].minSalary).toBeUndefined();
  expect(api.jobs.list.mock.lastCall[0]).toMatchObject({ sort: 'salary', location: 'Bengaluru' });
});

it('does not describe a whole city as empty if a pay target limits the results', async () => {
  api.jobs.list.mockResolvedValue({ jobs: [], total: 0 });
  visit('/jobs?location=Pune&minSalary=120000');
  expect(await screen.findByText('Try a different keyword or remove a filter.')).toBeTruthy();
  expect(screen.queryByText('There are no open listings here right now.')).toBeNull();
});

it('returns focus to job search after clearing an empty result', async () => {
  api.jobs.list.mockResolvedValue({ total: 0, jobs: [] });
  visit('/jobs?location=Jaipur&type=internship');
  fireEvent.click(await screen.findByRole('button', { name: 'Clear all filters' }));
  await screen.findByText('No open roles yet');
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  expect(api.jobs.list.mock.lastCall[0]).toMatchObject({ location: '', types: '', page: 1 });
});

const outside = {
  company: 'Example Studio', board: 'example', posting: '1234', reviewed: '2026-12-23',
  title: 'Studio Designer', location: 'Mumbai', detail: 'Hybrid', summary: 'Design a product.',
};

it.each(['/', '/jobs'])('shows employer-only results without a false empty state on %s', async path => {
  api.jobs.list.mockResolvedValueOnce({ jobs: [], total: 0, employer_jobs: [outside], employer_total: 1 });
  visit(path);
  const link = await screen.findByRole('link', { name: /Studio Designer at Example Studio/ });
  expect(link.getAttribute('href')).toBe('https://job-boards.greenhouse.io/example/jobs/1234');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(link.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(screen.queryByText(/No open roles yet|No open listings yet|No roles match/)).toBeNull();
  expect(within(link.closest('article')).queryByRole('button')).toBeNull();
  if (path === '/jobs') expect(screen.getByText('1 role found')).toBeTruthy();
});

it('keeps internal navigation and contact with employers separate when links and reviewed jobs coexist', async () => {
  api.jobs.list.mockResolvedValueOnce({ jobs: [job], total: 1, employer_jobs: [outside], employer_total: 1 });
  visit('/jobs');
  await screen.findByText('2 roles found');
  expect(screen.getByRole('link', { name: /Design Engineer/ }).getAttribute('href')).toBe('/jobs/opening');
  expect(screen.getByRole('link', { name: /Studio Designer/ }).getAttribute('href')).toContain('/example/jobs/1234');
  expect(api.jobs.getOne).not.toHaveBeenCalled();
});
