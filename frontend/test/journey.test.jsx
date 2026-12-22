import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { existsSync, readFileSync } from 'node:fs';
import { File as NodeFile, Blob as NodeBlob } from 'node:buffer';
import { env } from 'node:process';
import App from '../src/App';

// The real API hashes passwords and the notification worker polls every 5 seconds.
configure({ asyncUtilTimeout: 7000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cleanup();
});

// Complete, synthetic one-page Resume with byte-accurate cross references.
function demoResume() {
  const stream = 'BT /F1 14 Tf 36 740 Td (Fictional React developer) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let file = '%PDF-1.4\n';
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((object, i) => {
    xref += String(file.length).padStart(10, '0') + ' 00000 n \n';
    file += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  file += xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + file.length + '\n%%EOF';
  return new NodeFile([file], 'fictional.pdf', { type: 'application/pdf' });
}

test('onboard, approve, apply, investigate a report, revoke and withdraw in the same tab', async () => {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(import.meta.env.VITE_BACKEND_URL) || !env.TEST_REVIEWER) {
    throw new Error('Run npm run test:journey from backend with an isolated test database.');
  }
  const user = userEvent.setup();
  const password = 'fictional journey phrase';
  const owner = 'owner@example.test';
  const role = 'Demo frontend engineer';
  const button = name => screen.findByRole('button', { name }, { timeout: 5000 });
  const click = async name => user.click(await button(name));
  const link = async name => user.click(await screen.findByRole('link', { name }, { timeout: 5000 }));
  const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  async function downloadResume() {
    // jsdom cannot save a file. Exercise the real HTTP download up to the browser handoff.
    vi.stubGlobal('Blob', NodeBlob);
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const create = vi.spyOn(URL, 'createObjectURL');
    await click('Download Resume (PDF)');
    await waitFor(() => {
      expect(document.querySelector('.ap-download + [role=alert]')?.textContent).toBeUndefined();
      expect(anchor).toHaveBeenCalledOnce();
    });
    expect(anchor.mock.contexts[0].download).toBe('resume.pdf');
    expect(create.mock.calls[0][0].type).toBe('application/pdf');
    expect(await create.mock.calls[0][0].slice(0, 5).text()).toBe('%PDF-');
    anchor.mockRestore();
    create.mockRestore();
    vi.unstubAllGlobals();
  }
  async function letter(suffix) {
    const file = env.TEST_LETTER + suffix;
    await waitFor(() => expect(existsSync(file)).toBe(true), { timeout: 15000 });
    return readFileSync(file, 'utf8');
  }
  async function signIn(email, secret) {
    await click('Sign In');
    fill('Email address', email);
    fill('Password', secret);
    await click('Sign in');
    await button('Sign out');
  }
  async function signOut() {
    await click('Sign out');
    await button('Sign In');
    expect(sessionStorage.getItem('hireonyx_token')).toBeNull();
    expect(localStorage.getItem('hireonyx_resume_profile')).toBeNull();
  }

  async function enterAdmin(email, password, index) {
    await signIn(email, password);
    await link('Admin');
    await screen.findByLabelText('Authenticator code');
    fill('Authenticator code', JSON.parse(readFileSync(env.TEST_AUTHENTICATORS, 'utf8'))[index]);
    await click('Unlock admin');
    await button(/Lock admin/);
  }

  localStorage.setItem('hireonyx_resume_profile', '{"rawText":"obsolete profile"}');
  render(<App />);
  await link('Post a job');
  expect((await button('Recruiter')).getAttribute('aria-pressed')).toBe('true');
  fill('Email address', owner);
  await click('Send verification code');
  await screen.findByText(/Check your inbox/);
  fill('Verification code', await letter(''));
  fill('Full name', 'Demo Recruiter');
  fill('Password', password);
  await click('Create Account');
  await screen.findByText('Email confirmed');
  fill('Company name', 'Fictional Software');
  fill('Your role at the company', 'Hiring lead');
  fill('Company website', 'https://software.example.test');
  fill('Evidence of hiring authority', 'See the fictional staff directory.');
  await click('Request verification');
  await screen.findByText('Pending review');
  expect(screen.queryByLabelText(/Role title/)).toBeNull();
  await signOut();

  await enterAdmin(env.TEST_REVIEWER, env.TEST_PASSWORD, 0);
  await link('Recruiters');
  await click('Review company');
  fill('Confirm work email', owner);
  await user.click(screen.getByLabelText(/independently confirmed.*hiring authority/));
  await click('Approve recruiter');
  await screen.findByText('Recruiter approved.');
  await signOut();

  await signIn(owner, password);
  await link('Post a job');
  await screen.findByLabelText(/Role title/, {}, { timeout: 5000 });
  fill(/Role title/, role);
  expect(screen.getByLabelText(/Approved company/).value).toBe('Fictional Software');
  fill(/Location/, 'Pune');
  fill(/Job description/, 'Develop a fictional web app.');
  fill(/Requirements/, 'Experience with accessible forms.');
  fill(/Skills/, 'React, CSS');
  fill(/Salary min/, '45000');
  fill(/Salary max/, '65000');
  await click(/Submit for review/);
  await screen.findByText(/Company authority verified/);
  expect(screen.queryByText(/Approve listing/)).toBeNull();
  await signOut();
  await screen.findByText(/No open listings yet/);

  await enterAdmin(env.TEST_JOB_REVIEWER, env.TEST_JOB_PASSWORD, 1);
  await link('Jobs');
  await click('Review job');
  await user.click(screen.getByLabelText(/reviewed the full listing/));
  await click('Approve job');
  await screen.findByText('Job approved.');
  await signOut();

  await link(/Demo frontend engineer/);
  await link('Sign in to Apply');
  await link('Create an account');
  await click(/Job Seeker/);
  fill('Email address', 'applicant@example.test');
  await click('Send verification code');
  await screen.findByText(/Check your inbox/);
  fill('Verification code', await letter('.candidate'));
  fill('Full name', 'Demo Applicant');
  fill('Password', password);
  await click('Create Account');
  const save = await button(/Save job · Demo frontend engineer/);
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await button(/Remove from saved jobs · Demo frontend engineer/);
  await link('Find jobs');
  await click(/^Saved 1$/);
  await link(/Demo frontend engineer/);
  await button(/Remove from saved jobs · Demo frontend engineer/);
  await click('Apply Now');
  expect(screen.getByText('applicant@example.test', {selector: 'bdi'})).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: /my admin account/ })).toBeNull();
  // Node fetch must use its own Blob, File and FormData constructors together.
  // Mixing jsdom and Node constructors breaks multipart lengths and filenames.
  const form = await new Response('', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }).formData();
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('FormData', form.constructor);
  fireEvent.change(screen.getByLabelText('Choose Resume (PDF)'), { target: { files: [demoResume()] } });
  await click('Submit Application');
  await screen.findByText('Application Submitted', {}, { timeout: 20000 });
  vi.unstubAllGlobals();
  expect(await letter('.receipt')).toContain('We received your application.');
  await click('Report job');
  await user.selectOptions(screen.getByLabelText('Category'), 'fee_request');
  fill(/Details/, 'Fictional fee request.');
  await click('Send report');
  await screen.findByText('Report submitted for review.');
  await signOut();
  expect(screen.queryByText('Fictional React developer')).toBeNull();

  await signIn(owner, password);
  await link('Applicants (1)');
  await click(/View application from Demo Applicant/);
  expect(document.title).toBe('Job applicants — HireOnyx');
  await downloadResume();
  await click('Mark reviewing');
  await screen.findByText('Status updated to Reviewing.');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Mark reviewing' }).disabled).toBe(true));
  await click('Close application');
  expect(await letter('.update')).toContain('changed to Reviewing');
  await signOut();

  await enterAdmin(env.TEST_SAFETY_REVIEWER, env.TEST_SAFETY_PASSWORD, 2);
  await link('Reports');
  await click('Review report');
  await user.click(screen.getByLabelText('Remove listing'));
  fill('Decision reason', 'The fictional employer requested a fee.');
  await click('Revoke job approval');
  await screen.findByText('Job approval revoked.');
  await signOut();
  await screen.findByText(/No open listings yet/);

  await signIn('applicant@example.test', password);
  await screen.findByText('Listing unavailable');
  expect(screen.queryByText(/₹45,000/)).toBeNull();
  await click(/View submission for Demo frontend engineer/);
  await downloadResume();
  await click('Withdraw application');
  await click('Withdraw permanently');
  await screen.findByText(/Application withdrawn/);

  await link('Account');
  const updated = 'another fictional journey phrase';
  fill('Current password', password);
  fill('New password', updated);
  fill('Confirm new password', updated);
  await click('Change password');
  await screen.findByText(/Password changed/);
  await signIn('applicant@example.test', updated);
  await signOut();
  await click('Sign In');
  await link('Forgot password?');
  fill('Email address', 'applicant@example.test');
  await click('Send reset code');
  await screen.findByLabelText('Reset code');
  const recovered = 'a new fictional journey password';
  fill('Reset code', await letter('.reset'));
  fill('New password', recovered);
  fill('Confirm new password', recovered);
  await click('Reset password');
  await screen.findByRole('heading', { name: 'Password reset complete' }, { timeout: 5000 });
  await link('Sign in');
  fill('Email address', 'applicant@example.test');
  fill('Password', recovered);
  await click('Sign in');
  await screen.findByRole('heading', { name: 'My Applications' }, { timeout: 5000 });
  await signOut();
}, 90000);
