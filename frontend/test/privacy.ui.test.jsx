import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

async function openPrivacy(staging) {
  vi.stubEnv('VITE_STAGING_ACCESS', staging);
  vi.resetModules();
  const { default: Privacy } = await import('../src/pages/Privacy');
  render(<MemoryRouter><Privacy /></MemoryRouter>);
  return screen.getByRole('article');
}

test('public privacy copy explains access, providers and deletion without invitation instructions', async () => {
  const article = await openPrivacy(undefined);
  expect(article.textContent).not.toMatch(/demo|staging|fictional|test inbox|invited/i);
  expect(article.textContent).toContain('current company and job approval');
  expect(article.textContent).toContain('We encrypt that copy');
  expect(article.textContent).toContain('Withdraw application');
  expect(article.textContent).toContain('queues the private PDF for deletion');
  expect(article.textContent).toContain('Backups, recruiter downloads and emails already sent may remain');
  expect(article.textContent).toContain('selected or rejected applications');
  expect(article.textContent).toContain('no automatic deletion schedule for accounts');
  expect(article.textContent).toContain('OpenRouter and its model provider');
  expect(article.textContent).toContain('updates to your verified address');
  expect(article.textContent).toContain('They exclude Resumes and cover letters');

  const topics = within(screen.getByRole('navigation', { name: 'Privacy topics' }));
  for (const link of topics.getAllByRole('link')) {
    const topic = document.getElementById(link.hash.slice(1));
    expect(within(topic).getByRole('heading', { name: link.textContent })).toBeTruthy();
  }
});

test('invited staging warns about fictional data and describes owner-only mail and disabled external AI', async () => {
  const article = await openPrivacy('true');
  expect(article.textContent).toContain('Use fictional details only');
  expect(article.textContent).toContain('Keep real Resumes');
  expect(article.textContent).toContain('Application receipts and status updates go to the staging owner’s inbox');
  expect(article.textContent).toContain('External AI comparisons are disabled');
  expect(article.textContent).toContain('Staging uses manual deletion');
  expect(article.textContent).not.toMatch(/updates to your verified address|OpenRouter/);
});
