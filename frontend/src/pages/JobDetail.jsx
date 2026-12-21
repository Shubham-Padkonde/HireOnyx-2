import { useState, useEffect, useContext } from 'react';
import { useParams, useLocation, Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatDate, formatSalary, formatType } from '../lib/utils';
import CompanyMark from '../components/jobs/CompanyMark';
import ReportJob from '../components/jobs/ReportJob';
import ApplyModal from '../components/applications/ApplyModal';
import { MatchingContext } from '../components/ai/matchingContext';
import WhyMatched from '../components/ai/WhyMatched';
import toast from 'react-hot-toast';

function SkeletonDetail() {
  return (
    <div className="max-w-3xl mx-auto px-4 md:px-margin-page py-10 animate-pulse">
      <div className="h-4 bg-surface-container-high rounded w-40 mb-8" />
      <div className="flex items-center gap-4 mb-6">
        <div className="w-11 h-11 rounded-lg bg-surface-container-high flex-shrink-0" />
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
  return <Listing key={id} id={id} />;
}

function Listing({ id }) {
  const { profile } = useAuth();
  const { state } = useLocation();
  const backSearch = typeof state?.results === 'string' && state.results.startsWith('?') ? state.results : '';
  const { skills } = useContext(MatchingContext);
  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [application, setApplication] = useState(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const seeker = profile?.role === 'seeker';
  const verifiedSeeker = seeker && profile.email_verified === true;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { job } = await api.jobs.getOne(id);
        if (cancelled) return;
        setJob(job);
        if (verifiedSeeker) {
          try {
            const { application } = await api.applications.check(id);
            if (!cancelled) setApplication(application);
          } catch {
            if (!cancelled) setCheckFailed(true);
          }
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'This role may have closed.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [id, verifiedSeeker]);

  if (loading) return <SkeletonDetail />;

  if (!job) return (
    <div className="max-w-3xl mx-auto px-4 md:px-margin-page py-20 text-center">
      <h2 className="font-bold text-[22px] text-text-primary mb-2">Job unavailable</h2>
      <p className="text-text-secondary mb-8" role="alert">{error}</p>
      <Link to="/jobs"
        className="inline-flex items-center gap-2 h-10 px-5 bg-primary-container text-white font-semibold text-[14px] rounded-lg hover:opacity-90 active:scale-[0.98] transition-all">
        Browse all roles
      </Link>
    </div>
  );

  const required = [...new Set((job.skills_required ?? []).filter(skill => typeof skill === 'string' && skill.trim()))];
  const salary = formatSalary(job.salary_min, job.salary_max);


  function renderApplication() {
    if (!profile) {
      return (
        <Link to="/login" state={{ from: `/jobs/${job.id}` }}
          className="block text-center h-10 px-5 border border-border-default rounded-lg text-[14px] font-semibold text-text-primary hover:bg-surface-container-low transition-colors leading-[40px]">
          Sign in to Apply
        </Link>
      );
    }
    if (!verifiedSeeker) {
      return (
        <Link to="/verify-email" state={{ from: `/jobs/${job.id}` }}
          className="block text-center min-h-11 py-3 px-5 bg-primary-container text-white font-semibold text-body-base rounded-lg hover:opacity-90">
          Verify email to apply or report this job
        </Link>
      );
    }
    if (checkFailed) {
      return (
        <p role="alert" className="text-body-sm text-error">
          Could not check your application. Reopen this role from the jobs page to try again.
        </p>
      );
    }
    if (application) {
      return (
        <div className="px-4 py-3 bg-score-high-bg border border-score-high-text/20 rounded-lg text-center">
          <div className="text-score-high-text font-semibold text-body-base mb-1">Application Submitted</div>
          <div className="text-text-secondary text-body-sm">{formatDate(application.applied_at)}</div>
        </div>
      );
    }
    return (
      <button onClick={() => setModalOpen(true)}
        className="w-full h-10 px-5 bg-primary-container text-white font-semibold text-[14px] rounded-lg hover:opacity-90 active:scale-[0.98] transition-all">
        Apply Now
      </button>
    );
  }

  return (
    <>
      <article className="hx-detail hx-wrap">
        <Link to={{pathname:'/jobs',search:backSearch}} className="hx-back"><span className="material-symbols-outlined" aria-hidden="true">arrow_back</span>All jobs</Link>
        <header>
          <div><CompanyMark name={job.company}/>{job.company}</div>
          <h1>{job.title}</h1>
          <p>{job.location} · {formatType(job.type)} · Posted {formatDate(job.created_at)}</p>
        </header>
        <div className="hx-description">
          <h2>About the role</h2>
          <p>{job.description}</p>
          {job.requirements && <><h2>Requirements</h2><p>{job.requirements}</p></>}
          {required.length > 0 && <>
            <h2>Required skills</h2>
            <ul>{required.map(skill => <li key={skill}>{skill}</li>)}</ul>
          </>}
        </div>
        <div className="hx-application">
          <div><h2>Monthly pay</h2><strong>{salary?.replace(' per month','') || 'Not listed'}</strong></div>
          {(!profile || seeker) && <>
            {verifiedSeeker && skills && <WhyMatched skills={skills} jobId={job.id} />}
            {renderApplication()}
            <aside aria-label="Applicant safety">
              <h3><span aria-hidden="true" className="material-symbols-outlined">shield</span>Apply safely</h3>
              <p>Never pay for a job or share identity documents, bank details or login codes when applying.</p>
              {verifiedSeeker && <ReportJob job={job} />}
            </aside>
          </>}
        </div>
      </article>

      {verifiedSeeker && modalOpen && (
        <ApplyModal
          job={job}
          onClose={() => setModalOpen(false)}
          onSuccess={(app) => {
            setApplication(app);
            setModalOpen(false);
            toast.success('Application submitted!');
          }}
        />
      )}
    </>
  );
}
