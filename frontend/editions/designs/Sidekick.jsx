import {
  ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, Check, ChevronDown, CirclePlus, Clock3,
  History, MapPin, Menu, Moon, Search, SlidersHorizontal, Sun, X,
} from 'lucide-react';
import 'daisyui/components/button.css';
import kite from '../media/kite.webp';
import './Sidekick.css';

function Face() {
  return <svg className="sk-face" viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <path d="M22 3Q24-1 26 3L32 15 45 17Q49 18 46 21L36 31 38 44Q38 47 34 45L24 39 12 45Q8 46 9 42L11 30 2 21Q-1 17 4 17L16 15Z" fill="var(--sk-butter)" stroke="#161512" strokeWidth="2.7"/>
    <path d="M20 18v5m8-5v5" stroke="#161512" strokeWidth="3.6" strokeLinecap="round"/>
    <path d="M17 26q6 11 14 0" stroke="#161512" strokeWidth="2.5" strokeLinecap="round"/>
  </svg>;
}

function Bubble({ children, onClick, ...props }) {
  return <button type="button" className="btn sk-dot" onClick={onClick} {...props}>{children}</button>;
}

function BookmarkButton({ job, m }) {
  const saved = m.saved.includes(job.id);
  return <Bubble aria-label={'Save ' + job.title} aria-pressed={saved} onClick={() => m.save(job)}>
    <Bookmark size={19} fill={saved ? 'currentColor' : 'none'} />
  </Bubble>;
}

function Masthead({ m }) {
  const browse = () => { m.setOnlySaved(false); m.go('jobs'); };
  const board = ['jobs', 'detail'].includes(m.page);
  const navItem = (page, label) => <button onClick={() => m.go(page)}
    aria-current={page === m.page ? 'page' : undefined}>{label}</button>;
  return <header className="sk-top">
    <div className="sk-wrap">
      <button className="sk-logo" onClick={browse}><Face />HireOnyx</button>
      <nav aria-label="Main">
        <button onClick={browse} aria-current={board && !m.onlySaved ? 'page' : undefined}>Find jobs</button>
        {navItem('applications', 'Applications')}
        {navItem('recruiter', 'Recruiter')}
        {navItem('admin', 'Admin')}
      </nav>
      <div className="sk-tools">
        <button className="btn sk-kept" aria-label="Saved jobs" aria-pressed={board && m.onlySaved}
          onClick={() => { m.setOnlySaved(!(board && m.onlySaved)); m.go('jobs'); }}>
          <Bookmark size={17} fill={board && m.onlySaved ? 'currentColor' : 'none'} />
          <span>Saved</span> {m.saved.length}
        </button>
        <Bubble role="switch" aria-label="Dark mode" aria-checked={m.dark} onClick={m.toggle}>
          {m.dark ? <Sun size={20} /> : <Moon size={19} />}
        </Bubble>
        <button className="btn sk-dot sk-mobile" onClick={m.menu} aria-label="Open navigation"><Menu size={20} /></button>
      </div>
    </div>
  </header>;
}

function SearchBanner({ m }) {
  return <section className="sk-hero">
    <div className="sk-wrap">
      <h1>Make your<br />next <span>move.<svg viewBox="0 0 220 22" fill="none" aria-hidden="true">
        <path d="M4 16Q96-3 216 8M41 20Q105 8 188 15" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      </svg></span></h1>
      <img className="sk-art" alt="" src={kite} />
      <div className="sk-search" role="search">
        <label><Search size={22} />
          <input type="search" placeholder="Job title, skill or company" aria-label="Search jobs" maxLength={160}
            value={m.query} onChange={e => m.setQuery(e.target.value)} />
        </label>
        <label className="sk-city"><MapPin size={18} />
          <select aria-label="Location" value={m.city} onChange={e => m.setCity(e.target.value)}>
            <option value="">Anywhere</option>
            {m.cities.map(city => <option key={city}>{city}</option>)}
          </select><ChevronDown size={16} /></label>
        <button className="btn sk-filters" onClick={m.filter} aria-label="Filters">
          <SlidersHorizontal size={17} /><span>Filters</span>{!!(m.city || m.minSalary) && <b />}
        </button>
      </div>
    </div>
  </section>;
}

function Identity({ job }) {
  return <div className="sk-by">
    <span className="sk-company" aria-hidden="true">{job.logo}</span>
    <b>{job.company}</b>
    <span>{job.age === 'Now' ? 'Just posted' : job.age + ' ago'}</span>
  </div>;
}

function Attributes({ job }) {
  return <p className="sk-attrs">
    <span><MapPin size={15} />{job.city}</span>
    {job.city !== job.mode && <span>{job.mode}</span>}
    <span>{job.type}</span>
  </p>;
}

function Money({ job }) {
  return <p className="sk-pay">{job.salary}<small> / mo</small></p>;
}

function Ticket({ m, job, index }) {
  return <article className="sk-card" data-ink={index % 6}>
    <div className="sk-head"><Identity job={job} /><BookmarkButton m={m} job={job} /></div>
    <h3><button onClick={() => m.open(job)}>{job.title}</button></h3>
    <Attributes job={job} />
    <div className="sk-stub">
      <Money job={job} />
      <button className="btn" onClick={() => m.open(job)} aria-label={'View job at ' + job.company}>
        View job <ArrowUpRight size={18} />
      </button>
    </div>
  </article>;
}

function JobBoard({ m }) {
  const filtered = !!(m.query || m.city || m.minSalary || m.onlySaved);
  return <>
    <SearchBanner m={m} />
    <div className="sk-wrap sk-page">
      <div className="sk-line">
        <h2>{m.onlySaved ? 'Saved jobs' : 'Open jobs'} <span className="sk-count" aria-live="polite">{m.results.length}</span></h2>
        <label className="sk-sort">
          <select aria-label="Sort jobs" value={m.sort} onChange={e => m.setSort(e.target.value)}>
            <option value="newest">Latest first</option><option value="salary">Highest pay</option>
          </select>
          <ChevronDown size={17} />
        </label>
      </div>
      {filtered && <div className="sk-reset">
        {m.city && <span>{m.city}</span>}{!!m.minSalary && <span>Target ₹{m.minSalary.toLocaleString('en-IN')} / mo</span>}
        <button onClick={m.clear}><X size={16} /> Clear filters</button>
      </div>}
      {m.results.length ? <div className="sk-grid">
        {m.results.map((job, index) => <Ticket job={job} key={job.id} m={m} index={index} />)}
      </div> : <div className="sk-nothing">
        <h3>{m.onlySaved && !m.saved.length ? 'No saved jobs yet' : 'No matches this time'}</h3>
        <p>{m.onlySaved && !m.saved.length ? 'Bookmark any job to add it here.' : 'Try a different search or change your filters.'}</p>
        <button className="btn" onClick={m.clear}>See all jobs <ArrowRight size={18} /></button>
      </div>}
    </div>
  </>;
}

function Inside({ m }) {
  const job = m.selected;
  const applied = m.applied(job);
  return <div className="sk-wrap sk-page">
    <button className="sk-back" onClick={m.back}><ArrowLeft size={19} />Back</button>
    <article className="sk-details">
      <header>
        <Identity job={job} />
        <h1>{job.title}</h1>
        <Attributes job={job} />
      </header>
      <aside className="sk-card" data-ink="0">
        <div className="sk-head"><strong>Monthly pay</strong><BookmarkButton m={m} job={job} /></div>
        <Money job={job} />
        <div className="sk-stub">
          <button className="btn sk-main" onClick={() => m.apply(job)}>
            {applied ? <>View application <Check size={20} /></> : <>Apply now <ArrowUpRight size={20} /></>}
          </button>
        </div>
      </aside>
      <section className="sk-copy">
        <h2>About the job</h2><p>{job.description}</p>
        <h2>What you’ll need</h2><p>{job.requirements}</p>
        <h2>Skills</h2><ul>{job.skills.map(skill => <li key={skill}>{skill}</li>)}</ul>
      </section>
    </article>
  </div>;
}

function BoardCard({ m, item }) {
  const admin = m.page === 'admin';
  const candidate = m.page === 'applications';
  const job = item.job || item;
  const label = admin ? 'Review' : candidate ? 'View job' : 'Manage';
  const act = () => admin ? m.review(item) : candidate ? m.open(job) : m.manage(item);
  return <article className="sk-file">
    {admin ? <b>{item.company}</b> : <Identity job={job} />}
    <h3>{job.title}</h3>
    {admin ? <p>{item.detail}</p> : <Attributes job={job} />}
    <footer>
      <span>{item.date ? <><Clock3 size={16} /> {item.date}</> : item.applicants + (item.applicants !== 1 ? ' applicants' : ' applicant')}</span>
      <button className="btn" onClick={act} aria-label={label + ' ' + job.title + ' at ' + job.company}>
        {label} <ArrowUpRight size={17} />
      </button>
    </footer>
  </article>;
}

function WorkBoard({ m }) {
  const admin = m.page === 'admin';
  const recruiter = m.page === 'recruiter';
  const data = admin ? m.queue : recruiter ? m.hiring : m.applications;
  const stages = admin ? ['Company', 'Job', 'Report'] : recruiter ? ['Open', 'Pending', 'Paused'] : ['Applied', 'In review', 'Interview', 'Offer'];
  for (const item of data) if (!stages.includes(item.kind || item.status)) stages.push(item.kind || item.status);
  const names = { Job: 'Jobs', Company: 'Companies', Report: 'Reports', Pending: 'Awaiting review', 'Changes requested': 'Needs changes' };
  const title = admin ? 'Review board' : recruiter ? 'Hiring board' : 'My applications';
  const act = admin ? m.activity : recruiter ? m.post : () => { m.clear(); m.go('jobs'); };
  return <div className="sk-wrap sk-page">
    <div className="sk-line sk-board-title">
      <h1>{title} <span className="sk-count">{data.length}</span></h1>
      <button className="btn sk-main" onClick={act}>
        {admin ? <>Decision history <History size={18} /></> : recruiter ?
          <>Post a job <CirclePlus size={19} /></> : <>Find jobs <ArrowRight size={19} /></>}
      </button>
    </div>
    <div className="sk-board" style={{ '--columns': stages.length }}>
      {stages.map((stage, i) => {
        const entries = data.filter(row => (row.kind || row.status) === stage);
        return <section key={stage} className="sk-stack" data-ink={[1, 2, 0, 3][i]}>
          <h2>{names[stage] || stage}<span>{entries.length}</span></h2>
          {entries.map(item => <BoardCard key={item.id} item={item} m={m} />)}
          {!entries.length && <p>No items here.</p>}
        </section>;
      })}
    </div>
  </div>;
}

export default function Sidekick({ m }) {
  return <div className="sk" data-night={m.dark}>
    <Masthead m={m} />
    <main>{m.page === 'jobs' ? <JobBoard m={m} /> :
      m.page === 'detail' ? <Inside m={m} /> : <WorkBoard m={m} />}</main>
  </div>;
}
