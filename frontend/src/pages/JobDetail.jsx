import { useState, useEffect, useContext } from 'react';
import { useParams, useLocation, Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatDate, formatSalary, formatType } from '../lib/utils';
import { jobsUrl, knownPlace } from '../lib/places';
import CityPicture from '../components/jobs/CityPicture';
import SaveJob from '../components/jobs/SaveJob';
import CompanyMark from '../components/jobs/CompanyMark';
import ReportJob from '../components/jobs/ReportJob';
import ApplyModal from '../components/applications/ApplyModal';
import { MatchingContext } from '../components/ai/matchingContext';
import WhyMatched from '../components/ai/WhyMatched';
import toast from 'react-hot-toast';
import '../styles/job-detail.css';

function Icon({ name }) {
  return <span className="material-symbols-outlined" aria-hidden="true">{name}</span>;
}

async function copyJobLink(id) {
  try {
    const url = new URL('/jobs/' + encodeURIComponent(id), window.location.origin);
    await navigator.clipboard.writeText(url.href);
    toast.success('Job link copied');
  } catch {
    toast.error('Copy the link from your address bar instead.');
  }
}

function MoreOpenings({ currentId, backSearch }) {
  const [openings, setOpenings] = useState([]);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const { jobs } = await api.jobs.list({ limit: 4 }, controller.signal);
        if (!controller.signal.aborted) {
          setOpenings(jobs.filter(item => item.id !== currentId).slice(0, 3));
        }
      } catch {
        // Additional listings are optional. Keep the current application available.
      }
    }
    load();
    return () => controller.abort();
  }, [currentId]);

  if (!openings.length) return null;
  return (
    <section className="hx-more" aria-labelledby="other-openings">
      <h2 id="other-openings">More open roles</h2>
      <ul>
        {openings.map(item => (
          <li key={item.id}>
            <Link to={'/jobs/' + item.id} state={{ results: backSearch }}>
              <CompanyMark name={item.company} />
              <span>
                <strong>{item.title}</strong>
                <span>{[item.company, item.location, formatType(item.type, item.location)].filter(Boolean).join(' · ')}</span>
              </span>
              <Icon name="north_east" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SkeletonDetail() {
  return (
    <div className="hx-wrap py-6 animate-pulse">
      <div className="h-4 bg-surface-container-high rounded w-40 mb-8" />
      <div className="flex items-center gap-4 mb-6">
        <div className="size-11 rounded-lg bg-surface-container-high flex-shrink-0" />
        <div className="space-y-2 flex-1">
          <div className="h-3 bg-surface-container-high rounded w-28" />
          <div className="h-7 bg-surface-container-high rounded max-w-72" />
        </div>
      </div>
      <div className="flex gap-3 mb-8">
        {[80, 60, 50].map((w, i) => (
          <div key={i} className="h-6 bg-surface-container-high rounded-full" style={{ width: `${w}px` }} />
        ))}
      </div>
      <div className="h-28 bg-surface-container-high rounded-xl mb-4" />
      {[100, 85, 90, 70].map((w, i) => (
        <div key={i} className="h-4 bg-surface-container-high rounded mb-3" style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}

export default function JobDetail() {
  const { id } = useParams();
  const [refresh, setRefresh] = useState(0);
  // Re-read the public listing and application status without retaining a draft.
  return <Listing key={id + ':' + refresh} id={id} reload={() => setRefresh(n => n + 1)} />;
}

function Listing({ id, reload }) {
  const { profile } = useAuth();
  const { state } = useLocation();
  const backSearch = typeof state?.results === 'string' && state.results.startsWith('?') ? state.results : '';
  const { skills } = useContext(MatchingContext);
  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [application, setApplication] = useState(null);
  const [checkState, setCheckState] = useState('checking');
  const [modalOpen, setModalOpen] = useState(false);
  const [staleAction, setStaleAction] = useState('');
  const seeker = profile?.role === 'seeker';
  const verifiedSeeker = seeker && profile.email_verified === true;
  const hasRevision = Number.isSafeInteger(job?.revision) && job.revision > 0;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { job } = await api.jobs.getOne(id);
        if (cancelled) return;
        setJob(job);
      } catch (err) {
        if (!cancelled) setError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [id]);

  useEffect(() => {
    if (!hasRevision || staleAction || !verifiedSeeker || checkState !== 'checking') return;
    let cancelled = false;
    api.applications.check(job.id)
      .then(({ application }) => {
        if (cancelled) return;
        setApplication(application);
        setCheckState('ready');
      })
      .catch(() => { if (!cancelled) setCheckState('failed'); });
    return () => { cancelled = true; };
  }, [job, hasRevision, staleAction, verifiedSeeker, checkState]);

  if (loading) return <SkeletonDetail />;

  if (!job) return (
    <div className="hx-wrap py-8">
      <h1 className="font-bold text-[1.375rem] text-text-primary mb-2">
        {error?.status === 404 ? 'Job unavailable' : 'We couldn’t load this job'}
      </h1>
      <p className="text-text-secondary mb-8" role="alert">{error?.message || 'Please try again.'}</p>
      {error?.status !== 404 && <button type="button" className="hx-action mb-4" onClick={reload}>Try again</button>}
      <Link to="/jobs"
        className="inline-flex items-center gap-2 h-10 px-5 bg-primary-container text-white font-semibold text-[.875rem] rounded-lg hover:opacity-90 active:scale-[0.98] transition-colors">
        Browse all roles
      </Link>
    </div>
  );

  if (staleAction || (verifiedSeeker && !hasRevision)) return (
    <section className="hx-wrap py-8">
      <h1 className="font-bold text-[1.375rem] text-text-primary mb-2">
        {staleAction ? 'This listing has changed' : 'We couldn’t confirm this listing'}
      </h1>
      <p role="alert" className="text-text-secondary mb-4">
        {staleAction && `Your ${staleAction} was not sent. We cleared the draft. `}
        Review the updated job before starting again.
      </p>
      <button type="button" className="hx-action" onClick={reload}>Review updated job</button>
    </section>
  );

  const required = [...new Set((job.skills_required ?? []).filter(skill => typeof skill === 'string' && skill.trim()))];
  const salary = formatSalary(job.salary_min, job.salary_max);
  const location = job.location?.trim();
  const typeLabel = formatType(job.type, location);
  const remote = knownPlace(location) === 'Remote';

  function renderApplication() {
    if (!profile) {
      return (
        <Link to="/login" state={{ from: `/jobs/${job.id}` }} className="hx-action">
          Sign in to Apply <Icon name="arrow_forward" />
        </Link>
      );
    }
    if (!verifiedSeeker) {
      return (
        <Link to="/verify-email" state={{ from: `/jobs/${job.id}` }} className="hx-action">
          Verify email to apply or report this job <Icon name="arrow_forward" />
        </Link>
      );
    }
    if (checkState === 'checking') {
      return <p role="status" className="hx-checking">Checking your application…</p>;
    }
    if (checkState === 'failed') {
      return (
        <>
          <p role="alert" className="text-body-sm text-error">Could not check your application.</p>
          <button type="button" className="hx-action" onClick={() => setCheckState('checking')}>
            Check again
          </button>
        </>
      );
    }
    if (application) {
      return (
        <div className="px-4 py-3 bg-score-high-bg border border-score-high-text/20 rounded-lg">
          <div className="text-score-high-text font-semibold text-body-base mb-1">Application Submitted</div>
          <div className="text-text-secondary text-body-sm">{formatDate(application.applied_at)}</div>
        </div>
      );
    }
    return (
      <button type="button" onClick={() => setModalOpen(true)} className="hx-action">
        Apply Now <Icon name="arrow_forward" />
      </button>
    );
  }

  return (
    <div className="hx-wrap hx-jobPage">
      <article className="hx-detail">
        <div className="hx-detailTools">
          <Link to={{ pathname: '/jobs', search: backSearch }}><Icon name="arrow_back" />All jobs</Link>
          <button type="button" onClick={() => copyJobLink(job.id)}><Icon name="link" />Copy link</button>
        </div>
        <header className="hx-detailHead">
          <div><CompanyMark name={job.company} />{job.company}</div>
          <h1>{job.title}</h1>
          <ul>
            {location && <li><Icon name="location_on" />{location}</li>}
            {typeLabel && <li><Icon name="work_outline" />{typeLabel}</li>}
            {job.created_at && <li><Icon name="calendar_today" />Posted {formatDate(job.created_at)}</li>}
          </ul>
        </header>
        <div className="hx-application">
          <div className="hx-offer">
            <div>
              <h2>Monthly pay</h2>
              <strong>{salary?.replace(' per month', '') || 'Not listed'}</strong>
            </div>
            {(!profile || seeker) && renderApplication()}
            {seeker && profile.id && <SaveJob key={profile.id + job.id} job={job} />}
            {verifiedSeeker && skills && <WhyMatched skills={skills} jobId={job.id} />}
          </div>
          {(!profile || seeker) && (
            <aside aria-label="Applicant safety">
              <h3><Icon name="shield" />Apply safely</h3>
              <p>Never pay for a job or share identity documents, bank details or login codes when applying.</p>
              {verifiedSeeker && <ReportJob job={job} onListingChanged={() => setStaleAction('report')} />}
            </aside>
          )}
          {location && (
            <Link className="hx-locationCover" to={jobsUrl('', location)}>
              <CityPicture city={location} />
              <span>{remote ? 'Remote jobs' : 'Jobs in ' + location}<Icon name="north_east" /></span>
            </Link>
          )}
        </div>
        <div className="hx-description">
          <section>
            <h2>About the role</h2>
            <p>{job.description}</p>
          </section>
          {job.requirements && (
            <section>
              <h2>Requirements</h2>
              <p>{job.requirements}</p>
            </section>
          )}
          {required.length > 0 && (
            <section>
              <h2>Required skills</h2>
              <ul>{required.map(skill => (
                <li key={skill}><Link to={jobsUrl(skill, '')}>{skill}</Link></li>
              ))}</ul>
            </section>
          )}
        </div>
      </article>
      <MoreOpenings currentId={job.id} backSearch={backSearch} />

      {verifiedSeeker && modalOpen && (
        <ApplyModal
          key={profile.id}
          applicant={profile}
          job={job}
          onListingChanged={() => setStaleAction('application')}
          onClose={() => setModalOpen(false)}
          onSuccess={(app, alreadyOnFile) => {
            setApplication(app);
            setModalOpen(false);
            if (alreadyOnFile) toast('An application is on file. Check My Applications to see what was received.');
            else toast.success('Application submitted!');
          }}
        />
      )}
    </div>
  );
}
