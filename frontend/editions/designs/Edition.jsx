import { useRef, useState } from 'react';
import Button from 'antd/es/button';
import ConfigProvider from 'antd/es/config-provider';
import Pagination from 'antd/es/pagination';
import Segmented from 'antd/es/segmented';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, Check, ChevronDown, CirclePlus,
  MapPin, Moon, Search, SlidersHorizontal, Sun, X,
} from 'lucide-react';
import art from '../media/press.webp';
import './Edition.css';

const date = new Intl.DateTimeFormat('en-IN', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata',
});
const number = n => String(n).padStart(2, '0');
const total = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');
const action = (text, handler, Icon = ArrowRight) =>
  <Button className="ed-cta" type="primary" onClick={handler}>{text}<Icon size={17} /></Button>;

function Masthead({ m }) {
  const saved = m.onlySaved;
  const jobs = ['jobs', 'detail'].includes(m.page);
  const choose = page => {
    if (page === 'jobs' || page === 'saved') m.setOnlySaved(page === 'saved');
    m.go(page === 'saved' ? 'jobs' : page);
  };
  const link = (page, label, active = m.page === page) =>
    <button aria-current={active ? 'page' : undefined} onClick={() => choose(page)}>{label}</button>;
  return <header>
    <div className="ed-colophon">
      <div className="ed-issue"><strong className="ed-kicker">India edition</strong>
        <span>{date.format(new Date())}</span>
      </div>
      <button className="ed-wordmark" onClick={() => choose('jobs')} aria-label="HireOnyx home">
        Hire<i>Onyx</i>
      </button>
      <div className="ed-tools">
        <button className="ed-icon" onClick={() => choose(saved && jobs ? 'jobs' : 'saved')}
          aria-label="Saved jobs" aria-pressed={saved && jobs}>
          <Bookmark size={19} fill={saved && jobs ? 'currentColor' : 'none'} />
          <span>Saved ({m.saved.length})</span>
        </button>
        <button className="ed-icon" role="switch" aria-checked={m.dark} aria-label="Dark mode" onClick={m.toggle}>
          {m.dark ? <Sun size={19} /> : <Moon size={18} />}
        </button>
      </div>
    </div>
    <nav className="ed-nav" aria-label="Sections">
      {link('jobs', 'Find jobs', jobs && !saved)}
      {link('applications', 'Applications')}
      <span className="ed-spacer" />
      {link('recruiter', 'Recruiter')}
      {link('admin', 'Admin')}
      {m.page === 'admin' && <button className="ed-publish" onClick={m.activity}>Decision history <ArrowUpRight size={16} /></button>}
      {jobs && <button className="ed-publish" onClick={m.post}>Post a job <ArrowUpRight size={16} /></button>}
    </nav>
  </header>;
}

function Save({ m, job }) {
  const pinned = m.saved.includes(job.id);
  return <button className="ed-icon" aria-label={'Save ' + job.title} aria-pressed={pinned} onClick={() => m.save(job)}>
    <Bookmark size={19} fill={pinned ? 'currentColor' : 'none'} />
  </button>;
}

function Byline({ job }) {
  return <p className="ed-byline">
    <span className="ed-mark" aria-hidden="true">{job.logo}</span>
    <strong>{job.company}</strong>
    <span>{job.city}</span>{job.city !== job.mode && <span>{job.mode}</span>}
    <span>{job.type}</span>
  </p>;
}

function Pay({ job }) {
  return <span className="ed-pay">{job.salary} <small>/ month</small></span>;
}

function SearchDesk({ m }) {
  return <div className="ed-search" role="search">
    <label><Search size={21} /><input type="search" value={m.query} maxLength={160}
      onChange={e => m.setQuery(e.target.value)} aria-label="Search jobs" placeholder="Job title, company or skill" /></label>
    <label className="ed-locale"><MapPin size={18} />
      <select aria-label="Location" value={m.city} onChange={e => m.setCity(e.target.value)}>
        <option value="">All locations</option>
        {m.cities.map(city => <option key={city}>{city}</option>)}
      </select>
      <ChevronDown size={15} /></label>
    <button onClick={m.filter} aria-label="Filters">
      <SlidersHorizontal size={17} /><span>Filters</span>
      {!!(m.minSalary || m.city) && <b aria-label="Filters active" />}
    </button>
  </div>;
}

function ShortListing({ m, job, index }) {
  return <article className="ed-short">
    <span className="ed-num" aria-hidden="true">{number(index)}</span>
    <button className="ed-short-link" onClick={() => m.open(job)}>
      <span className="ed-title">{job.title}</span>
      <span>{job.company} · {job.city}</span>
      <Pay job={job} />
    </button>
    <Save m={m} job={job} />
  </article>;
}

function Listings({ m, pager, setPager }) {
  const saved = m.onlySaved;
  const heading = useRef(null);
  const visible = m.results;
  const size = 6;
  const key = JSON.stringify([m.query, m.city, m.sort, m.minSalary, saved]);
  const current = pager?.key === key ? Math.max(1, Math.min(pager.page, Math.ceil(visible.length / size))) : 1;
  const start = size * (current - 1);
  const [lead, ...others] = visible.slice(start, start + size);
  function change(page) {
    setPager({ key, page });
    heading.current.focus({ preventScroll: true });
    heading.current.scrollIntoView({ block: 'start' });
  }
  const clear = m.clear;
  const filtered = !!(m.query || m.city || m.minSalary || saved);
  return <>
    <SearchDesk m={m} />
    <div className="ed-classifieds" ref={heading} tabIndex={-1}>
      <h1 className="ed-kicker" aria-live="polite">{saved ? 'Saved jobs' : 'Job listings'} <span> / </span> {number(visible.length)}</h1>
      {filtered && <button onClick={clear}>Reset <X size={13} /></button>}
      <div className="ed-rule" />
      <Segmented aria-label="Sort jobs" options={[{ value: 'newest', label: 'Latest' }, { value: 'salary', label: 'Highest pay' }]}
        value={m.sort} onChange={m.setSort} />
    </div>
    {!lead ? <section className="ed-empty">
      <h2>{saved && !m.saved.length ? 'No saved jobs yet' : 'No matching jobs'}</h2>
      <p>{saved && !m.saved.length ? 'Use the bookmark beside a job to keep it here.' : 'Try another title, location or pay range.'}</p>
      {action('Browse all jobs', clear)}
    </section> : <div className="ed-split">
      <article className="ed-lead">
        <button className="ed-print" aria-label={'View ' + lead.title} onClick={() => m.open(lead)}>
          <img src={art} alt="" />
        </button>
        <div className="ed-label-line">
          <span className="ed-kicker">{number(start + 1)} <span> / </span> {lead.team}</span>
          <span className="ed-ago">{lead.age === 'Now' ? 'Just posted' : lead.age + ' ago'}</span>
          <Save m={m} job={lead} />
        </div>
        <h2><button onClick={() => m.open(lead)}>{lead.title}</button></h2>
        <Byline job={lead} />
        <p className="ed-intro">{lead.description}</p>
        <div className="ed-offer"><Pay job={lead} />{action('View job', () => m.open(lead))}</div>
      </article>
      <aside aria-label="Further listings" className="ed-rail">
        {others.length ? others.map((job, i) => <ShortListing m={m} job={job} index={start + i + 2} key={job.id} />) :
          <div className="ed-column"><h2>Role details</h2><p>{lead.requirements}</p>
            <h3>Skills</h3><p>{lead.skills.join(' · ')}</p><button className="ed-link" onClick={clear}>All jobs <ArrowRight size={16} /></button></div>}
      </aside>
    </div>}
    {visible.length > size && <nav aria-label="Job pages" className="ed-pages">
      <span className="ed-kicker">Page {current} of {Math.ceil(visible.length / size)}</span>
      <Pagination current={current} pageSize={size} total={visible.length} showSizeChanger={false}
        onChange={change} showTitle={false} />
    </nav>}
  </>;
}

function JobStory({ m }) {
  const job = m.selected;
  return <>
    <button className="ed-link" onClick={m.back}><ArrowLeft size={16} /> Back</button>
    <article className="ed-story">
      <header>
        <div className="ed-label-line"><span className="ed-kicker">{job.team}</span>
          <span className="ed-ago">{job.age === 'Now' ? 'Just posted' : job.age + ' ago'}</span><Save m={m} job={job} /></div>
        <h1>{job.title}</h1>
        <Byline job={job} />
      </header>
      <div className="ed-prose ed-column">
        <h2>About the role</h2><p>{job.description}</p>
        <h2>Requirements</h2><p>{job.requirements}</p>
        <h2>Skills</h2><p>{job.skills.join(' · ')}</p>
      </div>
      <aside className="ed-terms">
        <img className="ed-art" src={art} alt="" />
        <Pay job={job} />
        {action(m.applied(job) ? 'View application' : 'Apply for this role', () => m.apply(job), m.applied(job) ? Check : ArrowRight)}
      </aside>
    </article>
  </>;
}

function Register({ m }) {
  const candidate = m.page === 'applications';
  const hiring = m.page === 'recruiter';
  const [group, setGroup] = useState('All');
  const savedRows = m.jobs.filter(job => m.saved.includes(job.id));
  const rows = candidate ? m.applications : hiring ? m.hiring : m.queue;
  const field = row => row.kind || row.status;
  const activate = row => candidate ? m.open(row.job) : hiring ? m.manage(row) : m.review(row);
  const groups = [...new Set(rows.map(field))];
  const active = groups.includes(group) ? group : 'All';
  const selected = rows.filter(row => active === 'All' || field(row) === active);
  const title = candidate ? 'My applications' : hiring ? 'Hiring desk' : 'Review desk';
  const label = candidate ? 'application' : hiring ? 'listing' : 'request';
  const actionLabel = candidate ? 'View job' : hiring ? 'Manage' : 'Review';
  const options = ['All', ...groups].map(value => ({
    value,
    label: value + '  ' + (value === 'All' ? rows.length : rows.filter(row => field(row) === value).length),
  }));
  const applicantTotal = m.hiring.reduce((sum, row) => sum + row.applicants, 0);
  return <>
    <div className="ed-standfirst">
      <div><span className="ed-kicker">{candidate ? 'Candidate' : hiring ? 'Recruiter' : 'Administration'} <span> / </span> {total(rows.length, label)}</span>
        <h1>{title}</h1></div>
      {hiring ? action('Post a job', m.post, CirclePlus) : candidate ?
        action('Find jobs', () => m.go('jobs')) : rows.length > 0 && action('Review first', () => activate(selected[0]))}
    </div>
    <div className="ed-ledger">
      <section aria-label={title}>
        <Segmented aria-label={'Filter ' + label + 's'} value={active} onChange={setGroup} options={options} />
        <label className="ed-group">
          <span>Show</span>
          <select aria-label={'Filter ' + label + 's'} value={active} onChange={e => setGroup(e.target.value)}>
            {options.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}
          </select>
        </label>
        {selected.length ? selected.map((row, i) => {
          const job = row.job || row;
          const detail = candidate ? 'Applied ' + row.date : hiring ? total(row.applicants, 'applicant') : row.date;
          return <article className="ed-record" key={row.id}>
            <span className="ed-num">{number(i + 1)}</span>
            <div><span className="ed-kicker">{field(row)}</span>
              <h2>{job.title}</h2>
              <p className="ed-subline">{job.company} · {detail}</p>
              {row.detail && <p className="ed-note">{row.detail}</p>}
            </div>
            <button className="ed-link" onClick={() => activate(row)} aria-label={actionLabel + ' ' + job.title}>
              {actionLabel}<ArrowUpRight size={16} />
            </button>
          </article>;
        }) : <div className="ed-empty"><h2>No {label}s yet</h2></div>}
      </section>
      <aside className="ed-index">
        <h2>{candidate ? 'Saved jobs' : hiring ? 'Applicants' : 'Pending reviews'}</h2>
        {candidate ? savedRows.length ? savedRows.map((job, i) =>
          <ShortListing m={m} job={job} key={job.id} index={i + 1} />) :
          <p className="ed-note">Bookmark jobs to keep them here.</p>
          : <>
            <strong>{hiring ? applicantTotal : rows.length}</strong>
            {!hiring && <button className="ed-link ed-compact-history" onClick={m.activity}>Decision history <ArrowUpRight size={16} /></button>}
            {(hiring ? rows.map(row => [row.id, row.title, row.applicants, () => m.manage(row)]) :
              groups.map(key => [key, key, rows.filter(row => field(row) === key).length, () => setGroup(key)]))
              .map(([id, name, n, click]) => <button key={id} className="ed-tally" onClick={click}>
                <span>{name}</span><b>{n}</b>
                <span className="ed-line" style={{ width: (n / ((hiring ? applicantTotal : rows.length) || 1)) * 100 + '%' }} />
              </button>)}
          </>}
      </aside>
    </div>
  </>;
}

export default function Edition({ m }) {
  const [pager, setPager] = useState(null);
  return <ConfigProvider prefixCls="edui" theme={{
    token: {
      colorPrimary: m.dark ? '#ffae96' : '#922620', borderRadius: 2, fontFamily: '"DM Sans", sans-serif',
      colorText: m.dark ? '#fffbec' : '#211e1b', colorTextLabel: m.dark ? '#e8e0ca' : '#514840',
      colorBgLayout: m.dark ? '#3b3630' : '#e9e3d6', colorBgElevated: m.dark ? '#5a4d42' : '#fffcf1',
    },
  }}>
    <div className="ed" data-paper={m.dark ? 'ink' : 'natural'}>
      <div className="ed-wrap">
        <Masthead m={m} />
        <main>
          {m.page === 'jobs' ? <Listings m={m} pager={pager} setPager={setPager} /> :
            m.page === 'detail' ? <JobStory m={m} /> : <Register key={m.page} m={m} />}
        </main>
      </div>
    </div>
  </ConfigProvider>;
}
