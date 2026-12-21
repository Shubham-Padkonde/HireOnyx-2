import { useState, useEffect, useContext } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatDate, formatSalary, formatType } from '../lib/utils';
import JobTypeBadge from '../components/jobs/JobTypeBadge';
import ReportJob from '../components/jobs/ReportJob';
import ApplyModal from '../components/applications/ApplyModal';
import { MatchingContext } from '../components/ai/matchingContext';
import WhyMatched from '../components/ai/WhyMatched';
import toast from 'react-hot-toast';

function SectionCard({ title, children }) {
  return (
    <div className="bg-surface-card border border-border-default rounded-xl p-6">
      <h3 className="font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.08em] mb-4">{title}</h3>
      {children}
    </div>
  );
}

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
  const initial = job.company?.[0]?.toUpperCase() || '?';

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
      <div className="max-w-3xl mx-auto px-4 md:px-margin-page py-8 md:py-10 [overflow-wrap:anywhere]">
        {/* Breadcrumb */}
        <div className="flex items-center gap-2 mb-8 text-body-sm">
          <Link to="/jobs" className="text-text-secondary hover:text-primary transition-colors">Jobs</Link>
          <span className="material-symbols-outlined text-[14px] text-text-muted">chevron_right</span>
          <span className="text-text-primary font-medium truncate">{job.title}</span>
        </div>

        {/* Header */}
        <div className="flex items-start gap-4 mb-6">
          <div className="w-11 h-11 flex items-center justify-center font-bold text-lg rounded-xl bg-accent-light text-primary border border-border-default flex-shrink-0">
            {initial}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="text-body-sm text-text-secondary">{job.company}</span>
            </div>
            <h1 className="font-bold text-[28px] tracking-tight text-text-primary leading-tight">{job.title}</h1>
          </div>
        </div>

        {/* Meta row */}
        <div className="flex items-center gap-4 flex-wrap mb-8 text-body-sm text-text-secondary">
          <div className="flex items-center gap-1">
            <span className="material-symbols-outlined text-[14px]">location_on</span>
            {job.location}
          </div>
          <JobTypeBadge type={job.type} />
          {salary && (
            <div className="flex items-center gap-1 font-medium text-text-primary">
              <span className="material-symbols-outlined text-[14px]">payments</span>
              {salary}
            </div>
          )}
          <span className="text-text-muted">Posted {formatDate(job.created_at)}</span>
        </div>

        {(!profile || seeker) && (
          <div className="bg-surface-card border border-border-default rounded-xl p-4 md:p-5 mb-8 flex flex-col gap-4">
            {verifiedSeeker && skills && <WhyMatched skills={skills} jobId={job.id} />}
            {renderApplication()}
            <aside aria-label="Applicant safety" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-body-sm text-text-secondary">
              <p className="flex-1 min-w-[12rem]">
                Never pay for a job or share identity documents, bank details or login codes when applying.
              </p>
              {verifiedSeeker && <ReportJob job={job} />}
            </aside>
          </div>
        )}

        {/* Content sections */}
        <div className="space-y-4">
          <SectionCard title="About the role">
            <p className="text-body-base text-text-primary leading-relaxed whitespace-pre-wrap">{job.description}</p>
          </SectionCard>

          {job.requirements && (
            <SectionCard title="Requirements">
              <div className="text-body-base text-text-secondary leading-relaxed whitespace-pre-wrap">{job.requirements}</div>
            </SectionCard>
          )}

          {required.length > 0 && (
            <SectionCard title="Required Skills">
              <div className="flex flex-wrap gap-2">
                {required.map(skill => (
                  <span key={skill} className="px-3 py-1.5 bg-surface-container-low border border-border-default rounded-full font-mono text-[12px] text-text-primary">
                    {skill}
                  </span>
                ))}
              </div>
            </SectionCard>
          )}

          {/* Job Details grid */}
          <SectionCard title="Job Details">
            <div className="grid grid-cols-2 gap-4 sm:gap-6">
              {[
                { label: 'Type', value: formatType(job.type) },
                { label: 'Location', value: job.location },
                { label: 'Posted', value: formatDate(job.created_at) },
                ...(salary ? [{ label: 'Salary', value: salary }] : []),
              ].map(({ label, value }) => (
                <div key={label}>
                  <div className="font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.08em] mb-1">{label}</div>
                  <div className="text-body-base text-text-primary font-medium">{value}</div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      </div>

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
