import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import MoreRecords from '../src/components/MoreRecords';
import { collectPages, pagePath } from '../src/lib/listPages';
import useListPages from '../src/lib/useListPages';

afterEach(cleanup);

function List({ first, load }) {
  const { records, more } = useListPages(first, 'applications', load);
  return <>
    {records.map(row => <div key={row.id}>{row.name}</div>)}
    <MoreRecords more={more} label="applications" />
  </>;
}

function batch(page, has_more, ...ids) {
  return {
    pagination: { page, has_more, limit: 2 },
    applications: ids.map(id => ({ id, name: 'Applicant ' + id })),
  };
}

test('subsequent pages are requested on demand, retryable and suppress boundary duplicates', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error('Please retry'))
    .mockResolvedValueOnce(batch(2, false, 2, 3));
  render(<List first={batch(1, true, 1, 2)} load={load} />);
  expect(load).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toContain('first 2 applications');
  fireEvent.click(screen.getByText('Load more applications'));
  await screen.findByText('Please retry');
  expect(screen.getByText('Applicant 1')).toBeTruthy();
  fireEvent.click(screen.getByText('Load more applications'));
  await screen.findByText('Applicant 3');
  expect(load.mock.calls.map(args => args[0])).toEqual([2, 2]);
  expect(screen.getAllByText('Applicant 2')).toHaveLength(1);
  expect(screen.queryByRole('button')).toBeNull();
});

test('refreshing a private list aborts and discards a late page from the old list', async () => {
  let finish;
  const load = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<List first={batch(1, true, 1, 2)} load={load} />);
  fireEvent.click(screen.getByText('Load more applications'));
  expect(screen.getByRole('button').disabled).toBe(true);
  view.rerender(<List first={batch(1, false, 4)} load={load} />);
  expect(load.mock.calls[0][1].aborted).toBe(true);
  await act(async () => finish(batch(2, false, 3)));
  expect(screen.getByText('Applicant 4')).toBeTruthy();
  expect(screen.queryByText('Applicant 3')).toBeNull();
  expect(screen.queryByText('Applicant 1')).toBeNull();
});

test('complete selectors collect every page and reject a repeated page', async () => {
  expect(pagePath('/api/applications?summary=true', 1)).toBe('/api/applications?summary=true');
  expect(pagePath('/api/applications?summary=true', 2)).toBe('/api/applications?summary=true&page=2');
  const result = await collectPages(page => batch(page, page < 3, page), 'applications');
  expect(result.applications.map(row => row.id)).toEqual([1, 2, 3]);
  await expect(collectPages(() => batch(1, true, 1), 'applications')).rejects.toThrow(/refresh/);
});

test('company selectors deduplicate by membership and prefer the latest approval state', async () => {
  const result = await collectPages(page => ({
    pagination: { page, has_more: page === 1 },
    memberships: page === 1
      ? [{ membership_id: 'one', company_verified: true }, { membership_id: 'two', company_verified: true }]
      : [{ membership_id: 'two', company_verified: false }, { membership_id: 'three', company_verified: true }],
  }), 'memberships');
  expect(result.memberships.map(row => [row.membership_id, row.company_verified]))
    .toEqual([['one', true], ['two', false], ['three', true]]);
});

test('legacy summary rows without IDs remain distinct even with identical dates, jobs and statuses', async () => {
  const summary = { job_id: 'job', status: 'reviewing', applied_at: '2026-12-23T00:00:00Z' };
  const result = await collectPages(page => ({
    pagination: { page, has_more: page === 1 },
    applications: [{ ...summary }, { ...summary }],
  }), 'applications');
  expect(result.applications).toHaveLength(4);
});
