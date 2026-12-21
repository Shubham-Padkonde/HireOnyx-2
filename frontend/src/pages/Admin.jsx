import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { loadAdminPage } from './admin/adminApi';
import AdminQueue from './admin/AdminQueue';
import DecisionDialog from './admin/DecisionDialog';
import LoadState from './recruiter/LoadState';

const sections = {
  overview: ['Overview', 'space_dashboard', 'Review company access first, then check each listing separately.'],
  recruiters: ['Recruiters', 'business_center', 'Each employer requires a separate authorization. You can also manage account access here.'],
  jobs: ['Jobs', 'work_outline', 'Check the role, company and requirements before making a listing public.'],
  reports: ['Reports', 'flag', 'Investigate safety concerns about listings. Treat statements and links as untrusted. Keep reporter information private.'],
  history: ['History', 'history', 'Review decisions and recent account and security events, newest first. Times use your local time zone.'],
};
const action = 'inline-flex items-center justify-center gap-2 min-h-10 py-2 px-3 text-body-sm font-semibold rounded-lg hover:bg-surface-container-low';
const panel = 'rounded-xl border border-border-default bg-surface-card';

function Icon({ name }) {
  return <span className="material-symbols-outlined" aria-hidden="true">{name}</span>;
}

function Unlock() {
  const { unlockAdmin } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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

  return (
    <section className={panel + ' max-w-md mx-auto p-6 sm:p-8 my-12 md:my-24'}>
      <div className="w-12 h-12 rounded-xl bg-accent-light text-primary grid place-items-center">
        <Icon name="admin_panel_settings" />
      </div>
      <h1 className="mt-6 mb-2 text-2xl font-bold tracking-tight">Unlock admin access</h1>
      <p className="text-text-secondary text-body-base leading-relaxed">
        Enter the six-digit code from your authenticator app. Access lasts up to ten minutes. Leaving the panel locks it again.
      </p>
      <form className="space-y-4 mt-6" onSubmit={verify}>
        <label htmlFor="admin-code" className="block font-semibold text-body-base">Authenticator code</label>
        <input id="admin-code" required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
          type="text" className="w-full rounded-lg border border-border-strong bg-page-bg p-3 text-center font-mono text-xl tracking-[.35em]"
          value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} disabled={busy} />
        {error && <p role="alert" className="text-error text-body-sm">{error}</p>}
        <button type="submit" disabled={busy || code.length !== 6}
          className="w-full py-3 px-4 bg-primary-container hover:bg-accent-hover text-white font-semibold rounded-lg text-body-base disabled:opacity-50">
          {busy ? 'Checking code…' : 'Unlock admin'}
        </button>
      </form>
    </section>
  );
}

function Overview({ data }) {
  const cards = [
    ['recruiters?status=pending', 'Company requests', data.pending_recruiters, 'Review requests'],
    ['jobs?status=pending', 'Pending jobs', data.pending_jobs, 'Review jobs'],
    ['reports?status=pending', 'Pending reports', data.pending_reports, 'Investigate reports'],
  ];
  return (
    <>
      <div className="grid gap-4 md:grid-cols-3">
        {cards.map(([path, title, count, label]) => (
          <Link key={path} to={'/admin/' + path}
            className={panel + ' p-6 transition-colors hover:border-primary'}>
            <h2 className="text-body-base font-semibold">{title}</h2>
            <div className="font-bold tracking-tight text-4xl mt-3 tabular-nums">{count}</div>
            <span className="text-primary text-body-sm font-semibold flex items-center gap-2 mt-6">
              {label}<Icon name="arrow_forward" />
            </span>
          </Link>
        ))}
      </div>
      <div className={panel + ' mt-5 p-6'}>
        <h2 className="text-headline-sm">Account and listing totals</h2>
        <dl className="mt-4 flex flex-col sm:flex-row gap-6">
          {[
            ['Recruiter accounts', data.recruiter_accounts, 'recruiters'],
            ['Disabled accounts', data.disabled_accounts, 'recruiters?status=disabled'],
            ['Public jobs', data.open_jobs, 'jobs?status=public'],
          ].map(([label, count, path]) => (
            <div key={label} className="flex-1">
              <dt><Link className="text-text-secondary text-body-sm underline underline-offset-4" to={'/admin/' + path}>{label}</Link></dt>
              <dd className="mt-1 font-bold text-xl tabular-nums">{count}</dd>
            </div>
          ))}
        </dl>
      </div>
      <section className="mt-5 p-5 text-body-base bg-accent-light rounded-xl leading-relaxed">
        <h2 className="text-primary font-semibold mb-1">Before approving a recruiter</h2>
        Check the recruiter’s hiring authority through a company contact you obtained independently.
        A confirmed mailbox proves only email access. Treat submitted links and notes as untrusted.
      </section>
    </>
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
      data => { if (!signal.aborted) setResult({ data, revision }); },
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
    <section className="min-w-0">
      <div className="flex items-start justify-between gap-2 mb-6">
        <div>
          <h1 ref={heading} tabIndex={-1} className="text-2xl md:text-3xl font-bold tracking-tight">{title}</h1>
          <p className="text-body-base text-text-secondary mt-2 max-w-xl">{description}</p>
        </div>
        <button type="button" disabled={loading} className={action + ' bg-surface-card border border-border-default'}
          onClick={() => refresh()} aria-label="Refresh">
          <Icon name="refresh" /><span className="hidden sm:inline">Refresh</span>
        </button>
      </div>
      {notice && <p role="status" className="mb-4 p-3 rounded-lg text-body-base bg-score-high-bg text-score-high-text">{notice}</p>}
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
  const navigate = useNavigate();
  if (!profile?.is_reviewer) return <Navigate to="/" replace />;
  return (
    <div className="min-h-screen text-text-primary bg-page-bg [overflow-wrap:anywhere]">
      <header className="bg-surface-card border-b border-border-default">
        <div className="mx-auto max-w-6xl px-4 py-3 sm:px-6 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-primary-container text-white rounded-lg grid place-items-center"><Icon name="shield" /></div>
            <span className="font-bold text-lg tracking-tight">HireOnyx <span className="text-primary">Admin</span></span>
            <span className="px-2 py-1 rounded-md bg-score-low-bg text-score-low-text text-xs font-semibold">Demo</span>
          </div>
          <div className="flex items-center gap-1 flex-wrap">
            {adminActive && (
              <button type="button" onClick={() => lockAdmin()} className={action}>
                <Icon name="lock" />Lock admin
              </button>
            )}
            <button type="button" onClick={() => { logout(); navigate('/', { replace: true }); }} className={action}>Sign out</button>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5">
        <div className="flex items-center justify-between gap-3 flex-wrap text-text-secondary text-body-sm mb-6">
          <Link to="/" className="flex items-center gap-2 hover:text-primary"><Icon name="arrow_back" />Back to HireOnyx</Link>
          <span>Signed in as <bdi>{profile.email}</bdi></span>
        </div>
        {!adminActive ? <Unlock /> : (
          <div className="grid gap-6 lg:grid-cols-[210px_minmax(0,1fr)] pb-16">
            <nav aria-label="Admin" className="grid grid-cols-2 md:grid-cols-5 lg:grid-cols-1 h-fit gap-1 p-1.5 bg-surface-card border border-border-default rounded-xl">
              {Object.entries(sections).map(([key, [name, icon]]) => (
                <NavLink key={key} end to={key === 'overview' ? '/admin' : '/admin/' + key}
                  className={({ isActive }) => 'flex gap-2 items-center px-2 sm:px-3 py-3 rounded-lg text-body-base font-medium ' +
                    (isActive ? 'bg-accent-light text-primary' : 'text-text-secondary hover:bg-surface-container-low')}>
                  <Icon name={icon} />{name}
                </NavLink>
              ))}
            </nav>
            <Routes>
              {Object.keys(sections).map(page => (
                <Route key={page} path={page === 'overview' ? '/' : page} element={<AdminPage key={page} page={page} />} />
              ))}
              <Route path="*" element={<Navigate to="/admin" replace />} />
            </Routes>
          </div>
        )}
      </div>
    </div>
  );
}
