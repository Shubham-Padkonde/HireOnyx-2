import { useState, useEffect, useContext, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { matchJobs } from '../lib/aiMatchingApi';
import { PAGE_SIZE } from '../lib/matching';
import { MatchingContext } from '../components/ai/matchingContext';
import JobFilters from '../components/jobs/JobFilters';
import LoadingCards from '../components/jobs/LoadingCards';
import JobCard from '../components/jobs/JobCard';
import EmployerJobs from '../components/jobs/EmployerJobs';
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

export default function Jobs() {
  const { profile: userProfile, savedWrites } = useAuth();
  const { skills: detectedSkills } = useContext(MatchingContext);
  const seeker = userProfile?.role === 'seeker';
  const candidate = seeker ? userProfile.id : null;
  const verified = seeker && userProfile.email_verified === true;
  const skills = verified ? detectedSkills : null;
  const [response, setResponse] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [params, setParams] = useSearchParams();
  const savedOnly = !!candidate && params.get('view') === 'saved';
  const searchBox = useRef(null);
  const search = (params.get('q') || '').slice(0,160);
  const salary = params.get('minSalary');
  const filters = {
    minSalary: /^[1-9]\d{0,9}$/.test(salary) && Number(salary) <= 2147483647 ? Number(salary) : 0,
    sort: params.get('sort') === 'salary' ? 'salary' : 'newest',
    role: ['engineer','design','product','data'].includes(params.get('role')) ? params.get('role') : '',
    location: (params.get('location') || '').slice(0,100).trim(),
    types: allowedTypes.filter(type => params.getAll('type').includes(type)),
  };
  const page = /^[1-9]\d{0,6}$/.test(params.get('page')) ? Number(params.get('page')) : 1;
  const filterCount = filters.types.length + Number(!!filters.role) + Number(!!filters.location) + Number(!!filters.minSalary);
  const [matches, setMatches] = useState(null);

  const query = search.trim();
  const types = filters.types.join(',');
  const { role, location, minSalary, sort } = filters;
  const key = JSON.stringify([candidate, savedOnly, query, role, location, types, minSalary, sort, page, attempt]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      const options = { search: query, role, location, types, page, limit: PAGE_SIZE };
      if (!savedOnly && page > 1) options.directory = 'pages';
      if (candidate) options.view = savedOnly ? 'saved' : 'all';
      if (minSalary) options.minSalary = minSalary;
      if (sort === 'salary') options.sort = sort;
      try {
        if (candidate && savedWrites) await savedWrites.beforeRead(signal);
        signal.throwIfAborted();
        const result = await api.jobs.list(options, signal);
        if (signal.aborted) return;
        // The last item on this page may have closed since the previous request.
        const last = Math.max(1, Math.ceil(Math.max(result.total, savedOnly ? 0 : result.employer_total || 0) / PAGE_SIZE));
        if (page > last) {
          const correctedPage = new URLSearchParams(params);
          correctedPage.set('page', last);
          setParams(correctedPage, { replace: true });
        } else {
          setResponse({ ...result, key });
        }
      } catch (err) {
        if (!signal.aborted) setResponse({ key, error: err.message || 'Jobs unavailable.' });
      }
    }, query ? 180 : 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, candidate, savedWrites, savedOnly, query, role, location, types, minSalary, sort, page, params, setParams]);

  const loading = response?.key !== key;
  const { jobs: paginated = [], total = 0, error } = loading ? {} : response;
  const employerJobs = !loading && !savedOnly ? response.employer_jobs : null;
  const employerOnly = !paginated.length && Boolean(employerJobs?.length);
  const combined = total + (savedOnly || loading ? 0 : response.employer_total || 0);
  const totalPages = Math.ceil(Math.max(total, savedOnly || loading ? 0 : response.employer_total || 0) / PAGE_SIZE);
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

  function savedChanged(id, enabled, phase) {
    // Keep a pending removal visible (and focused) until the server confirms it.
    if (savedOnly && phase === 'confirmed' && !enabled) {
      setAttempt(n => n + 1);
      return;
    }
    setResponse(previous => {
      if (previous?.key !== key) return previous;
      const before = previous.jobs.find(job => job.id === id);
      if (!before || before.saved === enabled) return previous;
      return {
        ...previous,
        saved_total: Math.max(0, previous.saved_total + (enabled ? 1 : -1)),
        jobs: previous.jobs.map(job => job.id === id ? { ...job, saved: enabled } : job),
      };
    });
  }
  function update(next, term = search, number = 1, onlySaved = savedOnly) {
    const queryParams = new URLSearchParams();
    if (onlySaved) queryParams.set('view', 'saved');
    if (term) queryParams.set('q', term);
    if (next.location) queryParams.set('location',next.location);
    if (next.role) queryParams.set('role',next.role);
    if (next.minSalary) queryParams.set('minSalary',next.minSalary);
    if (next.sort === 'salary') queryParams.set('sort','salary');
    next.types.forEach(type => queryParams.append('type',type));
    if (number > 1) queryParams.set('page',number);
    setParams(queryParams,{replace:true});
  }
  function changeFilters(next) { update(next); }
  function setPage(number) {
    update(filters, search, number);
    document.documentElement.scrollTop = 0;
  }
  function resetFilters() { setParams(savedOnly ? {view:'saved'} : {}, {replace:true}); }
  const place = knownPlace(location) || location;
  const hasCriteria = Boolean(filterCount || query);
  function refineSearch(next, term = search) {
    update(next, term);
    searchBox.current?.focus();
  }
  const filterControls = <JobFilters active={hasCriteria || sort === 'salary'} filters={filters} onChange={changeFilters} reset={resetFilters} />;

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
        {candidate && <div className="summit-tabs" role="group" aria-label="Job list">
          <button type="button" aria-pressed={!savedOnly} onClick={() => update(filters, search, 1, false)}>
            Open roles <span>{!loading && !error && (response.open_total ?? total) + (response.employer_total || 0)}</span>
          </button>
          <button type="button" aria-pressed={savedOnly} onClick={() => update(filters, search, 1, true)}>
            Saved <span>{!loading && response.saved_total}</span>
          </button>
        </div>}
        <div className="hx-resultsCount">
          <p role="status">{error ? 'Jobs unavailable' : loading ? 'Loading…' : `${combined} role${combined !== 1 ? 's' : ''} found`}</p>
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
          {!!minSalary && <AppliedFilter label={'₹' + minSalary.toLocaleString('en-IN') + '/mo'} group="pay" onRemove={() => refineSearch({...filters,minSalary:0})} />}
          {location && <AppliedFilter label={place} group="location" onRemove={() => refineSearch({...filters,location:''})} />}
          {role && <AppliedFilter label={{engineer:'Engineering',design:'Design',product:'Product',data:'Data & ML'}[role]}
            group="role" onRemove={() => refineSearch({...filters,role:''})} />}
          {filters.types.map(type => (
            <AppliedFilter key={type} label={type} group="job type"
              onRemove={() => refineSearch({...filters,types:filters.types.filter(value => value !== type)})} />
          ))}
        </div>}

        {seeker && !verified && !employerOnly && (
          <p className="text-body-base text-text-secondary bg-accent-light p-4 rounded-xl">
            <Link to="/verify-email" state={{ from: '/jobs' }} className="text-primary font-semibold underline">Verify your email</Link>
            {' '}to compare your skills, apply or report a job. You can still browse all open roles.
          </p>
        )}
        {verified && !employerOnly && (
          <>
            <ResumeUpload compact onClear={() => setMatches(null)} />
            {currentMatches && !currentMatches.scores && (
              <p role="alert" className="text-body-sm text-error">Match unavailable. You can still browse and apply.</p>
            )}
          </>
        )}

        {loading ? (
          <LoadingCards />
        ) : error ? (
          <p role="alert" className="text-body-base text-error">{error}{' '}
            <button onClick={() => setAttempt(n => n + 1)} className="underline text-primary">Try again</button>
          </p>
        ) : !total && savedOnly ? (
          <div className="hx-none"><h2>{hasCriteria ? 'No saved jobs match these filters.' : 'No saved jobs are open right now.'}</h2>
            <p>{hasCriteria ? 'Remove a filter or try another keyword.' : response.employer_total ? 'Only jobs that accept applications on HireOnyx can be saved.' : 'Save open roles with the bookmark button to find them here.'}</p>
            <div>
              {hasCriteria && <button className="hx-action" onClick={resetFilters}>Clear filters</button>}
              <button className={hasCriteria ? 'hx-how' : 'hx-action'} onClick={() => setParams({}, {replace:true})}>Browse all jobs</button>
            </div>
          </div>
        ) : employerOnly ? null : !total && !hasCriteria ? (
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
            <p>{location && !role && !query && !types && !minSalary ? 'There are no open listings here right now.' : 'Try a different keyword or remove a filter.'}</p>
            <div>
              <button className="hx-action" onClick={() => refineSearch({ role:'',location:'',types:[] }, '')}>Clear all filters</button>
              {place !== 'Remote' && <button onClick={() => refineSearch({role:'',location:'remote',types:[]},'')}>Browse remote jobs</button>}
              <Link to="/locations">Other locations</Link>
            </div>
          </div>
        ) : (
          <div className="summit-grid">
            {paginated.map(job => (
              <JobCard key={job.id} job={job} onSave={candidate ? savedChanged : null} compare={!!skills} matching={!currentMatches}
                match={currentMatches?.scores?.get(job.id)} />
            ))}
          </div>
        )}
        <EmployerJobs jobs={employerJobs} />
        {totalPages > 1 && (
          <nav aria-label="Job pages" className="flex items-center justify-center gap-3 text-body-sm text-text-secondary">
            <button disabled={page === 1} onClick={() => setPage(page - 1)}
              className="px-4 py-2 rounded-lg hover:bg-surface-container-low disabled:opacity-50">Previous</button>
            <span aria-live="polite">Page {page} of {totalPages}</span>
            <button disabled={page === totalPages} onClick={() => setPage(page + 1)}
              className="px-4 py-2 rounded-lg hover:bg-surface-container-low disabled:opacity-50">Next</button>
          </nav>
        )}
      </section>
    </div>
  );
}
