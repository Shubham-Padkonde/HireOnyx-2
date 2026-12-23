import { useState } from 'react';
import { ArrowUpRight, ChevronDown, CircleCheck, Clock, MapPin, PauseCircle, RotateCcw, Search } from 'lucide-react';
import '../../src/pages/recruiter/hiring-board.css';
import './SummitBoard.css';

// The review build borrows the real dashboard's styling. It never imports
// its API client, session, router or applicant records.
const stages = [
  ['Open', 'Open', CircleCheck, 'No open jobs.'],
  ['Pending', 'Awaiting review', Clock, 'Nothing awaiting review.'],
  ['Paused', 'Paused', PauseCircle, 'No paused jobs.'],
  ['Changes requested', 'Changes requested', RotateCcw, ''],
];

function Listing({ job, manage }) {
  const count = job.applicants;
  return (
    <article className="hr-board-card">
      <header>
        <span className="hx-mark">{job.logo}</span>
        <bdi>{job.company}</bdi>
        <time>{job.age === 'Now' ? 'Just submitted' : job.age + ' ago'}</time>
      </header>
      <h4><bdi>{job.title}</bdi></h4>
      <p className="hr-board-place">
        <MapPin size={14} aria-hidden="true" />
        <span><bdi>{job.city}</bdi> · {job.type}</span>
      </p>
      <footer>
        <span>{job.status === 'Pending' ? 'In review' : job.status === 'Changes requested' ? 'Not public' :
          count + (count === 1 ? ' applicant' : ' applicants')}</span>
        <button className="hr-btn" type="button" onClick={() => manage(job)}
          aria-label={'Manage ' + job.title + ' at ' + job.company}>
          Manage <ArrowUpRight size={16} aria-hidden="true" />
        </button>
      </footer>
    </article>
  );
}

function Lane({ stage, items, focused, manage }) {
  const [status, title, Icon, empty] = stage;
  const [showAll, setShowAll] = useState(false);
  const limit = focused ? 6 : 2;
  const visible = showAll ? items : items.slice(0, limit);
  return (
    <section className="hr-board-lane" data-stage={status === 'Changes requested' ? 'Rejected' : status} aria-label={title + ' listings'}>
      <h3><Icon size={18} aria-hidden="true" />{title}<span>{items.length}</span></h3>
      {items.length ? (
        <div className="hr-board-stack">
          {visible.map(job => <Listing key={job.id} job={job} manage={manage} />)}
        </div>
      ) : <p className="hr-board-empty">{empty}</p>}
      {items.length > limit && (
        <button className="hr-board-more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show fewer' : 'Show ' + (items.length - limit) + ' more'}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

export default function SummitBoard({ m }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const term = search.trim().toLowerCase();
  const visible = m.hiring.filter(job => (!filter || job.status === filter) &&
    [job.company, job.title, job.city].some(word => word.toLowerCase().includes(term)));
  return (
    <section className="sm-width sm-board hiring" aria-label="Job listings">
      <div className="sm-board-top">
        <h2>Job listings <span>{visible.length}</span></h2>
        <label>
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Search jobs" value={search}
            aria-label="Search by job title or company" onChange={e => setSearch(e.target.value)} />
        </label>
        <select aria-label="Filter job listings" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All statuses</option>
          {stages.map(([status, title]) => <option key={status} value={status}>{title}</option>)}
        </select>
      </div>
      {visible.length ? (
        <div className="hr-hiring-board" data-focused={!!filter}>
          {stages.map(stage => {
            const items = visible.filter(job => job.status === stage[0]);
            if (!items.length && (filter || !stage[3])) return null;
            return <Lane key={[stage[0], term, filter].join(':')} stage={stage} items={items}
              focused={!!filter} manage={m.manage} />;
          })}
        </div>
      ) : (
        <div className="sm-empty">
          No jobs match these filters.
          <button type="button" onClick={() => { setFilter(''); setSearch(''); }}>Clear filters</button>
        </div>
      )}
    </section>
  );
}
