import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../lib/api';
import { daysAgo } from '../../lib/utils';
import StatusBadge from '../../components/applications/StatusBadge';
import ResumeUpload from '../../components/ai/ResumeUpload';
import Footer from '../../components/layout/Footer';
import SubmissionDialog from './SubmissionDialog';

function SkeletonRow() {
  return (
    <div className="flex items-center px-4 gap-3 min-h-[64px] py-3 border-b border-border-default last:border-0 animate-pulse md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_1fr_1fr_120px] md:px-6 md:gap-4 md:min-h-[56px]">
      <div className="flex-1 space-y-1.5 min-w-0">
        <div className="h-3.5 bg-surface-container-high rounded w-40" />
        <div className="h-2.5 bg-surface-container-high rounded w-24 md:hidden" />
      </div>
      <div className="hidden md:flex items-center gap-3">
        <div className="w-7 h-7 rounded bg-surface-container-high flex-shrink-0" />
        <div className="h-3 bg-surface-container-high rounded w-24" />
      </div>
      <div className="hidden md:block h-5 bg-surface-container-high rounded-full w-20" />
      <div className="hidden md:block h-3 bg-surface-container-high rounded w-16 font-mono" />
      <div className="h-5 bg-surface-container-high rounded-full w-20 flex-shrink-0" />
    </div>
  );
}

const AVATAR_COLORS = [
  'bg-accent-light text-primary',
  'bg-surface-container-high text-text-secondary',
  'bg-score-mid-bg text-score-mid-text',
  'bg-score-high-bg text-score-high-text',
];

export default function SeekerDashboard() {
  const { profile } = useAuth();
  const [apps, setApps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [withdrawn, setWithdrawn] = useState(null);

  function handleWithdraw(id) {
    setApps(current => current.filter(app => app.id !== id));
    setWithdrawn(id);
  }

  useEffect(() => {
    let cancelled = false;
    api.applications.mine()
      .then(({ applications }) => { if (!cancelled) setApps(applications); })
      .catch(err => { if (!cancelled) setError(err.message || 'Could not load applications.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const reviewCount = apps.filter(a => a.status === 'reviewing').length;
  const selectedCount = apps.filter(a => a.status === 'selected').length;

  return (
    <div className="min-h-screen bg-page-bg">
      <div className="max-w-[1280px] mx-auto px-4 md:px-margin-page pt-8 md:pt-10 pb-24 md:pb-20">

        {/* Page header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-8">
          <div>
            <h1 className="font-bold text-[26px] text-text-primary">My Applications</h1>
            {!loading && !error && <div className="flex items-center gap-3 mt-2 text-body-sm text-text-secondary flex-wrap">
              <span className="font-medium text-text-primary">{apps.length}</span>
              <span className="text-text-muted">total</span>
              <span className="text-border-strong">·</span>
              <span className="font-medium text-text-primary">{reviewCount}</span>
              <span className="text-text-muted">in review</span>
              <span className="text-border-strong">·</span>
              <span className="font-medium text-text-primary">{selectedCount}</span>
              <span className="text-text-muted">selected</span>
            </div>}
          </div>
          <Link to="/jobs"
            className="flex items-center gap-1 text-body-sm font-medium text-primary hover:underline flex-shrink-0">
            Browse Jobs
            <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
          </Link>
        </div>

        {profile.email_verified !== true && (
          <aside className="mb-6 bg-accent-light p-4 rounded-xl text-body-base">
            <p className="text-text-primary">Confirm your email to compare skills, apply for jobs, report a listing and receive status updates.</p>
            <Link to="/verify-email" className="inline-block text-primary font-semibold underline mt-2">Verify email</Link>
          </aside>
        )}
        {profile.email_verified === true && (
          <div className="mb-8">
            <ResumeUpload />
          </div>
        )}

        {withdrawn && (
          <p key={withdrawn} role="status" className="mb-4 rounded-lg bg-score-high-bg text-score-high-text text-body-base px-4 py-3">
            Application withdrawn. Your submission has been deleted.
          </p>
        )}

        {/* Applications Table */}
        {loading ? (
          <div className="bg-surface-card border border-border-default rounded-xl overflow-hidden">
            {/* Table header skeleton */}
            <div className="hidden md:grid grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_1fr_1fr_120px] h-8 bg-surface-container-low border-b border-border-default px-6 gap-4 items-center">
              {['ROLE', 'COMPANY', 'STAGE', 'APPLIED', ''].map((h, i) => (
                <span key={i} className="font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.06em]">{h}</span>
              ))}
            </div>
            {Array.from({ length: 4 }).map((_, i) => <SkeletonRow key={i} />)}
          </div>
        ) : error ? (
          <p role="alert" className="text-body-sm text-error">{error}</p>
        ) : apps.length === 0 ? (
          <div className="bg-surface-card border border-border-default rounded-xl flex flex-col items-center justify-center py-20 gap-4">
            <p className="text-body-base text-text-secondary">No applications to show.</p>
            <p className="text-body-sm text-text-muted">Explore open roles and apply when you are ready.</p>
            <Link to="/jobs"
              className="h-10 px-5 bg-primary-container text-white font-semibold text-[14px] rounded-lg hover:opacity-90 active:scale-[0.98] transition-all inline-flex items-center gap-2">
              Browse roles →
            </Link>
          </div>
        ) : (
          <div className="bg-surface-card border border-border-default rounded-xl overflow-hidden">
            {/* Column headers */}
            <div className="hidden md:grid grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_1fr_1fr_120px] h-8 bg-surface-container-low border-b border-border-default px-6 gap-4 items-center">
              {['ROLE', 'COMPANY', 'STAGE', 'APPLIED', ''].map((h, i) => (
                <span key={i} className="font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.06em]">{h}</span>
              ))}
            </div>

            <div className="divide-y divide-border-default">
              {apps.map(a => {
                const initial = a.jobs?.company?.[0]?.toUpperCase() || '?';
                const colorCls = AVATAR_COLORS[initial.charCodeAt(0) % AVATAR_COLORS.length];
                const available = a.jobs?.available;
                const Title = available ? Link : 'div';
                return (
                  <div key={a.id}
                    className="grid items-center px-4 gap-x-3 min-h-[64px] py-3 grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_1fr_1fr_120px] md:px-6 md:gap-4 md:min-h-[56px]">
                    {/* Closed jobs still have accessible submissions. */}
                    <Title to={available ? `/jobs/${a.job_id}` : undefined} className="min-w-0">
                      <div className={`font-medium text-[14px] truncate ${available ? 'text-primary hover:underline' : 'text-text-primary'}`}>
                        {!available && <span className="text-text-muted">Unavailable · </span>}{a.jobs?.title}
                      </div>
                      <div className="text-[12px] text-text-secondary truncate">
                        {a.jobs?.company}{a.jobs?.location ? ` · ${a.jobs?.location}` : ''}
                      </div>
                    </Title>
                    {/* Company — desktop only */}
                    <div className="hidden md:flex items-center gap-3">
                      <div className={`w-7 h-7 flex items-center justify-center font-bold text-[11px] rounded border border-border-default flex-shrink-0 ${colorCls}`}>
                        {initial}
                      </div>
                      <span className="text-body-sm text-text-secondary truncate">{a.jobs?.company}</span>
                    </div>
                    {/* Stage — always visible, flex-shrink-0 on mobile */}
                    <div className="flex-shrink-0"><StatusBadge status={a.status} /></div>
                    {/* Applied — desktop only */}
                    <div className="hidden md:block font-mono text-[12px] text-text-muted">{daysAgo(a.applied_at)}</div>
                    <div className="col-span-2 md:col-span-1 md:text-right">
                      <SubmissionDialog application={a} onWithdraw={handleWithdraw} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <Footer />
    </div>
  );
}
