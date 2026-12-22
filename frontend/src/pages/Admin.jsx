import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { formatDateTime, formatTime } from '../lib/utils';
import Brand from '../components/layout/Brand';
import { loadAdminPage } from './admin/adminApi';
import AdminQueue from './admin/AdminQueue';
import DecisionDialog from './admin/DecisionDialog';
import LoadState from './recruiter/LoadState';
import Icon from './admin/Icon';
import Enrollment from './admin/Enrollment';
import '../styles/admin.css';

const sections = {
  overview: ['Overview', 'space_dashboard', 'Check pending requests and investigate safety concerns.'],
  recruiters: ['Recruiters', 'group', 'Confirm hiring authority separately for each company.'],
  jobs: ['Jobs', 'work_outline', 'Check the employer, responsibilities and hiring terms before publication.'],
  reports: ['Reports', 'outlined_flag', 'Treat claims and links as untrusted. Keep reporter information private.'],
  history: ['History', 'history', 'Account activity and review decisions, newest first. Times are in India Standard Time (IST).'],
};

function UnlockForm() {
  const { unlockAdmin } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);

  async function verify(event) {
    event.preventDefault();
    if (busy || !/^\d{6}$/.test(code)) return;
    setBusy(true);
    setError('');
    try {
      const result = await unlockAdmin(code);
      if (result.error) setError(result.error.message || 'Verification failed. Try a new code.');
    } catch {
      setError('Could not verify your code. Try again.');
    } finally {
      setCode('');
      setBusy(false);
    }
  }

  useEffect(() => {
    if (error && !busy) input.current?.focus();
  }, [error, busy]);

  return (
    <>
      <form onSubmit={verify}>
        <label htmlFor="admin-code">Authenticator code</label>
        <input id="admin-code" ref={input} required autoComplete="one-time-code" inputMode="numeric"
          pattern="[0-9]{6}" maxLength={6} type="text" placeholder="000000" aria-invalid={Boolean(error)}
          aria-describedby={error ? 'ops-code-error' : undefined}
          value={code} onChange={e => { setCode(e.target.value.replace(/\D/g, '')); setError(''); }} disabled={busy} />
        {error && <p id="ops-code-error" role="alert">{error}</p>}
        <button type="submit" disabled={busy || code.length !== 6} className="ops-btn ops-primary">
          {busy ? 'Checking code…' : 'Unlock admin'} <Icon name="arrow_forward" />
        </button>
      </form>
      <p className="ops-expiry"><Icon name="schedule" />Access lasts up to ten minutes. Leaving this panel locks it again.</p>
    </>
  );
}

function Unlock({ email }) {
  const standard = (
    <>
      <svg width="74" height="64" viewBox="0 0 74 64" fill="none" aria-hidden="true">
        <g stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
          <g transform="rotate(-12 28 27)">
            <rect x="6" y="10" width="45" height="33" rx="5" fill="var(--c-bg)" />
            <path d="M7 17h43v5H7z" fill="currentColor" />
          </g>
          <rect x="17" y="18" width="51" height="38" rx="6" fill="var(--c-surface)" />
          <path d="M25 27h20m-20 5h10" strokeLinecap="round" />
          <path d="M17 37h51v13q0 6-6 6H23q-6 0-6-6Z" fill="currentColor" />
        </g>
        {[26,33,40,47,54,61].map(x => <circle key={x} cx={x} cy="46" r="1.9" fill="var(--c-surface)" />)}
        <path d="m56 9 12 4v8q0 9-12 15-12-6-12-15v-8z" fill="var(--signal)" />
        <path d="m51 21 4 4 7-8" stroke="#191a18" strokeWidth="2.5" />
      </svg>
      <h1>Unlock admin access</h1>
      <p>Enter the six-digit code from the authenticator app linked to <bdi>{email}</bdi>.</p>
      <UnlockForm />
    </>
  );
  return (
    <section className="ops-unlock">
      <div className="ops-gate">
        {import.meta.env.VITE_STAGING_ACCESS === 'true' || import.meta.env.HIREONYX_INITIAL_SETUP
          ? <Enrollment email={email} codeForm={<UnlockForm />}>{standard}</Enrollment>
          : standard}
      </div>
      <Link className="ops-inline" to="/"><Icon name="arrow_back" />Back to HireOnyx</Link>
    </section>
  );
}

function Overview({ data }) {
  const queues = [
    ['recruiters', 'Company requests', data.pending_recruiters, 'Review requests', 'var(--signal)'],
    ['jobs', 'Pending jobs', data.pending_jobs, 'Review jobs', 'var(--ops-blue)'],
    ['reports', 'Pending reports', data.pending_reports, 'Investigate reports', 'var(--ops-green)'],
  ];
  const total = queues.reduce((sum, row) => sum + (row[2] ?? 0), 0);
  const share = count => total ? (count ?? 0) / total * 100 : 0;
  const totals = [
    ['Recruiter accounts', data.recruiter_accounts, 'recruiters', 'group'],
    ['Disabled accounts', data.disabled_accounts, 'recruiters?status=disabled', 'person_off'],
    ['Public jobs', data.open_jobs, 'jobs?status=public', 'work_outline'],
  ];
  const history = [
    ['companies', 'Company decisions', 'domain'],
    ['jobs', 'Job decisions', 'work_outline'],
    ['reports', 'Report outcomes', 'flag'],
    ['accounts', 'Account changes', 'manage_accounts'],
    ['security', 'Admin access', 'shield'],
  ];
  return (
    <div className="ops-summary">
      <section>
        <h2 className="ops-subhead">Review queue</h2>
        <div className="ops-panel ops-overview">
          <div className="ops-ring">
            <svg viewBox="0 0 120 120" aria-hidden="true" fill="none" strokeWidth="9">
              <circle cx="60" cy="60" r="53" stroke="var(--c-s2)" />
              {queues.map(([key,,count,,color], i) => {
                const offset = queues.slice(0, i).reduce((sum, row) => sum + share(row[2]), 0);
                const width = share(count);
                return width > 0 && <circle key={key} cx="60" cy="60" r="53" transform="rotate(-90 60 60)"
                  stroke={color} pathLength="100" strokeDasharray={width + ' 100'} strokeDashoffset={-offset} />;
              })}
            </svg>
            <strong>{total}</strong>
            <span>Awaiting review</span>
          </div>
          <div className="ops-links">
            {queues.map(([key, name, count, label, color]) => (
              <Link key={key} to={'/admin/' + key + '?status=pending'} aria-label={[name, count, label].join(' ')}>
                <i style={{ background: color }} aria-hidden="true" />
                <h3>{name}</h3>
                <strong>{count ?? '—'}</strong>
                <span>{label} <Icon name="arrow_forward" /></span>
              </Link>
            ))}
          </div>
        </div>
      </section>
      <section>
        <h2 className="ops-subhead">Accounts and listings</h2>
        <div className="ops-panel ops-totals">
          {totals.map(([label, count, path, icon]) => (
            <Link key={path} to={'/admin/' + path}>
              <Icon name={icon} />
              <span>{label}</span>
              <strong>{count ?? '—'}</strong>
              <Icon name="chevron_right" />
            </Link>
          ))}
        </div>
      </section>
      <section>
        <h2 className="ops-subhead">Review checklist</h2>
        <div className="ops-panel ops-guide">
          <div>
            <Icon name="verified_user" />
            <div>
              <h3>Confirm hiring authority</h3>
              <p>Use a company contact you found independently. A verified email only confirms mailbox access.</p>
            </div>
          </div>
          <div>
            <Icon name="fact_check" />
            <div>
              <h3>Check each listing</h3>
              <p>Confirm the role belongs to the employer. Read the full description, pay and requirements before publishing.</p>
            </div>
          </div>
          <div>
            <Icon name="privacy_tip" />
            <div>
              <h3>Protect the reporter</h3>
              <p>Treat submitted links and notes as untrusted. Keep names and private details out of reasons the employer can see.</p>
            </div>
          </div>
        </div>
      </section>
      <section>
        <h2 className="ops-subhead">Review history</h2>
        <div className="ops-panel ops-history">
          {history.map(([filter, label, icon]) => (
            <Link key={filter} to={'/admin/history?status=' + filter}>
              <Icon name={icon} />{label}<Icon name="chevron_right" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

function AdminPage({ page }) {
  const heading = useRef(null);
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState(null);
  const [search, setSearch] = useState('');
  const [index, setIndex] = useState(0);
  const [notice, setNotice] = useState('');
  const [title, , description] = sections[page];
  const loading = result?.revision !== revision;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    loadAdminPage(page, signal).then(
      data => { if (!signal.aborted) setResult({ data, revision, updatedAt: new Date() }); },
      error => { if (!signal.aborted) setResult({ error, revision }); },
    );
    return () => controller.abort();
  }, [page, revision]);

  function refresh(message = '') {
    setSelection(null);
    setNotice(message);
    setRevision(n => n + 1);
  }

  return (
    <section className="ops-page">
      <header className="ops-heading">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        <div className="ops-refresh">
          {!loading && result.updatedAt && (
            <time dateTime={result.updatedAt.toISOString()} title={formatDateTime(result.updatedAt, { seconds: true })}>
              Updated {formatTime(result.updatedAt)}
            </time>
          )}
          <button type="button" disabled={loading} className="ops-btn"
            onClick={() => refresh()} aria-label="Refresh">
            <Icon name="refresh" /><span>Refresh</span>
          </button>
        </div>
        <p>{description}</p>
      </header>
      {notice && <p role="status" className="ops-success"><Icon name="check_circle" />{notice}</p>}
      {loading || result.error ? (
        <LoadState error={loading ? null : result.error} label={title.toLowerCase()} reload={() => refresh()} />
      ) : page === 'overview' ? (
        <Overview data={result.data} />
      ) : (
        <AdminQueue page={page} items={result.data} open={setSelection}
          search={search} setSearch={setSearch} index={index} setIndex={setIndex} />
      )}
      {selection && <DecisionDialog selection={selection} fallbackFocus={heading} onClose={() => setSelection(null)} refresh={refresh} />}
    </section>
  );
}

export default function Admin() {
  const { profile, adminActive, lockAdmin, logout } = useAuth();
  const theme = useTheme();
  const navigate = useNavigate();
  if (!profile?.is_reviewer) return <Navigate to="/" replace />;
  return (
    <div className="ops">
      <header className="ops-bar">
        <Link to="/" className="ops-brand" aria-label="HireOnyx home"><Brand /></Link>
        <span className="ops-context">Admin workspace</span>
        <div className="ops-actions">
          {theme && <button type="button" className="ops-quiet" onClick={theme.toggle}
            aria-label={theme.dark ? 'Switch to light mode' : 'Switch to dark mode'}>
            <Icon name={theme.dark ? 'light_mode' : 'dark_mode'} />
          </button>}
          {adminActive && (
            <button type="button" onClick={() => lockAdmin()} className="ops-btn" aria-label="Lock admin" title="Lock admin">
              <Icon name="lock" /><span>Lock admin</span>
            </button>
          )}
          <button type="button" onClick={() => { logout(); navigate('/', { replace: true }); }}
            className="ops-quiet" aria-label="Sign out" title="Sign out">
            <Icon name="logout" /><span>Sign out</span>
          </button>
        </div>
      </header>
      {!adminActive ? <Unlock key={profile.id} email={profile.email} /> : (
        <div className="ops-layout">
          <aside className="ops-side">
            <nav aria-label="Admin">
              {Object.entries(sections).map(([key, [name, icon]]) => (
                <NavLink key={key} end to={key === 'overview' ? '/admin' : '/admin/' + key}>
                  <Icon name={icon} />{name}
                </NavLink>
              ))}
            </nav>
            <Link to="/" className="ops-back"><Icon name="arrow_back" />Back to HireOnyx</Link>
            <div className="ops-reviewer">
              <Icon name="admin_panel_settings" />
              <span>Reviewer</span>
              <bdi>{profile.email}</bdi>
            </div>
          </aside>
          <Routes>
            {Object.keys(sections).map(page => (
              <Route key={page} path={page === 'overview' ? '/' : page} element={<AdminPage key={page} page={page} />} />
            ))}
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </div>
      )}
    </div>
  );
}
