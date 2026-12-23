import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { api } from '../src/lib/api';
import Listings from '../src/pages/recruiter/Listings';

vi.mock('../src/lib/api', () => ({ api: { jobs: { update: vi.fn() } } }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function listing(title, overrides = {}) {
  return {
    title, id: title.toLowerCase(), company: 'Sample', location: 'Pune', type: 'full-time',
    description: 'Full job description', requirements: 'React', created_at: '2026-11-01T00:00:00Z',
    company_verified: true, review_status: 'approved', is_active: true, application_count: 1,
    ...overrides,
  };
}

function show(jobs) {
  const reload = vi.fn();
  render(<MemoryRouter><Listings compact jobs={jobs} reload={reload} /></MemoryRouter>);
  return reload;
}

const lane = name => within(screen.getByRole('region', { name: name + ' listings' }));

test('keyboard expansion reaches the first new job and Escape restores its Manage button', async () => {
  const user = userEvent.setup();
  show(['Designer', 'Developer', 'Writer', 'Analyst'].map(name => listing(name)));
  const more = lane('Open').getByRole('button', { name: 'Show 2 more open listings' });
  more.focus();
  await user.keyboard('{Enter}');
  const writer = within(screen.getByRole('article', { name: 'Writer' }));
  expect(document.activeElement).toBe(writer.getByRole('heading', { name: 'Writer' }));
  await user.tab();
  expect(document.activeElement).toBe(writer.getByRole('link', { description: 'Writer Sample' }));
  await user.tab();
  const manage = writer.getByRole('button', { name: /Manage Writer/ });
  expect(document.activeElement).toBe(manage);
  await user.keyboard('{Enter}{Tab}');
  expect(document.activeElement).toBe(writer.getByRole('button', { name: 'Pause' }));
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(manage);
  expect(manage.getAttribute('aria-expanded')).toBe('false');
  expect(writer.queryByRole('button', { name: 'Pause' })).toBeNull();
});

test('the board groups all jobs before limiting each lane and preserves review and access restrictions', () => {
  show([
    ...['Designer', 'Developer', 'Writer', 'Analyst', 'Architect'].map(name => listing(name)),
    listing('Editor', { review_status: 'pending', is_active: false }),
    listing('Manager', { company_verified: false }),
    listing('Assistant', { is_active: false, application_count: 3 }),
    listing('Researcher', { review_status: 'rejected', can_resubmit: true, review_reason: 'Add salary' }),
    listing('Accountant', { review_status: 'revoked' }),
  ]);

  const open = lane('Open');
  expect(open.getByRole('heading', { name: 'Open 5' })).toBeTruthy();
  expect(open.queryByText('Architect')).toBeNull();
  fireEvent.click(open.getByRole('button', { name: /Show 3 more/ }));
  expect(open.getByText('Architect')).toBeTruthy();
  const pending = lane('Awaiting review');
  expect(pending.getByText('Also paused')).toBeTruthy();
  expect(pending.getByText('Check company access')).toBeTruthy();
  expect(pending.queryByRole('link')).toBeNull();
  expect(lane('Paused').getByRole('link', { name: 'Applicants (3)' }).getAttribute('href'))
    .toBe('/recruiter/jobs/assistant/applicants');
  const rejected = lane('Rejected');
  expect(rejected.getByText('Add salary')).toBeTruthy();
  fireEvent.click(rejected.getByRole('button', { name: /Manage Researcher/ }));
  expect(rejected.getByRole('link', { name: 'Edit and resubmit' }).getAttribute('href'))
    .toBe('/post-job?resubmit=researcher');
  const revoked = lane('Revoked');
  fireEvent.click(revoked.getByRole('button', { name: /Manage Accountant/ }));
  expect(revoked.queryByRole('link')).toBeNull();
  expect(revoked.queryByRole('button', { name: /Pause|Resume/ })).toBeNull();
});

test('search and status filters compose, and Resume updates only the selected listing', async () => {
  const reload = show([
    listing('Manager'), listing('Senior Manager', { is_active: false }), listing('Writer', { is_active: false }),
  ]);
  api.jobs.update.mockResolvedValueOnce({ success: true });
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'manager' } });
  fireEvent.change(screen.getByLabelText('Filter job listings'), { target: { value: 'Paused' } });
  expect(screen.queryByText('Writer')).toBeNull();
  expect(screen.queryByText('Manager')).toBeNull();
  const paused = lane('Paused');
  fireEvent.click(paused.getByRole('button', { name: /Manage Senior Manager/ }));
  expect(paused.getByText('Full job description')).toBeTruthy();
  fireEvent.click(paused.getByRole('button', { name: 'Resume' }));
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(api.jobs.update).toHaveBeenCalledExactlyOnceWith('senior manager', { is_active: true });
});
