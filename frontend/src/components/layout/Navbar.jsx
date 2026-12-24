import { useEffect, useId, useState, useRef } from 'react';
import { Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import ThemeSwitch from './ThemeSwitch';
import Brand from './Brand';
import { returnPath, verificationState } from '../../lib/destination';

// Mantine NavLink's two fixed sections flank a flexible text column.
export function WorkspaceLink({ to, icon, children, current, trailing }) {
  const Entry = current === undefined ? NavLink : Link;
  const selection = current === undefined ? { end: true } : { 'aria-current': current ? 'page' : undefined };
  return (
    <Entry to={to} className="hx-workspace-link" {...selection}>
      <span className="hx-nav-leading material-symbols-outlined" aria-hidden="true">{icon}</span>
      <span className="hx-nav-body">{children}</span>
      {trailing && <span className="hx-nav-trailing material-symbols-outlined" aria-hidden="true">{trailing}</span>}
    </Entry>
  );
}

// Headless UI Disclosure pattern. Keep normal link semantics and tab order.
function MobileNavigation({ children }) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const opener = useRef(null);
  const container = useRef(null);

  useEffect(() => {
    if (!expanded) return;
    function dismissOutside(event) {
      if (!container.current?.contains(event.target)) setExpanded(false);
    }
    function escape(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setExpanded(false);
      opener.current?.focus();
    }
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('keydown', escape);
    };
  }, [expanded]);

  function toggle() {
    setExpanded(open => !open);
  }

  function handleKeyDown(event) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggle();
    }
  }

  return (
    <div ref={container} className="hx-disclosure">
      <button type="button" className="hx-iconButton hx-menu" ref={opener} aria-expanded={expanded}
        aria-label={expanded ? 'Close menu' : 'Open menu'} aria-controls={expanded ? panelId : undefined}
        onKeyDown={handleKeyDown} onKeyUp={event => { if (event.key === ' ') event.preventDefault(); }} onClick={toggle}>
        <span className="material-symbols-outlined" aria-hidden="true">{expanded ? 'close' : 'menu'}</span>
      </button>
      {expanded && <nav id={panelId} aria-label="Mobile" className="hx-mobile">{children}</nav>}
    </div>
  );
}

export default function Navbar() {
  const { profile, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const home = location.pathname === '/';
  const how = !profile && home && (location.hash || location.state?.sectionHash) === '#how-it-works';
  const staging = import.meta.env.VITE_STAGING_ACCESS === 'true';
  const jobState = verificationState(returnPath(location)) ?? verificationState(location.state?.from);
  const recruiter = profile?.role === 'recruiter';
  const seeker = profile?.role === 'seeker';
  const verify = profile?.email_verified === false && !profile.is_reviewer;
  const inside = recruiter && (location.pathname.startsWith('/recruiter/') || location.pathname === '/post-job');

  const section = location.pathname.split('/')[2];
  const page = location.pathname === '/post-job' ? 'Post a job' :
    ({ dashboard: 'Dashboard', onboarding: 'Companies', jobs: 'My jobs', candidates: 'Candidates', reports: 'Reports' })[section];

  const links = (
    <>
      <div className="hx-links">
        {inside ? <span className="hx-crumb"><span>Recruiter</span>
          <span className="material-symbols-outlined" aria-hidden="true">chevron_right</span>{page}
        </span> : <>
          <Link to="/" replace={how ? false : undefined} aria-current={home && !how ? 'page' : undefined}>Explore</Link>
          <NavLink to="/jobs">Find jobs</NavLink>
        </>}
        {!inside && <NavLink to="/locations">Locations</NavLink>}
        {!profile && <Link to={{ pathname: '/', search: home ? location.search : '', hash: '#how-it-works' }}
          replace={how} aria-current={how ? 'location' : undefined}>How it works</Link>}
        {seeker && <NavLink to="/dashboard">Applications</NavLink>}
        {seeker && verify && <NavLink to="/verify-email">Verify email</NavLink>}
        {recruiter && !inside && <NavLink to="/recruiter/dashboard">Dashboard</NavLink>}
        {recruiter && !inside && <NavLink to={verify ? '/recruiter/onboarding' : '/post-job'}>{verify ? 'Verify account' : 'Post Job'}</NavLink>}
        {profile?.is_reviewer && <NavLink to="/admin">Admin</NavLink>}
      </div>
      <div className="hx-tools">
        {profile ? <>
          {inside && <NavLink className="hx-return" to="/jobs">Find jobs<span aria-hidden="true" className="material-symbols-outlined">north_east</span></NavLink>}
          <NavLink to="/account" title={profile.full_name || profile.email}>
            <span className="hx-avatar" aria-hidden="true">{(profile.full_name || profile.email || '?').split(/\s+/).map(n => n[0]).join('').slice(0,2).toUpperCase()}</span>Account
          </NavLink>
          <button className="hx-signout" onClick={() => { logout(); navigate('/', { replace: true }); }}>Sign out</button>
        </> : <>
          <button onClick={() => navigate('/login', { state: jobState })}>Sign In</button>
          {!staging && <Link to="/signup" state={jobState}>Create account</Link>}
          <Link className="hx-action" to={staging ? '/login' : '/signup'} state={{ from: '/post-job' }}>Post a job
            <span className="material-symbols-outlined" aria-hidden="true">north_east</span>
          </Link>
        </>}
      </div>
    </>
  );

  return (
    <header className={'hx-header' + (location.pathname === '/' ? ' summit-header' : '') + (inside ? ' hx-workbar' : '')}>
      <a href="#main" className="hx-skip">Skip to content</a>
      <div className="hx-wrap hx-headerRow">
        <Link className="hx-logo" to="/"><Brand /></Link>
        {inside ? <span className="hx-context">Recruiter</span> : staging && (
          <span className="hx-context"><Link to="/privacy" title="Use fictional details only">Staging</Link></span>
        )}
        <nav aria-label="Main" className="hx-desktop">{links}</nav>
        <ThemeSwitch className="hx-theme" />
        <MobileNavigation key={location.key}>{links}</MobileNavigation>
      </div>
    </header>
  );
}
