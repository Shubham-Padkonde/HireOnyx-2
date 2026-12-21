import { afterEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { env } from 'node:process';
import App from '../src/App';

afterEach(cleanup);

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

  async function enterAdmin(email, password, code) {
    await signIn(email, password);
    await link('Admin');
    await screen.findByLabelText('Authenticator code');
    fill('Authenticator code', code);
    await click('Unlock admin');
    await button(/Lock admin/);
  }

  localStorage.setItem('hireonyx_resume_profile', '{"rawText":"obsolete profile"}');
  render(<App />);
  await link('Post a job');
  fill('Full name', 'Demo Recruiter');
  fill('Email address', owner);
  fill('Password', password);
  await click('Create Account');
  await click('Send verification code');
  await screen.findByText(/Check your inbox/);
  fill('Verification code', readFileSync(env.TEST_LETTER, 'utf8'));
  await click('Confirm email');
  await screen.findByText('Email confirmed');
  fill('Company name', 'Fictional Software');
  fill('Your role at the company', 'Hiring lead');
  fill('Company website', 'https://software.example.test');
  fill('Evidence of hiring authority', 'See the fictional staff directory.');
  await click('Request verification');
  await screen.findByText('Pending review');
  expect(screen.queryByLabelText(/Role title/)).toBeNull();
  await signOut();

  await enterAdmin(env.TEST_REVIEWER, env.TEST_PASSWORD, env.TEST_OTP);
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
  await click(/Submit for review/);
  await screen.findByText(/Company authority verified/);
  expect(screen.queryByText(/Approve listing/)).toBeNull();
  await signOut();
  await screen.findByText(/No open listings yet/);

  await enterAdmin(env.TEST_JOB_REVIEWER, env.TEST_JOB_PASSWORD, env.TEST_JOB_OTP);
  await link('Jobs');
  await click('Review job');
  await user.click(screen.getByLabelText(/reviewed the full listing/));
  await click('Approve job');
  await screen.findByText('Job approved.');
  await signOut();

  await link(/Demo frontend engineer/);
  await link('Sign in to Apply');
  await link('Create an account');
  fill('Full name', 'Demo Applicant');
  fill('Email address', 'applicant@example.test');
  fill('Password', password);
  await click(/Job Seeker/);
  await click('Create Account');
  await click('Apply Now');
  fill(/Paste text or edit/, 'Fictional React developer');
  await click('Submit Application');
  await screen.findByText('Application Submitted');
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
  await screen.findByText('Fictional React developer');
  await click('Mark reviewing');
  await screen.findByText('Status updated to Reviewing.');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Mark reviewing' }).disabled).toBe(true));
  await click('Close application');
  await signOut();

  await enterAdmin(env.TEST_SAFETY_REVIEWER, env.TEST_SAFETY_PASSWORD, env.TEST_SAFETY_OTP);
  await link('Reports');
  await click('Review report');
  await user.click(screen.getByLabelText('Remove listing'));
  fill('Decision reason', 'The fictional employer requested a fee.');
  await click('Revoke job approval');
  await screen.findByText('Job approval revoked.');
  await signOut();
  await screen.findByText(/No open listings yet/);

  await signIn('applicant@example.test', password);
  await click(/View submission for Demo frontend engineer/);
  await screen.findByText('Fictional React developer');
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
}, 30000);
