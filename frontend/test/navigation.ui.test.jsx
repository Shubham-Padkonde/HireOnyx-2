import { afterEach, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext } from '../src/context/AuthContext';
import Navbar from '../src/components/layout/Navbar';
import RecruiterLayout from '../src/components/layout/RecruiterLayout';

afterEach(cleanup);

function guest() {
  render(
    <MemoryRouter>
      <AuthContext.Provider value={{ profile: null }}>
        <Navbar />
        <button>Outside</button>
      </AuthContext.Provider>
    </MemoryRouter>
  );
  return userEvent.setup();
}

test('the mobile disclosure toggles once per press and restores focus on Escape', async () => {
  const user = guest();
  const button = screen.getByRole('button', { name: 'Open menu' });
  button.focus();
  expect(button.hasAttribute('aria-controls')).toBe(false);
  await user.keyboard('[Space]');
  const panel = screen.getByRole('navigation', { name: 'Mobile' });
  expect(button.getAttribute('aria-controls')).toBe(panel.id);
  expect(button.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(button, { key: ' ', repeat: true });
  expect(button.getAttribute('aria-expanded')).toBe('true');
  await user.tab();
  expect(document.activeElement).toBe(within(panel).getByRole('link', { name: 'Explore' }));
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(button.hasAttribute('aria-controls')).toBe(false);
  await user.keyboard('{Enter}');
  expect(button.getAttribute('aria-expanded')).toBe('true');
  await user.click(screen.getByRole('button', { name: 'Outside' }));
  expect(button.getAttribute('aria-expanded')).toBe('false');
});

test('following the hiring guide closes the panel and marks only that section as current', async () => {
  const user = guest();
  await user.click(screen.getByRole('button', { name: 'Open menu' }));
  const panel = screen.getByRole('navigation', { name: 'Mobile' });
  await user.click(within(panel).getByRole('link', { name: 'How it works' }));
  expect(screen.queryByRole('navigation', { name: 'Mobile' })).toBeNull();
  expect(screen.getByRole('link', { name: 'How it works' }).getAttribute('aria-current')).toBe('location');
  expect(screen.getByRole('link', { name: 'Explore' }).hasAttribute('aria-current')).toBe(false);
});

test.each(['/post-job', '/recruiter/jobs/role-id/applicants'])('My jobs stays selected at %s', path => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <RecruiterLayout />
    </MemoryRouter>
  );
  const nav = within(screen.getByRole('navigation', { name: 'Recruiter' }));
  expect(nav.getByRole('link', { current: 'page' }).getAttribute('href')).toBe('/recruiter/jobs');
  expect(nav.getByRole('link', { name: 'Hiring handbook' }).getAttribute('href')).toBe('/#how-it-works');
});
