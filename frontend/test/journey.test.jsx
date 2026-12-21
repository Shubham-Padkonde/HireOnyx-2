import { afterEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { env } from 'node:process';
import App from '../src/App';

afterEach(cleanup);

test('post, independently approve, apply, and review in the same tab', async () => {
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

  localStorage.setItem('hireonyx_resume_profile', '{"rawText":"obsolete profile"}');
  render(<App />);
  await link('Post a job');
  fill('Full name', 'Demo Recruiter');
  fill('Email address', owner);
  fill('Password', password);
  await click('Create Account');
  await screen.findByLabelText(/Role title/, {}, { timeout: 5000 });
  fill(/Role title/, role);
  fill(/Company/, 'Fictional Software');
  fill(/Location/, 'Pune');
  fill(/Job description/, 'Develop a fictional web app.');
  fill(/Requirements/, 'Experience with accessible forms.');
  fill(/Skills/, 'React, CSS');
  await click(/Submit for review/);
  await screen.findByText(/Company authority unverified/);
  expect(screen.queryByText(/Approve listing/)).toBeNull();
  await signOut();
  await screen.findByText(/No open listings yet/);

  await signIn(env.TEST_REVIEWER, env.TEST_PASSWORD);
  await link('Review');
  await screen.findByLabelText(/verified work email/);
  fill(/verified work email/, owner);
  await user.click(screen.getByLabelText(/controls the work mailbox/));
  await user.click(screen.getByLabelText(/hiring authority/));
  await click('Verify company access');
  await screen.findByText('Company authority verified');
  await user.click(screen.getByText(role));
  await click('Approve listing');
  await screen.findByText(/approved · Unpaused/);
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
  await signOut();
  expect(screen.queryByText('Fictional React developer')).toBeNull();

  await signIn(owner, password);
  await link('Applicants (1)');
  await click(/View application from Demo Applicant/);
  await screen.findByText('Fictional React developer');
  await click('Mark reviewing');
  await screen.findByText('Status updated to Reviewing.');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Mark reviewing' }).disabled).toBe(true));
}, 30000);
