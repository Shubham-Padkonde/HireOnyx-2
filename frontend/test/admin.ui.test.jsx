import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Admin from '../src/pages/Admin';
import { useAuth } from '../src/context/AuthContext';
import { request } from '../src/lib/api';

vi.mock('../src/context/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../src/lib/api', () => ({ request: vi.fn() }));

const account = {
  id: 'owner', full_name: 'Demo Recruiter', email: 'demo@example.test', is_reviewer: false, account_revision: 3,
  email_verified: true, disabled_at: null, can_review: true,
  memberships: [{
    membership_id: 'link', review_status: 'pending', company: 'Demo Studio', revision: 2, position: 'Recruiter',
    website: 'https://example.test', evidence: 'Submitted authority statement', can_review: true,
  }],
};
const job = {
  id: 'role', title: 'Junior developer', company: 'Demo Studio', company_verified: true, is_active: true,
  type: 'internship', review_status: 'pending', revision: 1, recruiter_email: account.email, can_review: true,
  recruiter_id: account.id, recruiter_name: account.full_name, description: 'Write tests.', requirements: 'CSS and SQL.',
};
const report = {
  id: 'flag', category: 'fee_request', details: 'A deposit was requested. <a href="#">Untrusted</a>',
  created_at: '2026-01-05', status: 'pending', can_review: true, can_revoke: true, job: { ...job, revision: 4, review_status: 'approved' },
};
const reviewer = { id: 'admin', email: 'reviewer@example.test', is_reviewer: true };
const auth = { profile: reviewer, adminActive: true, unlockAdmin: vi.fn(), lockAdmin: vi.fn(), logout: vi.fn() };
const renderPage = path => render(
  <MemoryRouter initialEntries={['/admin' + path]}>
    <Routes>
      <Route path="/admin/*" element={<Admin />} />
      <Route path="/" element={<p>Public home</p>} />
    </Routes>
  </MemoryRouter>
);
const button = (name, scope = screen) => scope.getByRole('button', { name });
const open = async (user, name) => {
  await user.click(await screen.findByRole('button', { name }));
  return within(screen.getByRole('dialog'));
};
const writes = () => request.mock.calls.filter(([, options]) => options.method === 'PATCH');
const setReason = value => fireEvent.change(screen.getByLabelText('Decision reason'), { target: { value } });

beforeEach(() => {
  vi.resetAllMocks();
  useAuth.mockReturnValue(auth);
});
afterEach(cleanup);

test('unauthorized users cannot see admin records', async () => {
  useAuth.mockReturnValue({ ...auth, profile: { is_reviewer: false } });
  renderPage('/recruiters');
  await screen.findByText('Public home');
  expect(request).not.toHaveBeenCalled();
});

test('the locked admin page fetches no records and clears a rejected code', async () => {
  const user = userEvent.setup();
  useAuth.mockReturnValue({ ...auth, adminActive: false });
  auth.unlockAdmin.mockResolvedValue({ error: new Error('Try a new code.') });
  renderPage('/jobs');
  const input = screen.getByLabelText('Authenticator code');
  await user.type(input, '01234');
  expect(button('Unlock admin').disabled).toBe(true);
  await user.type(input, '5');
  await user.click(button('Unlock admin'));
  await screen.findByRole('alert');
  expect(input.value).toBe('');
  expect(auth.unlockAdmin).toHaveBeenCalledWith('012345');
  expect(request).not.toHaveBeenCalled();
});

test('overview fetches only totals, supports retry and links to the pending company queue', async () => {
  const user = userEvent.setup();
  request.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
    pending_recruiters: 1, pending_jobs: 0, open_jobs: 0, recruiter_accounts: 2, disabled_accounts: 0, pending_reports: 0,
  }).mockResolvedValueOnce({ recruiters: [account, { ...account, id: 'new', full_name: 'New Recruiter', memberships: [] }] });
  renderPage('');
  await user.click(await screen.findByRole('button', { name: 'Try again' }));
  await screen.findByText('Company requests');
  expect(request.mock.calls.every(([path]) => path === '/api/review/overview')).toBe(true);
  await user.click(screen.getByRole('link', { name: /Review requests/ }));
  await screen.findByText(account.full_name);
  expect(screen.queryByText('New Recruiter')).toBeNull();
  await user.click(button('Clear filters'));
  expect(screen.getByText('New Recruiter')).toBeTruthy();
  await user.click(button('Lock admin'));
  expect(auth.lockAdmin).toHaveBeenCalledOnce();
});

test('reviewers confirm the checked work mailbox and independent hiring authority before approving a company', async () => {
  const user = userEvent.setup();
  request.mockResolvedValue({ recruiters: [account] });
  renderPage('/recruiters');
  const dialog = await open(user, 'Review company');
  expect(dialog.getByText(account.memberships[0].evidence)).toBeTruthy();
  expect(dialog.queryByRole('link')).toBeNull();
  const approve = button('Approve recruiter', dialog);
  const email = dialog.getByLabelText('Confirm work email');
  await user.type(email, 'different@example.test');
  await user.click(approve);
  expect(writes()).toHaveLength(0);
  await user.click(dialog.getByLabelText(/independently confirmed.*hiring authority/));
  await user.click(approve);
  expect(dialog.getByRole('alert').textContent).toMatch(/confirmed email/);
  expect(writes()).toHaveLength(0);
  await user.clear(email);
  await user.type(email, account.email);
  await user.click(approve);
  await screen.findByText('Recruiter approved.');
  expect(writes()).toEqual([['/api/review/memberships/link', {
    method: 'PATCH', body: { revision: 2, review_status: 'approved', work_email: account.email, authority_verified: true },
  }]]);
});

test('invited reviews distinguish a shared inbox exercise from a real employer check', async () => {
  vi.stubEnv('VITE_STAGING_ACCESS', 'true');
  try {
    const user = userEvent.setup();
    request.mockResolvedValue({ recruiters: [account] });
    renderPage('/recruiters');
    const dialog = await open(user, 'Review company');
    expect(dialog.getByText(/uses a shared inbox/)).toBeTruthy();
    expect(dialog.getByLabelText(/role and authority for the fictional company/).required).toBe(true);
    expect(dialog.getByLabelText('Confirm work email').required).toBe(true);
    expect(dialog.queryByLabelText(/independently confirmed/)).toBeNull();
    expect(writes()).toHaveLength(0);
  } finally {
    vi.unstubAllEnvs();
  }
});

test('own company and job controls are absent and other reviewer accounts are protected', async () => {
  request.mockResolvedValueOnce({ recruiters: [
    { ...account, id: reviewer.id, is_reviewer: true },
    { ...account, id: 'peer', full_name: 'Other Admin', is_reviewer: true, memberships: [] },
  ] }).mockResolvedValueOnce({ jobs: [{ ...job, recruiter_id: reviewer.id }] });
  const user = userEvent.setup();
  renderPage('/recruiters');
  await screen.findByText(/Another reviewer/);
  expect(screen.queryByText(/Review company|Disable account/)).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Jobs' }));
  await screen.findByText('Another reviewer must handle your listing.');
  expect(screen.queryByText('Review job')).toBeNull();
});

test('missing email confirmation prevents approval, a rejection needs a nonblank explanation', async () => {
  request.mockResolvedValue({ recruiters: [{ ...account, email_verified: false }] });
  const user = userEvent.setup();
  renderPage('/recruiters');
  const dialog = await open(user, 'Review company');
  expect(dialog.queryByText('Approve recruiter')).toBeNull();
  setReason('   ');
  await user.click(button('Reject request'));
  expect(writes()).toHaveLength(0);
  setReason('Confirm the work mailbox.');
  await user.click(button('Reject request'));
  await screen.findByText('Company request rejected.');
  expect(writes()[0][1].body).toEqual({ revision: 2, review_status: 'rejected', reason: 'Confirm the work mailbox.' });
});

test('company revocation requires confirmation and warns about applicant access', async () => {
  request.mockResolvedValue({ recruiters: [{
    ...account, memberships: [{ ...account.memberships[0], review_status: 'approved', company_verified: true }],
  }] });
  const user = userEvent.setup();
  renderPage('/recruiters');
  const dialog = await open(user, 'View company');
  expect(dialog.getByText(/removes access to their applicants/)).toBeTruthy();
  setReason('Authorization ended.');
  await user.click(button('Revoke company access'));
  await screen.findByText('Company access revoked.');
  expect(writes()[0][1].body.review_status).toBe('revoked');
});

test('admin filters separate active approvals from memberships requiring reverification', async () => {
  const active = { ...account.memberships[0], review_status: 'approved', company_verified: true, reverify_at: '2042-01-10T18:45:00Z' };
  const inactive = { ...active, membership_id: 'other', company: 'Inactive Studio', company_verified: false };
  request.mockResolvedValue({ recruiters: [{ ...account, memberships: [active, inactive] }] });
  const user = userEvent.setup();
  renderPage('/recruiters?status=approved');
  await screen.findByText(active.company);
  expect(screen.getByText('11 Jan 2042, 00:15 IST')).toBeTruthy();
  expect(screen.queryByText(inactive.company)).toBeNull();
  await user.selectOptions(screen.getByRole('combobox'), 'inactive');
  expect(screen.queryByText(active.company)).toBeNull();
  expect(screen.getByText(inactive.company)).toBeTruthy();
  expect(screen.getByText(/Recruiter must reapply/)).toBeTruthy();
  const dialog = await open(user, 'View company');
  expect(dialog.getByText(/Hiring access is inactive/)).toBeTruthy();
  expect(dialog.getByText('11 Jan 2042, 00:15 IST')).toBeTruthy();
  expect(dialog.queryByRole('button', { name: 'Approve recruiter' })).toBeNull();
  expect(writes()).toHaveLength(0);
});

test('job decisions require review of the listing and send its own revision', async () => {
  request.mockResolvedValue({ jobs: [job] });
  const user = userEvent.setup();
  renderPage('/jobs');
  const dialog = await open(user, 'Review job');
  expect(dialog.getByText(job.description)).toBeTruthy();
  await user.click(button('Approve job'));
  expect(writes()).toHaveLength(0);
  await user.click(dialog.getByLabelText(/reviewed the full listing/));
  await user.click(button('Approve job'));
  await screen.findByText('Job approved.');
  expect(writes()).toEqual([['/api/review/jobs/role', { method: 'PATCH', body: { revision: 1, review_status: 'approved' } }]]);
});

test('stale decisions cannot be resent and reloading hides removed records', async () => {
  request.mockResolvedValueOnce({ jobs: [job] })
    .mockRejectedValueOnce(Object.assign(new Error('This role changed.'), { status: 409 }))
    .mockResolvedValueOnce({ jobs: [] });
  const user = userEvent.setup();
  renderPage('/jobs');
  const dialog = await open(user, 'Review job');
  await user.click(dialog.getByLabelText('Reject'));
  setReason('Salary information needs clarification.');
  await user.click(button('Reject job'));
  await screen.findByText('This role changed.');
  expect(dialog.queryByText('Reject job')).toBeNull();
  await user.click(button('Reload records'));
  await screen.findByText('No records yet.');
  expect(screen.queryByText(job.title)).toBeNull();
  expect(writes()).toHaveLength(1);
});

test('the reports queue loads on demand and dismisses one pending report with an internal reason', async () => {
  const user = userEvent.setup();
  const dismissed = { ...report, id: 'old', status: 'dismissed', can_review: false, reason: 'Already investigated.' };
  request.mockResolvedValueOnce({ pending_reports: 1 })
    .mockResolvedValueOnce({ reports: [{ ...report, reporter_email: 'reporter@example.test' }, dismissed] })
    .mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ reports: [dismissed] });
  renderPage('');
  await user.click(await screen.findByRole('link', { name: /Pending reports 1 Investigate reports/ }));
  const dialog = await open(user, 'Review report');
  expect(request.mock.calls.map(([path]) => path)).toEqual(['/api/review/overview', '/api/review/reports']);
  expect(screen.queryByText(/reporter@example.test/)).toBeNull();
  expect(dialog.getByText(report.details)).toBeTruthy();
  expect(dialog.queryByRole('link')).toBeNull();
  expect(dialog.getByText(job.description)).toBeTruthy();
  expect(dialog.getByText(/Admin log only/)).toBeTruthy();
  setReason('   ');
  await user.click(button('Dismiss report'));
  expect(writes()).toHaveLength(0);
  setReason('No evidence of payment requests.');
  await user.click(button('Dismiss report'));
  await screen.findByText('Report dismissed.');
  expect(writes()).toEqual([['/api/review/reports/flag', {
    method: 'PATCH', body: { revision: 4, status: 'dismissed', reason: 'No evidence of payment requests.' },
  }]]);
  await screen.findByText('No records match these filters.');
  await user.selectOptions(screen.getByRole('combobox'), 'dismissed');
  const closed = await open(user, 'View report');
  expect(closed.getByText(dismissed.reason)).toBeTruthy();
  expect(closed.queryByRole('textbox')).toBeNull();
});

test.each([false, undefined])('restricts changed or unconfirmed report snapshots to dismissal, can_revoke=%s', async can_revoke => {
  const user = userEvent.setup();
  request.mockResolvedValue({ reports: [{ ...report, can_revoke }] });
  renderPage('/reports');
  const dialog = await open(user, 'Review report');
  expect(dialog.getByText(/Review the current version in Jobs/)).toBeTruthy();
  expect(dialog.queryByLabelText('Remove listing')).toBeNull();
  expect(dialog.queryByRole('button', { name: 'Revoke job approval' })).toBeNull();
  setReason('The reported version was replaced.');
  await user.click(button('Dismiss report', dialog));
  await screen.findByText('Report dismissed.');
  expect(writes()[0][1].body.status).toBe('dismissed');
});

test('removing a reported job never reuses an internal note as a public reason', async () => {
  request.mockResolvedValue({ reports: [report] });
  const user = userEvent.setup();
  renderPage('/reports');
  const dialog = await open(user, 'Review report');
  setReason('Internal notes');
  await user.click(dialog.getByLabelText('Remove listing'));
  expect(dialog.getByLabelText('Decision reason').value).toBe('');
  expect(dialog.getByText(/recruiter sees this reason/)).toBeTruthy();
  expect(dialog.getByText(/closes all pending reports/)).toBeTruthy();
  await user.click(button('Revoke job approval'));
  expect(writes()).toHaveLength(0);
  setReason('Job requires a payment.');
  await user.click(button('Revoke job approval'));
  await screen.findByText('Job approval revoked.');
  expect(writes()).toEqual([['/api/review/reports/flag', {
    method: 'PATCH', body: { revision: 4, status: 'revoked', reason: 'Job requires a payment.' },
  }]]);
});

test('keyboard dismissal returns focus without retaining unsaved notes', async () => {
  request.mockResolvedValue({ reports: [report] });
  const user = userEvent.setup();
  renderPage('/reports');
  const trigger = await screen.findByRole('button', { name: 'Review report' });
  trigger.focus();
  await user.keyboard('{Enter}');
  setReason('Private note to discard.');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await user.keyboard('{Enter}');
  expect(screen.getByLabelText('Decision reason').value).toBe('');
  expect(writes()).toHaveLength(0);
});

test('a reporter conflict prevents both direct and indirect moderation', async () => {
  request.mockResolvedValueOnce({ reports: [{ ...report, can_review: false }] })
    .mockResolvedValueOnce({ jobs: [{ ...report.job, can_review: false }] })
    .mockResolvedValueOnce({ recruiters: [{ ...account, can_review: false, memberships: [
      { ...account.memberships[0], review_status: 'approved', can_review: false },
    ] }] });
  const user = userEvent.setup();
  renderPage('/reports');
  await screen.findByText(/Another reviewer must handle this report/);
  expect(screen.queryByText('Review report')).toBeNull();
  expect(screen.queryByText(report.details)).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Jobs' }));
  await screen.findByText(/Another reviewer must handle this listing/);
  expect(screen.queryByText('View job')).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Recruiters' }));
  await screen.findByText(account.full_name);
  expect(screen.queryByText(/Disable account|View company/)).toBeNull();
  expect(writes()).toHaveLength(0);
});

test('report history can be filtered and searched by report ID', async () => {
  request.mockResolvedValueOnce({ events: [
    { id: 1, action: 'report_revoked', job_title: job.title, report_id: 'flag', created_at: '2026-01-03' },
    { id: 2, action: 'report_dismissed', job_title: 'Other listing', report_id: 'other', created_at: '2026-01-02' },
    { id: 3, action: 'job_approved', job_title: job.title, created_at: '2026-01-01' },
  ] }).mockResolvedValueOnce({ events: [] });
  const user = userEvent.setup();
  renderPage('/history?status=reports');
  await screen.findByText('Report dismissed');
  expect(screen.queryByText('Job approved')).toBeNull();
  await user.type(screen.getByRole('searchbox'), 'flag');
  expect(screen.queryByText('Report dismissed')).toBeNull();
  expect(screen.getByText('Reported job removed')).toBeTruthy();
  expect(screen.getByText('Report ID · flag')).toBeTruthy();
});

test.each([false, true])('account access changes require a detailed reason, disabled=%s', async disabled => {
  request.mockResolvedValue({ recruiters: [{ ...account, disabled_at: disabled ? '2026-02-15' : null }] });
  const user = userEvent.setup();
  renderPage('/recruiters');
  const label = disabled ? 'Restore account' : 'Disable account';
  const dialog = await open(user, label);
  setReason('short');
  await user.click(button(label, dialog));
  expect(writes()).toHaveLength(0);
  const reason = 'Fictional case reviewed by operator.';
  setReason(reason);
  await user.click(button(label, dialog));
  await screen.findByText(disabled ? 'Account restored.' : 'Account disabled.');
  expect(writes()).toEqual([['/api/review/accounts/owner', {
    method: 'PATCH', body: { revision: 3, disabled: !disabled, reason },
  }]]);
});

test('history and refresh times use IST and retain the original instant for assistive technology', async () => {
  const created_at = '2026-12-21T18:30:01.000Z';
  request.mockResolvedValueOnce({ events: [{ id: 1, action: 'job_approved', created_at }] })
    .mockResolvedValueOnce({ events: [] });
  renderPage('/history');
  const event = await screen.findByText('22 Dec 2026, 00:00:01 IST');
  expect(event.getAttribute('datetime')).toBe(created_at);
  const refresh = screen.getByText(/^Updated \d{2}:\d{2} IST$/);
  expect(refresh.title).toMatch(/\d{2}:\d{2}:\d{2} IST$/);
  expect(screen.queryByText(/your local time zone/)).toBeNull();
});

test('history orders identity and listing decisions by time and filters personal records locally', async () => {
  request.mockResolvedValueOnce({ events: [{
    id: 1, action: 'job_rejected', job_title: 'Earlier job', reviewer_name: 'Demo Reviewer', created_at: '2026-01-01',
  }] }).mockResolvedValueOnce({ events: [{
    id: 1, action: 'disabled', user_id: 'demo-user', actor_id: 'demo-actor', created_at: '2026-01-02',
  }] });
  const user = userEvent.setup();
  renderPage('/history');
  await screen.findByText('Earlier job');
  expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Account disabled', 'Job rejected']);
  await user.type(screen.getByRole('searchbox'), 'demo-user');
  expect(screen.queryByText('Earlier job')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

test('combined history keeps different streams with equal IDs and suppresses only repeated page entries', async () => {
  const first = { id: '1', action: 'job_approved', job_title: job.title, created_at: '2026-01-03' };
  request.mockResolvedValueOnce({ combined: true, events: [first], pagination: { page: 1, has_more: true } })
    .mockResolvedValueOnce({ combined: true, pagination: { page: 2, has_more: false }, events: [
      first,
      { id: '1', action: 'disabled', user_id: 'demo-user', actor_id: 'admin', created_at: '2026-01-02' },
      { id: '1', action: 'locked', actor_id: 'admin', created_at: '2026-01-01' },
    ] });
  renderPage('/history');
  fireEvent.click(await screen.findByRole('button', { name: 'Load more records' }));
  await screen.findByText('Admin locked');
  expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent))
    .toEqual(['Job approved', 'Account disabled', 'Admin locked']);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'demo-user' } });
  expect(screen.getByText('Account disabled')).toBeTruthy();
  expect(screen.queryByText('Admin locked')).toBeNull();
  expect(request.mock.calls.map(([url]) => url))
    .toEqual(['/api/review/history?combined=true', '/api/review/history?combined=true&page=2']);
});

test('account filters match the same company as the search and cannot mix multiple employer reviews', async () => {
  const unrelated = { ...account.memberships[0], membership_id: 'other', company: 'Unrelated Studio', review_status: 'approved', company_verified: true };
  request.mockResolvedValue({ recruiters: [{ ...account, memberships: [...account.memberships, unrelated] }] });
  const user = userEvent.setup();
  renderPage('/recruiters?status=pending');
  await screen.findByText('Demo Studio');
  expect(screen.queryByText('Unrelated Studio')).toBeNull();
  await user.type(screen.getByRole('searchbox'), 'Unrelated');
  expect(screen.getByText('No records match these filters.')).toBeTruthy();
  await user.selectOptions(screen.getByRole('combobox'), 'approved');
  expect(screen.getByText('Unrelated Studio')).toBeTruthy();
  expect(screen.queryByText('Demo Studio')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

test('the security history separates admin access events from account decisions', async () => {
  request.mockResolvedValueOnce({ events: [] }).mockResolvedValueOnce({
    events: [{ id: 1, action: 'enabled', user_id: 'account', actor_id: 'admin', created_at: '2026-01-01' }],
    accessEvents: [{ id: 1, action: 'login_failed', actor_id: 'admin', created_at: '2026-02-01' }],
  });
  renderPage('/history?status=security');
  await screen.findByText('Admin sign-in failed');
  expect(screen.queryByText('Account restored')).toBeNull();
});

test('losing admin access removes open dialogs, clears privileged records and cancels in-flight reads', async () => {
  const user = userEvent.setup();
  request.mockResolvedValue({ jobs: [job] });
  const { rerender } = renderPage('/jobs');
  await open(user, 'Review job');
  const signal = request.mock.calls[0][1].signal;
  useAuth.mockReturnValue({ ...auth, adminActive: false });
  rerender(<MemoryRouter initialEntries={['/admin/jobs']}><Routes><Route path="/admin/*" element={<Admin />} /></Routes></MemoryRouter>);
  expect(signal.aborted).toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText(job.description)).toBeNull();
  expect(screen.queryByText(job.title)).toBeNull();
  expect(screen.getByLabelText('Authenticator code')).toBeTruthy();
});
