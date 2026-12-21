import { useState, useEffect, useContext } from 'react';
import { Link } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { matchJobs } from '../lib/aiMatchingApi';
import { PAGE_SIZE } from '../lib/matching';
import { MatchingContext } from '../components/ai/matchingContext';
import JobFilters from '../components/jobs/JobFilters';
import JobCard from '../components/jobs/JobCard';
import ResumeUpload from '../components/ai/ResumeUpload';

const emptyFilters = { role: '', location: '', types: [] };
/* ── Skeleton rows for loading state ── */
function SkeletonJobRow() {
  return (
    <div className="flex items-center px-4 gap-3 min-h-[64px] py-3 border-b border-border-default last:border-0 animate-pulse lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_1fr_1fr_1.3fr] lg:px-6 lg:gap-4 lg:min-h-[64px]">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <div className="w-8 h-8 rounded-lg bg-surface-container-high flex-shrink-0" />
        <div className="space-y-1.5 flex-1">
          <div className="h-3.5 bg-surface-container-high rounded w-36" />
          <div className="h-2.5 bg-surface-container-high rounded w-24" />
        </div>
      </div>
      <div className="hidden lg:block h-3 bg-surface-container-high rounded w-20" />
      <div className="hidden lg:block h-5 bg-surface-container-high rounded-full w-16" />
      <div className="hidden lg:block h-3 bg-surface-container-high rounded w-20" />
      <div className="flex items-center gap-2 flex-shrink-0">
        <div className="h-6 bg-surface-container-high rounded-full w-14" />
      </div>
    </div>
  );
}

export default function Jobs() {
  const { profile: userProfile } = useAuth();
  const { skills: detectedSkills } = useContext(MatchingContext);
  const seeker = userProfile?.role === 'seeker';
  const verified = seeker && userProfile.email_verified === true;
  const skills = verified ? detectedSkills : null;
  const [response, setResponse] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [matches, setMatches] = useState(null);

  const query = search.trim();
  const types = filters.types.join(',');
  const { role, location } = filters;
  const key = JSON.stringify([query, role, location, types, page, attempt]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      api.jobs.list({ search: query, role, location, types, page, limit: PAGE_SIZE }, signal)
        .then(({ jobs, total }) => {
          if (signal.aborted) return;
          // The last item on this page may have closed since the previous request.
          const last = Math.max(1, Math.ceil(total / PAGE_SIZE));
          if (page > last) setPage(last);
          else setResponse({ key, jobs, total });
        })
        .catch(err => {
          if (!signal.aborted) setResponse({ key, error: err.message || 'Jobs unavailable.' });
        });
    }, query ? 180 : 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, query, role, location, types, page]);

  const loading = response?.key !== key;
  const { jobs: paginated = [], total = 0, error } = loading ? {} : response;
  const totalPages = Math.ceil(total / PAGE_SIZE);
  const visibleIds = paginated.map(job => job.id).join(',');

  useEffect(() => {
    if (!skills || !visibleIds) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      matchJobs(skills, visibleIds.split(','), signal)
        .then(scores => { if (!signal.aborted) setMatches({ skills, visibleIds, scores }); })
        .catch(() => { if (!signal.aborted) setMatches({ skills, visibleIds, scores: null }); });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [skills, visibleIds]);

  // Hide stale results immediately on filter, page or profile changes.
  const currentMatches = skills && matches?.skills === skills && matches.visibleIds === visibleIds
    ? matches : null;

  function changeFilters(next) {
    setFilters(next);
    setPage(1);
  }

  function resetFilters() {
    setSearch('');
    changeFilters(emptyFilters);
  }

  const filterControls = <JobFilters filters={filters} onChange={changeFilters} reset={resetFilters} />;

  return (
    <div className="flex w-full max-w-[1440px] mx-auto min-h-[calc(100vh-60px)]">
      {/* Sidebar — desktop only */}
      <aside className="hidden lg:block w-[212px] flex-shrink-0 sticky top-nav-height h-[calc(100vh-60px)] overflow-y-auto border-r border-border-default bg-surface-container-lowest p-margin-page">
        {filterControls}
      </aside>

      {/* Main content */}
      <section className="flex-1 bg-page-bg px-4 pt-4 pb-24 lg:p-margin-page flex flex-col gap-6 min-w-0">

        {/* Header bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-bold text-[22px] text-text-primary">Available Jobs</h1>
            <p className="text-body-sm text-text-secondary mt-0.5">
              {error ? 'Jobs unavailable' : loading ? 'Loading…' : `${total} role${total !== 1 ? 's' : ''} found`}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {/* Search */}
            <div className="relative w-full sm:w-[240px]">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-text-muted text-[16px]">search</span>
              <input
                value={search}
                onChange={e => { setSearch(e.target.value); setPage(1); }}
                type="search" maxLength={160} aria-label="Search roles, skills, companies or locations" placeholder="Search roles, skills…"
                className="w-full h-input-height pl-9 pr-3 bg-surface-card border border-border-default rounded-lg text-body-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-primary-container focus:ring-2 focus:ring-primary-container/10 transition-all"
              />
            </div>
          </div>
        </div>

        {seeker && !verified && (
          <p className="text-body-base text-text-secondary bg-accent-light p-4 rounded-xl">
            <Link to="/verify-email" state={{ from: '/jobs' }} className="text-primary font-semibold underline">Verify your email</Link>
            {' '}to compare your skills, apply or report a job. You can still browse all open roles.
          </p>
        )}
        {verified && (
          <>
            <ResumeUpload onClear={() => setMatches(null)} />
            {currentMatches && !currentMatches.scores && (
              <p role="alert" className="text-body-sm text-error">Match unavailable. You can still browse and apply.</p>
            )}
          </>
        )}

        {/* Table / Loading / Empty */}
        {loading ? (
          <div className="bg-surface-card border border-border-default rounded-xl overflow-hidden">
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonJobRow key={i} />
            ))}
          </div>
        ) : error ? (
          <p role="alert" className="text-body-base text-error">{error}{' '}
            <button onClick={() => setAttempt(n => n + 1)} className="underline text-primary">Try again</button>
          </p>
        ) : !total && !(query || role || location || types) ? (
          <p className="text-body-base text-text-secondary">No open roles yet. Check back later.</p>
        ) : total === 0 ? (
          <div className="bg-surface-card border border-border-default rounded-xl flex flex-col items-center justify-center py-20 gap-3">
            <span className="material-symbols-outlined text-[40px] text-border-strong">search_off</span>
            <p className="text-body-base text-text-secondary">No roles match your search.</p>
            <button onClick={resetFilters} className="text-body-sm text-primary hover:underline">Clear all filters</button>
          </div>
        ) : (
          <>
            {/* Table container */}
            <div className="bg-surface-card border border-border-default rounded-xl overflow-hidden">
              {/* Column headers */}
              <div className="hidden lg:grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_1fr_1fr_1.3fr] min-h-[36px] bg-surface-container-low border-b border-border-default px-6 gap-4 items-center">
                {['JOB TITLE & COMPANY', 'LOCATION', 'TYPE', 'SALARY', skills ? 'MATCH' : ''].map(h => (
                  <span key={h} className="font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.06em]">{h}</span>
                ))}
              </div>

              {/* Rows */}
              <div className="divide-y divide-border-default">
                {paginated.map(job => (
                  <JobCard key={job.id} job={job} compare={!!skills} matching={!currentMatches}
                    match={currentMatches?.scores?.get(job.id)} />
                ))}
              </div>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <nav aria-label="Job pages" className="flex items-center justify-center gap-3 text-body-sm text-text-secondary">
                <button disabled={page === 1} onClick={() => setPage(page - 1)}
                  className="p-2 rounded-lg hover:bg-surface-container-low disabled:opacity-50">Previous</button>
                <span aria-live="polite">Page {page} of {totalPages}</span>
                <button disabled={page === totalPages} onClick={() => setPage(page + 1)}
                  className="p-2 rounded-lg hover:bg-surface-container-low disabled:opacity-50">Next</button>
              </nav>
            )}
          </>
        )}
      </section>

      <Dialog.Root>
        <Dialog.Trigger className="lg:hidden fixed bottom-6 right-6 z-30 flex items-center gap-2 px-4 py-3 bg-text-primary text-surface-card rounded-full shadow-lg text-body-sm font-semibold">
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">tune</span>
          Filters
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
          <Dialog.Content aria-describedby={undefined}
            className="fixed inset-y-0 left-0 w-[280px] bg-surface-card z-50 px-5 py-5 overflow-y-auto shadow-xl">
            <Dialog.Title className="sr-only">Job filters</Dialog.Title>
            {filterControls}
            <Dialog.Close className="mt-6 w-full h-10 px-5 bg-primary-container text-white font-semibold text-[14px] rounded-lg hover:opacity-90">
              Show results
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
