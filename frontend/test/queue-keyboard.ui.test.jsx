import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { api, request } from '../src/lib/api';
import Admin from '../src/pages/Admin';
import Candidates from '../src/pages/recruiter/Candidates';
import Listings from '../src/pages/recruiter/Listings';

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({ profile: { id: 'reviewer', email: 'reviewer@example.test', is_reviewer: true }, adminActive: true }),
}));
vi.mock('../src/lib/api', () => ({
  request: vi.fn(),
  api: { applications: { recruiterAll: vi.fn(), getOne: vi.fn(), updateStatus: vi.fn() } },
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test('admin can clear an empty result from the keyboard and page back to the result count', async () => {
  request.mockResolvedValue({ jobs: Array.from({ length: 13 }, (_, i) => ({
    id: String(i), title: 'Role ' + i, company: 'Example', company_verified: true, review_status: 'pending',
  })) });
  render(<MemoryRouter initialEntries={['/jobs']}><Admin /></MemoryRouter>);
  const search = await screen.findByRole('searchbox');
  search.focus();
  fireEvent.change(search, { target: { value: 'missing' } });
  expect(screen.getByText('No records match these filters.')).toBeTruthy();
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(search.value).toBe('');
  expect(document.activeElement).toBe(search);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(document.activeElement).toBe(screen.getByText('13 of 13 records'));
  expect(screen.getByText('Role 12')).toBeTruthy();
  expect(request).toHaveBeenCalledOnce();
});

test('clearing job filters places focus back in the listing search field', () => {
  const jobs = [{ title: 'Operator', id: 'one', company: 'Example', review_status: 'pending', is_active: true }];
  render(<MemoryRouter><Listings jobs={jobs} reload={vi.fn()} /></MemoryRouter>);
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'missing' } });
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(search.value).toBe('');
  expect(document.activeElement).toBe(search);
  expect(screen.getByText('Operator')).toBeTruthy();
});

test('closing a candidate after a status change restores search focus when the filtered row disappears', async () => {
  const application = { id: 'one', job_title: 'Operator', status: 'applied', profiles: { full_name: 'Example Person' } };
  api.applications.recruiterAll.mockResolvedValue({ applications: [application] });
  api.applications.getOne.mockResolvedValue({ application });
  api.applications.updateStatus.mockResolvedValue({ application: { ...application, status: 'reviewing' } });
  render(<MemoryRouter initialEntries={['/recruiter/candidates?status=applied']}><Candidates /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: /View application from/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Mark reviewing' }));
  await screen.findByText('No candidates match these filters.');
  fireEvent.click(screen.getByRole('button', { name: 'Close application' }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('searchbox')));
});
