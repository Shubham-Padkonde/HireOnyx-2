import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatSalary, formatType } from '../lib/utils';
import Footer from '../components/layout/Footer';

const exampleSkills = ['React', 'CSS'];

function MatchExample() {
  const [skills, setSkills] = useState(['React']);
  const percent = Math.round(100 * skills.length / exampleSkills.length);
  function toggle(name) {
    setSkills(selected => selected.includes(name) ? selected.filter(x => x !== name) : [...selected, name]);
  }
  return (
    <section className="rounded-2xl border border-border-default bg-surface-card shadow-sm p-6 md:p-7">
      <div className="flex items-center gap-2 mb-3 text-primary font-semibold text-xs uppercase tracking-widest">
        <span className="material-symbols-outlined" aria-hidden="true">science</span>
        Interactive example
      </div>
      <h2 className="text-xl font-bold tracking-tight">Frontend developer</h2>
      <p className="mt-2 text-body-sm text-text-secondary">This sample role requires React and CSS. Select the skills in a fictional résumé.</p>
      <div className="flex flex-wrap gap-2 mt-5">
        {exampleSkills.map(name => (
          <button type="button" key={name} aria-pressed={skills.includes(name)} onClick={() => toggle(name)}
            className="flex items-center gap-2 rounded-lg font-medium px-3 py-2 text-body-sm border border-border-default aria-pressed:bg-accent-light aria-pressed:text-primary aria-pressed:border-primary">
            <span aria-hidden="true" className="material-symbols-outlined text-[16px]">{skills.includes(name) ? 'check' : 'add'}</span>
            {name}
          </button>
        ))}
      </div>
      <div className="mt-6 pt-5 border-t border-border-default" aria-live="polite">
        <div className="flex justify-between items-center text-body-base font-semibold">
          Keyword match <span className="text-primary text-xl tabular-nums">{percent}%</span>
        </div>
        <div aria-hidden="true" className="mt-3 h-2 rounded-full overflow-hidden bg-surface-container-high">
          <div className="h-full bg-primary rounded-full motion-safe:transition-all" style={{ width: percent + '%' }} />
        </div>
        <p className="mt-3 text-body-sm text-text-secondary">{skills.length} of {exampleSkills.length} required skills. Only the applicant sees this comparison.</p>
      </div>
    </section>
  );
}

function JobRow({ job }) {
  const salary = formatSalary(job.salary_min, job.salary_max);
  return (
    <Link to={'/jobs/' + job.id} className="group flex gap-4 items-center p-5 hover:bg-surface-container-low">
      <span aria-hidden="true" className="w-10 h-10 rounded-xl bg-accent-light text-primary grid place-items-center font-bold shrink-0">
        {job.company[0]?.toUpperCase()}
      </span>
      <div className="flex-1 min-w-0 [overflow-wrap:anywhere]">
        <h3 className="text-[16px] font-semibold group-hover:text-primary">{job.title}</h3>
        <p className="text-body-sm text-text-secondary">{[job.company, job.location, formatType(job.type), salary].filter(Boolean).join(' · ')}</p>
      </div>
      <span aria-hidden="true" className="material-symbols-outlined text-text-secondary group-hover:text-primary">arrow_forward</span>
    </Link>
  );
}

export default function Home() {
  const { profile } = useAuth();
  const [jobs, setJobs] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    api.jobs.list({ limit: 5 })
      .then(({ jobs }) => { if (active) setJobs(jobs); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);
  return (
    <div className="text-text-primary">
      <div className="w-full max-w-6xl mx-auto px-5">
        <div className="grid md:grid-cols-[1.3fr_1fr] items-center gap-8 lg:gap-20 py-10 md:py-16">
          <section>
            <p className="font-mono text-xs font-semibold text-primary uppercase tracking-widest mb-5">Technical roles</p>
            <h1 className="font-bold text-4xl sm:text-5xl lg:text-6xl leading-tight tracking-tight">
              Find a role that fits your skills.
            </h1>
            <p className="text-text-secondary mt-5 mb-7 text-base leading-relaxed max-w-lg">
              Compare your skills with job requirements, review your application and track each response. Recruiters make the hiring decisions.
            </p>
            <div className="flex gap-3 flex-wrap text-body-base font-semibold">
              <Link to="/jobs" className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-primary-container text-white hover:opacity-90">
                Browse jobs <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span>
              </Link>
              {profile?.role === 'seeker' ? (
                <Link to="/dashboard" className="px-5 py-3 border border-border-strong rounded-lg">My applications</Link>
              ) : (
                <Link to={!profile ? '/signup' : profile.email_verified ? '/post-job' : '/recruiter/onboarding'} state={{ from: '/post-job' }}
                  className="px-5 py-3 border border-border-strong rounded-lg">{profile && !profile.email_verified ? 'Verify recruiter account' : 'Post a job'}</Link>
              )}
            </div>
          </section>
          <MatchExample />
        </div>
        <section className="pb-16">
          <div className="flex gap-4 items-center justify-between mb-4">
            <h2 className="font-bold text-2xl tracking-tight">Latest openings</h2>
            <Link to="/jobs" className="text-primary font-semibold hover:underline text-body-sm">View all jobs</Link>
          </div>
          <div className="bg-surface-card border border-border-default rounded-xl divide-y divide-border-default overflow-hidden">
            {failed ? (
              <div role="alert" className="p-6 text-body-base">
                Jobs could not be loaded.{' '}
                <button className="text-primary underline" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Try again</button>
              </div>
            ) : !jobs?.length ? (
              <p role="status" className="p-8 text-text-secondary text-body-base">
                {jobs ? 'No open listings yet. Each company and role needs approval before it appears here.' : 'Loading jobs…'}
              </p>
            ) : jobs.map(job => <JobRow key={job.id} job={job} />)}
          </div>
        </section>
      </div>
      <Footer />
    </div>
  );
}
