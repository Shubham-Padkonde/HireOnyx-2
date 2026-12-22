import { useState, useEffect, useContext, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { matchJobs } from '../lib/aiMatchingApi';
import { PAGE_SIZE } from '../lib/matching';
import { MatchingContext } from '../components/ai/matchingContext';
import JobFilters from '../components/jobs/JobFilters';
import JobCard from '../components/jobs/JobCard';
import ResumeUpload from '../components/ai/ResumeUpload';

import { knownPlace } from '../lib/places';
import CityPicture from '../components/jobs/CityPicture';

const allowedTypes = ['full-time', 'part-time', 'remote', 'contract', 'internship'];

function AppliedFilter({ label, group, onRemove }) {
  return (
    <button type="button" aria-label={`Remove ${group} filter: ${label}`} onClick={onRemove}>
      {label} <span className="material-symbols-outlined" aria-hidden="true">close</span>
    </button>
  );
}

function SkeletonJobRow() {
  return (
    <div className="flex items-center px-4 gap-3 min-h-[64px] py-3 border-b border-border-default last:border-0 animate-pulse lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_1fr_1fr_1.3fr] lg:px-6 lg:gap-4 lg:min-h-[64px]">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <div className="size-8 rounded-lg bg-surface-container-high flex-shrink-0" />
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
  const [params, setParams] = useSearchParams();
  const searchBox = useRef(null);
  const search = (params.get('q') || '').slice(0,160);
  const filters = {
    role: ['engineer','design','product','data'].includes(params.get('role')) ? params.get('role') : '',
    location: (params.get('location') || '').slice(0,100).trim(),
    types: allowedTypes.filter(type => params.getAll('type').includes(type)),
  };
  const page = /^[1-9]\d{0,6}$/.test(params.get('page')) ? Number(params.get('page')) : 1;
  const filterCount = filters.types.length + Number(!!filters.role) + Number(!!filters.location);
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
          if (page > last) {
            const next = new URLSearchParams(params);
            next.set('page', last);
            setParams(next, { replace: true });
          }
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
  }, [key, query, role, location, types, page, params, setParams]);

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

  function update(next, term = search, number = 1) {
    const queryParams = new URLSearchParams();
    if (term) queryParams.set('q', term);
    if (next.location) queryParams.set('location',next.location);
    if (next.role) queryParams.set('role',next.role);
    next.types.forEach(type => queryParams.append('type',type));
    if (number > 1) queryParams.set('page',number);
    setParams(queryParams,{replace:true});
  }
  function changeFilters(next) { update(next); }
  function setPage(number) {
    update(filters, search, number);
    document.documentElement.scrollTop = 0;
  }
  function resetFilters() { setParams({}, {replace:true}); }
  const place = knownPlace(location) || location;
  const hasCriteria = Boolean(filterCount || query);
  function refineSearch(next, term = search) {
    update(next, term);
    searchBox.current?.focus();
  }
  const filterControls = <JobFilters active={hasCriteria} filters={filters} onChange={changeFilters} reset={resetFilters} />;

  return (
    <div className="hx-jobs hx-wrap">
      <div className={'hx-resultHead' + (location ? ' has-photo' : '')}>
        <div>
          <h1>{!location ? 'Find jobs' : place === 'Remote' ? 'Remote jobs' : 'Jobs in ' + place}</h1>
          <div className="hx-searchLine">
            <div className="hx-jobSearch">
              <span className="material-symbols-outlined" aria-hidden="true">search</span>
              <input ref={searchBox} type="search" maxLength={160} value={search} onChange={event => update(filters, event.target.value)}
                aria-label="Search roles, skills, companies or locations" placeholder="Title, skill or company" />
              {search && <button type="button" aria-label="Clear search" onClick={() => refineSearch(filters, '')}>
                <span aria-hidden="true" className="material-symbols-outlined">close</span>
              </button>}
            </div>
            <Link to="/locations"><span className="material-symbols-outlined" aria-hidden="true">location_on</span> Locations</Link>
          </div>
        </div>
        {location && <div className="hx-resultPhoto"><CityPicture city={place} /></div>}
      </div>
      <aside className="hx-desktopFilters" aria-label="Job filters">{filterControls}</aside>
      <section className="hx-results">
        <div className="hx-resultsCount">
          <p role="status">{error ? 'Jobs unavailable' : loading ? 'Loading…' : `${total} role${total !== 1 ? 's' : ''} found`}</p>
          <Dialog.Root>
            <Dialog.Trigger className="hx-mobileFilter">
              <span className="material-symbols-outlined" aria-hidden="true">tune</span>
              Filters{filterCount ? ' (' + filterCount + ')' : ''}
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
              <Dialog.Content aria-describedby={undefined} className="hx-filtersDialog">
                <Dialog.Title className="sr-only">Job filters</Dialog.Title>
                <div className="hx-scrollFilters">{filterControls}</div>
                <Dialog.Close className="hx-action">Show results</Dialog.Close>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
        {filterCount > 0 && <div className="hx-applied">
          {location && <AppliedFilter label={place} group="location" onRemove={() => refineSearch({...filters,location:''})} />}
          {role && <AppliedFilter label={{engineer:'Engineering',design:'Design',product:'Product',data:'Data & ML'}[role]}
            group="role" onRemove={() => refineSearch({...filters,role:''})} />}
          {filters.types.map(type => (
            <AppliedFilter key={type} label={type} group="job type"
              onRemove={() => refineSearch({...filters,types:filters.types.filter(value => value !== type)})} />
          ))}
        </div>}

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
        ) : !total && !hasCriteria ? (
          <div className="hx-none hx-firstListing">
            <span className="material-symbols-outlined" aria-hidden="true">work_outline</span>
            <h2>No open roles yet</h2>
            <p>New listings appear here once we’ve reviewed the company and the job.</p>
            <div>
              {!userProfile && <Link className="hx-action" to={
                import.meta.env.VITE_STAGING_ACCESS === 'true' ? '/login' : '/signup'}
                state={{ from: '/post-job' }}>Post a job
                <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span>
              </Link>}
              <Link className="hx-how" to="/#how-it-works">How hiring works</Link>
            </div>
          </div>
        ) : total === 0 ? (
          <div className="hx-none">
            <h2>No roles match your search.</h2>
            <p>{location && !role && !query && !types ? 'There are no open listings here right now.' : 'Try a different keyword or remove a filter.'}</p>
            <div>
              <button className="hx-action" onClick={() => refineSearch({ role:'',location:'',types:[] }, '')}>Clear all filters</button>
              {place !== 'Remote' && <button onClick={() => refineSearch({role:'',location:'remote',types:[]},'')}>Browse remote jobs</button>}
              <Link to="/locations">Other locations</Link>
            </div>
          </div>
        ) : (
          <>
            <div>
              {paginated.map(job => (
                <JobCard key={job.id} job={job} compare={!!skills} matching={!currentMatches}
                  match={currentMatches?.scores?.get(job.id)} />
              ))}
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <nav aria-label="Job pages" className="flex items-center justify-center gap-3 text-body-sm text-text-secondary">
                <button disabled={page === 1} onClick={() => setPage(page - 1)}
                  className="px-4 py-2 rounded-lg hover:bg-surface-container-low disabled:opacity-50">Previous</button>
                <span aria-live="polite">Page {page} of {totalPages}</span>
                <button disabled={page === totalPages} onClick={() => setPage(page + 1)}
                  className="px-4 py-2 rounded-lg hover:bg-surface-container-low disabled:opacity-50">Next</button>
              </nav>
            )}
          </>
        )}
      </section>
    </div>
  );
}
