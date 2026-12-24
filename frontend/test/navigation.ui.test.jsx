import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { SectionNavigation } from '../src/App';
import { AuthContext } from '../src/context/AuthContext';
import HiringGuide from '../src/components/jobs/HiringGuide';
import Navbar from '../src/components/layout/Navbar';
import ProtectedRoute from '../src/components/layout/ProtectedRoute';
import RecruiterLayout from '../src/components/layout/RecruiterLayout';
import Privacy from '../src/pages/Privacy';
import Home from '../src/pages/Home';
import { api } from '../src/lib/api';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function HistoryControls() {
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  return <>
    <output data-testid="address" data-from={state?.from}>{pathname + search + hash}</output>
    <button onClick={() => navigate(-1)}>Back</button>
    <button onClick={() => navigate(1)}>Forward</button>
  </>;
}

function guest(path = '/', home = <HiringGuide />) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthContext.Provider value={{ profile: null }}>
        <SectionNavigation />
        <Navbar />
        <button>Outside</button>
        <HistoryControls />
        <Routes>
          <Route path="/" element={home} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="*" element={<p>Other page</p>} />
        </Routes>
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
  const user = guest('/jobs?q=React');
  await user.click(screen.getByRole('button', { name: 'Open menu' }));
  const panel = screen.getByRole('navigation', { name: 'Mobile' });
  await user.click(within(panel).getByRole('link', { name: 'How it works' }));
  await waitFor(() => expect(document.activeElement.id).toBe('how-it-works'));
  expect(screen.getByTestId('address').textContent).toBe('/');
  expect(screen.queryByRole('navigation', { name: 'Mobile' })).toBeNull();
  expect(screen.getByRole('link', { name: 'How it works' }).getAttribute('aria-current')).toBe('location');
  expect(screen.getByRole('link', { name: 'Explore' }).hasAttribute('aria-current')).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByTestId('address').textContent).toBe('/jobs?q=React');
  await user.click(screen.getByRole('button', { name: 'Forward' }));
  await waitFor(() => expect(document.activeElement.id).toBe('how-it-works'));
  expect(screen.getByTestId('address').textContent).toBe('/');
});

test('keyboard and repeat guide jumps preserve the home query and a single Back step', async () => {
  const user = guest('/?source=home');
  const guide = document.getElementById('how-it-works');
  guide.scrollIntoView = vi.fn();
  const link = screen.getByRole('link', { name: 'How it works' });
  expect(link.getAttribute('href')).toBe('/?source=home#how-it-works');
  for (let count = 1; count <= 2; count++) {
    link.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(guide));
    expect(guide.scrollIntoView).toHaveBeenCalledTimes(count);
    expect(screen.getByTestId('address').textContent).toBe('/?source=home');
  }
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('link', { name: 'Explore' }).getAttribute('aria-current')).toBe('page');
});

test('a bookmarked guide opens with a clean address and preserves router state', async () => {
  const user = guest({ pathname: '/', search: '?source=bookmark', hash: '#how-it-works', state: { from: '/jobs' } });
  await waitFor(() => expect(document.activeElement.id).toBe('how-it-works'));
  const address = screen.getByTestId('address');
  expect(address.textContent).toBe('/?source=bookmark');
  expect(address.dataset.from).toBe('/jobs');
  await user.click(screen.getByRole('link', { name: 'Explore' }));
  expect(screen.getByRole('link', { name: 'Explore' }).getAttribute('aria-current')).toBe('page');
});

test('privacy bookmarks and topic clicks retain the query and restore the previous topic on Back', async () => {
  const user = guest('/privacy?lang=en#topic-1');
  await waitFor(() => expect(document.activeElement.id).toBe('topic-1'));
  const topics = within(screen.getByRole('navigation', { name: 'Privacy topics' }));
  await user.click(topics.getAllByRole('link')[1]);
  await waitFor(() => expect(document.activeElement.id).toBe('topic-2'));
  expect(screen.getByTestId('address').textContent).toBe('/privacy?lang=en');
  await user.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(document.activeElement.id).toBe('topic-1'));
  expect(screen.getByTestId('address').textContent).toBe('/privacy?lang=en');
});

test.each(['/#main', '/#topic-1', '/privacy#topic-999', '/jobs#how-it-works', '/#other'])(
  'leaves skip links and unmatched sections alone at %s', path => {
    guest(path);
    expect(screen.getByRole('link', { name: 'Skip to content' }).getAttribute('href')).toBe('#main');
    expect(screen.getByTestId('address').textContent).toBe(path);
  }
);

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

function ReturnPath() {
  const { state } = useLocation();
  return <output>{state?.from}</output>;
}

test('sign-in from a filtered job search carries the search and strips unrelated parameters', async () => {
  render(
    <MemoryRouter initialEntries={['/jobs?q=React&location=Pune&type=remote&extra=discard']}>
      <AuthContext.Provider value={{ profile: null }}>
        <Routes>
          <Route path="/jobs" element={<Navbar />} />
          <Route path="/login" element={<ReturnPath />} />
        </Routes>
      </AuthContext.Provider>
    </MemoryRouter>
  );
  await userEvent.setup().click(screen.getByRole('button', { name: 'Sign In' }));
  expect(await screen.findByText('/jobs?q=React&location=Pune&type=remote')).toBeTruthy();
});

test('the login redirect from a protected queue keeps its selected status', async () => {
  render(
    <MemoryRouter initialEntries={['/admin/history?status=accounts&other=discard']}>
      <AuthContext.Provider value={{ user: null, profile: null }}>
        <Routes>
          <Route path="/admin/history" element={<ProtectedRoute reviewer>History</ProtectedRoute>} />
          <Route path="/login" element={<ReturnPath />} />
        </Routes>
      </AuthContext.Provider>
    </MemoryRouter>
  );
  expect(await screen.findByText('/admin/history?status=accounts')).toBeTruthy();
});

test.each([false, true])('late job results keep the guide in view unless the visitor scrolls (wheel: %s)', async moved => {
  let loaded;
  vi.spyOn(api.jobs, 'list').mockReturnValue(new Promise(resolve => { loaded = resolve; }));
  vi.spyOn(api.jobs, 'locations').mockResolvedValue({ counts: {} });
  guest('/#how-it-works', <Home />);
  const guide = document.getElementById('how-it-works');
  await waitFor(() => expect(document.activeElement).toBe(guide));
  guide.scrollIntoView = vi.fn();
  if (moved) fireEvent.wheel(window, { deltaY: -100 });
  loaded({ jobs: [{ id: 'one', company: 'Example', title: 'Design Engineer', type: 'full-time',
    location: 'Pune', description: 'Build software.' }] });
  await screen.findByRole('link', { name: /Design Engineer/ });
  expect(guide.scrollIntoView).toHaveBeenCalledTimes(moved ? 0 : 1);
  expect(screen.getByTestId('address').textContent).toBe('/');
});
