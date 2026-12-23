import { ArrowUpRight, MapPin } from 'lucide-react';
import CompanyMark from './CompanyMark';

const date = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function EmployerCard({ job }) {
  const { board, posting, title, company, detail, location, summary } = job;
  // A role is an outbound link only. No API credentials, candidate data,
  // click tracking, remote logos, or user-controlled destination hosts.
  if (!/^[a-z0-9-]{1,60}$/.test(board) || !/^[0-9]{1,14}$/.test(posting)) return null;
  return (
    <article className="summit-card employer-card">
      <div className="summit-employer">
        <CompanyMark name={company} />
        <div><strong>{company}</strong><span>{detail}</span></div>
      </div>
      <div>
        <h3>
          <a className="hx-listing" href={'https://job-boards.greenhouse.io/' + board + '/jobs/' + posting}
            target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
            aria-label={title + ' at ' + company + ' · Apply on employer site (opens in a new tab)'}>
            {title}
          </a>
        </h3>
        <div className="summit-place"><MapPin aria-hidden="true" size={15} />{location}</div>
        <p>{summary}</p>
      </div>
      <footer aria-hidden="true"><span>Apply on employer site</span><ArrowUpRight size={18} /></footer>
    </article>
  );
}

export default function EmployerJobs({ jobs }) {
  if (!jobs?.length) return null;
  return (
    <section aria-labelledby="employer-title" className="employer-jobs">
      <header>
        <h2 id="employer-title">From employer career pages</h2>
        <span>Checked <time dateTime={jobs[0].reviewed}>{date.format(new Date(jobs[0].reviewed))}</time></span>
      </header>
      <p>Apply directly with the employer. These applications won’t appear in My Applications.</p>
      <div className="summit-grid">
        {jobs.map(job => <EmployerCard job={job} key={job.board + '/' + job.posting} />)}
      </div>
    </section>
  );
}
