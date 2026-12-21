import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { daysAgo } from '../../lib/utils';
import StatusBadge from '../../components/applications/StatusBadge';
import ResumeUpload from '../../components/ai/ResumeUpload';
import Footer from '../../components/layout/Footer';

function SkeletonRow() {
  return (
    <div className="flex items-center px-4 gap-3 min-h-[64px] py-3 border-b border-border-default last:border-0 animate-pulse md:grid md:grid-cols-[minmax(0,2fr)_1.5fr_1fr_1fr_auto] md:px-6 md:gap-4 md:min-h-[56px]">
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
  const [apps, setApps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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

        <div className="mb-8">
          <ResumeUpload />
        </div>

        {/* Applications Table */}
        {loading ? (
          <div className="bg-surface-card border border-border-default rounded-xl overflow-hidden">
            {/* Table header skeleton */}
            <div className="hidden md:grid grid-cols-[minmax(0,2fr)_1.5fr_1fr_1fr_auto] h-8 bg-surface-container-low border-b border-border-default px-6 gap-4 items-center">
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
            <p className="text-body-base text-text-secondary">You haven't applied to anything yet.</p>
            <p className="text-body-sm text-text-muted">Start exploring open roles and submit your first application.</p>
            <Link to="/jobs"
              className="h-10 px-5 bg-primary-container text-white font-semibold text-[14px] rounded-lg hover:opacity-90 active:scale-[0.98] transition-all inline-flex items-center gap-2">
              Browse roles →
            </Link>
          </div>
        ) : (
          <div className="bg-surface-card border border-border-default rounded-xl overflow-hidden">
            {/* Column headers */}
            <div className="hidden md:grid grid-cols-[minmax(0,2fr)_1.5fr_1fr_1fr_auto] h-8 bg-surface-container-low border-b border-border-default px-6 gap-4 items-center">
              {['ROLE', 'COMPANY', 'STAGE', 'APPLIED', ''].map((h, i) => (
                <span key={i} className="font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.06em]">{h}</span>
              ))}
            </div>

            <div className="divide-y divide-border-default">
              {apps.map(a => {
                const initial = a.jobs?.company?.[0]?.toUpperCase() || '?';
                const colorCls = AVATAR_COLORS[initial.charCodeAt(0) % AVATAR_COLORS.length];
                const available = a.jobs?.available;
                const Row = available ? Link : 'div';
                return (
                  <Row key={a.id} to={available ? `/jobs/${a.job_id}` : undefined}
                    className="flex items-center px-4 gap-3 min-h-[64px] py-3 transition-colors group md:grid md:grid-cols-[minmax(0,2fr)_1.5fr_1fr_1fr_auto] md:px-6 md:gap-4 md:min-h-[56px]">
                    {/* Role — flex-1 on mobile */}
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-[14px] text-text-primary transition-colors truncate">
                        {!available && <span className="text-text-muted">Unavailable · </span>}{a.jobs?.title}
                      </div>
                      <div className="text-[12px] text-text-secondary truncate">
                        {a.jobs?.company}{a.jobs?.location ? ` · ${a.jobs?.location}` : ''}
                      </div>
                    </div>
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
                    {/* Action — desktop only */}
                    <div className="hidden md:block">
                      {available && <span className="text-body-sm font-medium text-primary flex items-center gap-1">
                        View <span className="material-symbols-outlined text-[14px]">arrow_forward</span>
                      </span>}
                    </div>
                  </Row>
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
