import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import MatchingProvider from '../src/components/ai/MatchingProvider';
import { api } from '../src/lib/api';
import { cities, jobsUrl } from '../src/lib/places';
import Jobs from '../src/pages/Jobs';
import JobDetail from '../src/pages/JobDetail';
import Locations from '../src/pages/Locations';

vi.mock('../src/context/AuthContext', () => ({ useAuth: () => ({ profile: null }) }));
vi.mock('../src/lib/api', () => ({
  api: { jobs: { list: vi.fn(), getOne: vi.fn() } },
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

it('offers a distinct destination and photo for each featured place', () => {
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
