import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { BrowserRouter, Routes, Route, Navigate, matchPath, useLocation, useNavigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { isStarting, subscribeToStartup } from './lib/renderWake';
import { usePageTitle } from './lib/usePageTitle';
import { useAuth } from './context/AuthContext';
import AuthProvider from './context/AuthProvider';
import MatchingProvider from './components/ai/MatchingProvider';
import Onboarding from './pages/Onboarding';
import ThemeProvider from './context/ThemeProvider';
import ProtectedRoute from './components/layout/ProtectedRoute';
import Navbar from './components/layout/Navbar';
import ErrorBoundary from './components/ErrorBoundary';

import Locations from './pages/Locations';
import Home from './pages/Home';
import Account from './pages/Account';
import Privacy from './pages/Privacy';
import Login from './pages/Login';
import VerifyEmail from './pages/VerifyEmail';
import ForgotPassword from './pages/ForgotPassword';
import Signup from './pages/Signup';
import Jobs from './pages/Jobs';
import JobDetail from './pages/JobDetail';
import PostJob from './pages/PostJob';
import NotFound from './pages/NotFound';
import SeekerDashboard from './pages/seeker/SeekerDashboard';
import RecruiterDashboard from './pages/recruiter/RecruiterDashboard';
import ApplicantsList from './pages/recruiter/ApplicantsList';
import ActiveJobs from './pages/recruiter/ActiveJobs';
import Candidates from './pages/recruiter/Candidates';
import Reports from './pages/recruiter/Reports';

import './styles/globals.css';
import './styles/explore.css';
import './styles/navigation.css';
import './styles/action-controls.css';
import './styles/appearance.css';
import './styles/summit.css';

const Admin = lazy(() => import('./pages/Admin'));

function StartupNotice() {
  const slow = useSyncExternalStore(subscribeToStartup, isStarting);
  return slow ? (
    <p className="hx-startup" role="status">
      Connecting to HireOnyx… The first request after a break can take about a minute.
    </p>
  ) : null;
}

function AdminRoute() {
  const { lockAdmin } = useAuth();
  useEffect(() => () => lockAdmin(), [lockAdmin]);
  return <Suspense fallback={<p role="status" className="p-6">Opening admin…</p>}><Admin /></Suspense>;
}

export default function App() {
  return (
    <BrowserRouter useTransitions={false}>
      <ThemeProvider>
        <AuthProvider>
          <SessionContent />
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

const titles = {
  '/': 'Jobs and internships', '/locations': 'Locations', '/jobs': 'Browse jobs', '/login': 'Sign in', '/signup': 'Create account',
  '/verify-email': 'Verify email', '/forgot-password': 'Reset password',
  '/account': 'Account security', '/privacy': 'How data is used', '/post-job': 'Submit a role', '/dashboard': 'My applications',
  '/recruiter/dashboard': 'Recruiter dashboard', '/recruiter/candidates': 'Candidates',
  '/recruiter/reports': 'Reports', '/recruiter/jobs': 'My jobs', '/recruiter/onboarding': 'Recruiter verification',
};

function keepGuideInView(target) {
  // Cards arriving above the guide can move it below the viewport. Correct
  // once after the list settles, unless the visitor has already moved on.
  const openings = document.getElementById('home-openings');
  if (openings?.getAttribute('aria-busy') !== 'true') return;
  const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  const observer = new MutationObserver(() => {
    if (openings.getAttribute('aria-busy') === 'true') return;
    stop();
    if (document.activeElement === target) target.scrollIntoView?.();
  });
  function stop() {
    observer.disconnect();
    for (const input of inputs) window.removeEventListener(input, stop);
  }
  observer.observe(openings, { attributes: true, attributeFilter: ['aria-busy'] });
  for (const input of inputs) window.addEventListener(input, stop, { passive: true });
  return stop;
}

// Keep real fragment links for bookmarks and new tabs. Once a known section
// exists, keep its destination in this history entry so Back still works.
export function SectionNavigation() {
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  const fragment = hash || state?.sectionHash;
  const previousPage = useRef(pathname);
  const guide = pathname === '/' && fragment === '#how-it-works';
  const topic = /^\/privacy\/?$/i.test(pathname) && typeof fragment === 'string' && /^#topic-\d+$/.test(fragment);
  const section = guide || topic ? fragment.slice(1) : null;

  // Animate the incoming view only. Never retain an outgoing user's page,
  // re-mount admin on a queue change or move focus while typing a search.
  useLayoutEffect(() => {
    if (previousPage.current === pathname) return;
    previousPage.current = pathname;
    const main = document.getElementById('main');
    if (!main || section || hash) return;
    if (!main.contains(document.activeElement)) main.focus({ preventScroll: true });
    const motion = window.matchMedia?.('(prefers-reduced-motion: no-preference)');
    if (!motion?.matches || !main.animate) return;
    const transition = main.animate([{ opacity: 0.35 }, { opacity: 1 }], {
      duration: 175, easing: 'cubic-bezier(.2,.7,.2,1)',
    });
    const stop = () => transition.cancel();
    motion.addEventListener('change', stop);
    return () => {
      motion.removeEventListener('change', stop);
      stop();
    };
  }, [pathname, section, hash]);

  useEffect(() => {
    if (!section || !hash || !document.getElementById(section)) return;
    navigate({ pathname, search }, { replace: true, state: { ...state, sectionHash: hash } });
  }, [section, hash, navigate, pathname, search, state]);

  useEffect(() => {
    if (section && !hash) {
      const target = document.getElementById(section);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.();
      if (target && guide) return keepGuideInView(target);
    } else if (!section && hash !== '#main') document.documentElement.scrollTop = 0;
  }, [pathname, hash, section, guide]);
  return null;
}

function SessionContent() {
  const { pathname } = useLocation();
  const admin = /^\/admin(?:\/|$)/i.test(pathname);
  const route = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const pageTitle = titles[route]
    || (matchPath('/recruiter/jobs/:id/applicants', route) && 'Job applicants')
    || (matchPath('/jobs/:id', route) && 'Job details');
  usePageTitle(admin ? 'Admin' : pageTitle || 'Page not found');
  const { user } = useAuth();
  return (
    <ErrorBoundary key={user?.id || 'guest'}>
      <MatchingProvider>
        <SectionNavigation />
        {!admin && <Navbar />}
        <StartupNotice />
        <main id="main" tabIndex={-1} style={{ flex: 1 }}>
          <Routes>
            <Route path="/review" element={<Navigate replace to="/admin" />} />
            <Route path="/admin/*" element={<ProtectedRoute reviewer><AdminRoute /></ProtectedRoute>} />
            <Route path="/recruiter/onboarding" element={<ProtectedRoute requiredRole="recruiter"><Onboarding /></ProtectedRoute>} />
            <Route path="/" element={<Home />} />
            <Route path="/locations" element={<Locations />} />
            <Route path="/account" element={<ProtectedRoute><Account /></ProtectedRoute>} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/login" element={<Login />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/verify-email" element={<ProtectedRoute requiredRole="seeker"><VerifyEmail /></ProtectedRoute>} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/jobs" element={<Jobs />} />
            <Route path="/jobs/:id" element={<JobDetail />} />
            <Route
              path="/post-job"
              element={
                <ProtectedRoute requiredRole="recruiter">
                  <PostJob />
                </ProtectedRoute>
              }
            />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute requiredRole="seeker">
                  <SeekerDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/recruiter/dashboard"
              element={
                <ProtectedRoute requiredRole="recruiter">
                  <RecruiterDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/recruiter/jobs/:id/applicants"
              element={
                <ProtectedRoute requiredRole="recruiter">
                  <ApplicantsList />
                </ProtectedRoute>
              }
            />
            <Route
              path="/recruiter/jobs"
              element={
                <ProtectedRoute requiredRole="recruiter">
                  <ActiveJobs />
                </ProtectedRoute>
              }
            />
            <Route
              path="/recruiter/candidates"
              element={
                <ProtectedRoute requiredRole="recruiter">
                  <Candidates />
                </ProtectedRoute>
              }
            />
            <Route
              path="/recruiter/reports"
              element={
                <ProtectedRoute requiredRole="recruiter">
                  <Reports />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
        <Toaster
          position="bottom-right"
          containerClassName={pathname.startsWith('/recruiter/') ? 'recruiter-notices' : undefined}
          toastOptions={{
            style: {
              background: 'var(--c-surface)',
              color: 'var(--c-text)',
              border: '1px solid var(--c-border)',
              fontFamily: 'Inter, sans-serif',
              fontSize: '14px',
              borderRadius: '10px',
              boxShadow: '0 4px 24px rgba(0,0,0,0.08)',
            },
            success: {
              iconTheme: { primary: 'var(--c-score-high-text)', secondary: 'var(--c-score-high-bg)' },
            },
            error: {
              iconTheme: { primary: 'var(--c-error)', secondary: '#ffdad6' },
            },
            duration: 3500,
          }}
        />
      </MatchingProvider>
    </ErrorBoundary>
  );
}
