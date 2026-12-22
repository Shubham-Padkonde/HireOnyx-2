import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ThemeProvider from '../src/context/ThemeProvider';
import ThemeSwitch from '../src/components/layout/ThemeSwitch';

function openTheme() {
  render(<ThemeProvider><ThemeSwitch /></ThemeProvider>);
  return screen.getByRole('switch', { name: 'Dark mode' });
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.classList.remove('dark');
});

it('defaults to dark, remembers an explicit light choice and supports the keyboard', async () => {
  const user = userEvent.setup();
  const control = openTheme();
  expect(control.getAttribute('aria-checked')).toBe('true');
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(localStorage.length).toBe(0);
  await user.tab();
  expect(document.activeElement).toBe(control);
  await user.keyboard(' ');
  expect(localStorage.getItem('hn-theme')).toBe('light');
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  cleanup();
  expect(openTheme().getAttribute('aria-checked')).toBe('false');
});

it('honors a change from another tab without writing back a default on clear', () => {
  const control = openTheme();
  localStorage.setItem('hn-theme', 'light');
  fireEvent(window, new StorageEvent('storage', { key: 'hn-theme', storageArea: localStorage }));
  expect(control.getAttribute('aria-checked')).toBe('false');
  localStorage.clear();
  fireEvent(window, new StorageEvent('storage', { key: null, storageArea: localStorage }));
  expect(control.getAttribute('aria-checked')).toBe('true');
  expect(localStorage.length).toBe(0);
});

it('still switches when persistence is unavailable', () => {
  const deny = () => { throw new DOMException('Unavailable', 'SecurityError'); };
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(deny);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(deny);
  const control = openTheme();
  expect(control.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(control);
  expect(control.getAttribute('aria-checked')).toBe('false');
});
