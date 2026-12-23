import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { request } from '../src/lib/api';
import Onboarding from '../src/pages/Onboarding';

const refreshProfile = vi.fn();
vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({ profile: { email: 'test@example.test' }, refreshProfile }),
}));
vi.mock('../src/lib/api', () => ({ request: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const fields = {
  company: 'Example Studio',
  position: 'Talent manager',
  website: 'https://example.test',
  evidence: 'Our team directory lists the recruiting team.',
};
const pending = { ...fields, review_status: 'pending', company_verified: false, membership_id: 'demo' };
const access = { email_verified: true, memberships: [] };

test('uses server authority through expiry, accepts updated evidence and waits for a new company decision', async () => {
  const link = { ...pending, review_status: 'approved', company_verified: true, reverify_at: '2042-01-10T18:45:00Z' };
  request.mockResolvedValueOnce({ ...access, memberships: [link] })
    .mockResolvedValueOnce({ ...access, memberships: [{ ...link, company_verified: false }] })
    .mockResolvedValueOnce({ success: true })
    .mockResolvedValueOnce({ ...access, memberships: [pending] });
  const user = userEvent.setup();
  render(<MemoryRouter><Onboarding /></MemoryRouter>);
  await screen.findByText('11 Jan 2042, 00:15 IST');
  expect(screen.getByText(/180 days/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Post a job' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Reapply for access' })).toBeNull();

  // The date is unchanged. Access must follow the new server state even if the device clock is behind.
  await user.click(screen.getByRole('button', { name: 'Refresh status' }));
  await screen.findByText('Reverification required');
  expect(screen.getByText(/Previously approved jobs will return/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Post a job' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Reapply for access' }));
  expect(screen.getByLabelText('Company name').readOnly).toBe(true);
  const evidence = screen.getByLabelText('Evidence of hiring authority');
  await user.clear(evidence);
  await user.type(evidence, 'Updated directory.');
  await user.click(screen.getByRole('button', { name: 'Resubmit request' }));
  expect(request).toHaveBeenCalledWith('/api/onboarding', {
    method: 'POST', body: { ...fields, evidence: 'Updated directory.' },
  });
  await screen.findByText('Pending review');
  expect(screen.queryByText(/Reverification due/)).toBeNull();
  expect(screen.queryByRole('link', { name: 'Post a job' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Reapply for access' })).toBeNull();
});

test('inactive access still requires work email verification before renewal', async () => {
  request.mockResolvedValueOnce({ email_verified: false, memberships: [{ ...pending, review_status: 'approved' }] });
  render(<MemoryRouter><Onboarding /></MemoryRouter>);
  await screen.findByText('Reverification required');
  expect(screen.getByRole('button', { name: 'Send verification code' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Reapply for access' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Post a job' })).toBeNull();
});

test('only an explicit click sends mail, and confirming a code with a leading zero unlocks company requests', async () => {
  request.mockResolvedValueOnce({ email_verified: false, memberships: [] })
    .mockResolvedValueOnce({ expires_in: 600, resend_after: 60 })
    .mockResolvedValueOnce({ email_verified: true })
    .mockResolvedValueOnce(access);
  const user = userEvent.setup();
  render(<MemoryRouter><Onboarding /></MemoryRouter>);
  const send = await screen.findByRole('button', { name: 'Send verification code' });
  expect(request.mock.calls).toEqual([['/api/onboarding']]);
  expect(screen.queryByLabelText('Company name')).toBeNull();
  await user.click(send);
  expect(request).toHaveBeenCalledWith('/api/email/request', { method: 'POST' });
  expect(screen.getByRole('button', { name: /Resend code/ }).disabled).toBe(true);
  await user.type(screen.getByLabelText('Verification code'), '01234567');
  await user.click(screen.getByRole('button', { name: 'Confirm email' }));
  expect(request).toHaveBeenCalledWith('/api/email/confirm', { method: 'POST', body: { code: '01234567' } });
  await screen.findByLabelText('Company name');
  expect(refreshProfile).toHaveBeenCalledOnce();
  expect(screen.queryByLabelText('Verification code')).toBeNull();
});

test('unavailable delivery and invalid codes do not grant access', async () => {
  request.mockResolvedValueOnce({ email_verified: false, memberships: [] })
    .mockRejectedValueOnce(new Error('Email delivery unavailable.'))
    .mockRejectedValueOnce(new Error('Invalid code.'));
  const user = userEvent.setup();
  render(<MemoryRouter><Onboarding /></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: 'Send verification code' }));
  await screen.findByText('Email delivery unavailable.');
  await user.type(screen.getByLabelText('Verification code'), '00000000');
  await user.click(screen.getByRole('button', { name: 'Confirm email' }));
  await screen.findByText('Invalid code.');
  expect(refreshProfile).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Request verification' })).toBeNull();
});

test('new company requests require a public HTTPS site, retain user input on errors and show pending status', async () => {
  request.mockResolvedValueOnce(access)
    .mockRejectedValueOnce(new Error('Service unavailable.'))
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ ...access, memberships: [pending] });
  const user = userEvent.setup();
  render(<MemoryRouter><Onboarding /></MemoryRouter>);
  await user.type(await screen.findByLabelText('Company name'), fields.company);
  await user.type(screen.getByLabelText('Your role at the company'), fields.position);
  await user.type(screen.getByLabelText('Evidence of hiring authority'), fields.evidence);
  const website = screen.getByLabelText('Company website');
  await user.type(website, 'http://example.test');
  const submit = screen.getByRole('button', { name: 'Request verification' });
  await user.click(submit);
  await screen.findByText(/public HTTPS/);
  expect(request).toHaveBeenCalledTimes(1);
  await user.clear(website);
  await user.type(website, fields.website);
  await user.click(submit);
  await screen.findByText('Service unavailable.');
  expect(screen.getByLabelText('Evidence of hiring authority').value).toBe(fields.evidence);
  await user.click(submit);
  expect(request).toHaveBeenCalledWith('/api/onboarding', { method: 'POST', body: fields });
  await screen.findByText('Pending review');
  expect(screen.queryByRole('link', { name: 'Post a job' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Add another company' })).toBeTruthy();
});

test.each(['rejected', 'revoked'])('%s company access shows feedback and resubmits separately from approved employers', async review_status => {
  const approved = { company: 'Other Studio', company_verified: true, review_status: 'approved', membership_id: 'other' };
  request.mockResolvedValueOnce({ ...access, memberships: [
    approved, { ...pending, review_status, review_reason: 'Please share a public directory.' },
  ] }).mockResolvedValueOnce({}).mockResolvedValueOnce({ ...access, memberships: [approved, pending] });
  const user = userEvent.setup();
  render(<MemoryRouter><Onboarding /></MemoryRouter>);
  await screen.findByText(/Please share a public directory/);
  const link = screen.getByRole('link', { name: 'Post a job' });
  expect(link.getAttribute('href')).toBe('/post-job?membership=other');
  await user.click(screen.getByRole('button', { name: 'Update request' }));
  expect(screen.getByLabelText('Company name').readOnly).toBe(true);
  const input = screen.getByLabelText('Evidence of hiring authority');
  await user.clear(input);
  await user.type(input, 'See our public directory.');
  await user.click(screen.getByRole('button', { name: 'Resubmit request' }));
  expect(request).toHaveBeenCalledWith('/api/onboarding', {
    method: 'POST', body: { ...fields, evidence: 'See our public directory.' },
  });
  await screen.findByText('Pending review');
  expect(screen.queryByText(/Please share a public directory/)).toBeNull();
});
