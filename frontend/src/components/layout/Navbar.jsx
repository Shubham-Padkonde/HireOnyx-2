import { useState, useRef } from 'react';
import { Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import Brand from './Brand';
import { verificationState } from '../../lib/destination';

export default function Navbar() {
  const { profile, logout } = useAuth();
  const { dark, toggle } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [menu, setMenu] = useState(null);
  const opener = useRef(null);
  const expanded = menu === location.key;
  const staging = import.meta.env.VITE_STAGING_ACCESS === 'true';
  const jobState = verificationState(location.pathname) ?? verificationState(location.state?.from);
  const recruiter = profile?.role === 'recruiter';
  const seeker = profile?.role === 'seeker';
  const verify = profile?.email_verified === false && !profile.is_reviewer;
  const inside = recruiter && (location.pathname.startsWith('/recruiter/') || location.pathname === '/post-job');

  const section = location.pathname.split('/')[2];
  const page = location.pathname === '/post-job' ? 'Post a job' :
    ({ dashboard: 'Dashboard', onboarding: 'Companies', jobs: 'My jobs', candidates: 'Candidates', reports: 'Reports' })[section];

  function close() {
    setMenu(null);
    opener.current?.focus();
  }

  const links = (
    <>
      <div className="hx-links">
        {inside ? <span className="hx-crumb"><span>Recruiter</span>
          <span className="material-symbols-outlined" aria-hidden="true">chevron_right</span>{page}
        </span> : <>
          <NavLink to="/" end>Explore</NavLink>
          <NavLink to="/jobs">Find jobs</NavLink>
        </>}
        {!inside && <NavLink to="/locations">Locations</NavLink>}
        {!profile && <Link to="/#how-it-works">How it works</Link>}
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
    <header className={'hx-header' + (inside ? ' hx-workbar' : '')} onKeyDown={e => { if (expanded && e.key === 'Escape') close(); }}
      onBlur={e => { if (expanded && !e.currentTarget.contains(e.relatedTarget)) setMenu(null); }}>
      <a href="#main" className="hx-skip">Skip to content</a>
      <div className="hx-wrap hx-headerRow">
        <Link className="hx-logo" to="/"><Brand /></Link>
        {inside ? <span className="hx-context">Recruiter</span> : staging && (
          <span className="hx-context"><Link to="/privacy" title="Use fictional details only">Staging</Link></span>
        )}
        <button type="button" className="hx-iconButton hx-theme" onClick={toggle}
          aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}>
          <span className="material-symbols-outlined" aria-hidden="true">{dark ? 'light_mode' : 'dark_mode'}</span>
        </button>
        <button type="button" className="hx-iconButton hx-menu" ref={opener} aria-expanded={expanded}
          aria-label={expanded ? 'Close menu' : 'Open menu'} aria-controls="navigation" onClick={() => expanded ? close() : setMenu(location.key)}>
          <span className="material-symbols-outlined" aria-hidden="true">{expanded ? 'close' : 'menu'}</span>
        </button>
        <nav aria-label="Main" className="hx-desktop">{links}</nav>
        {expanded && <nav id="navigation" aria-label="Mobile" className="hx-mobile" onClick={() => setMenu(null)}>{links}</nav>}
      </div>
    </header>
  );
}
