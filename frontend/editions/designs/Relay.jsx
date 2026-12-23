import { useEffect, useId, useRef, useState } from 'react';
import { MantineProvider, Tabs } from '@mantine/core';
import ButtonBase from '@mui/material/ButtonBase';
import { search as allResults } from '../search';
import {
  ArrowLeft, ArrowRight, ArrowUpDown, ArrowUpRight, Bookmark, BriefcaseBusiness,
  ChevronDown, ChevronLeft, ChevronRight, CircleCheck, CircleDashed, Clock3, Compass,
  Expand, FileCheck2, Flag, Inbox, Landmark, Layers, MapPin, Moon, Plus, Search,
  ShieldCheck, SlidersHorizontal, Sun, Users, X,
} from 'lucide-react';
import './Relay.css';

const navigation = [
  ['jobs', 'Explore', 'Job explorer', Compass],
  ['applications', 'Tracker', 'My applications', Inbox],
  ['recruiter', 'Hiring', 'Hiring workspace', BriefcaseBusiness],
  ['admin', 'Review', 'Review queue', ShieldCheck],
];

function Mark() {
  return (
    <svg viewBox="0 0 40 40" width="38" height="38" aria-hidden="true" className="rl-mark">
      <path fill="currentColor" d="M4 11 13 6v11l13-7v9L4 31zM36 29l-9 5V23l-13 7v-9l22-12z"/>
      <path fill="var(--rl-rail)" d="M4 31 36 13v3L4 34z"/>
    </svg>
  );
}

// One vector signal runs through each view. No canvas, animation loop or network request.
function Signal() {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg className="rl-wave" viewBox="0 0 730 190" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={'lines' + id} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="currentColor" stopOpacity="0"/>
          <stop offset=".32" stopColor="currentColor" stopOpacity=".18"/>
          <stop offset=".78" stopColor="currentColor" stopOpacity=".9"/>
          <stop offset="1" stopColor="currentColor" stopOpacity=".45"/>
        </linearGradient>
        <pattern id={'dots' + id} width="14" height="14" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r=".9" fill="currentColor" opacity=".24"/>
        </pattern>
      </defs>
      <rect width="730" height="190" fill={'url(#dots' + id + ')'}/>
      <g stroke={'url(#lines' + id + ')'} strokeWidth="1.3" fill="none">
        {Array.from({length:40}, (_,i) => (
          <path key={i} d={`M -10 ${103+i*2.6} C 145 ${160-i*5} 242 ${-40+i*6} 366 ${82+i*1.8} S 536 ${235-i*6.7} 615 ${66+i*1.2} S 712 ${-25+i*5.8} 760 ${28+i*4}`}/>
        ))}
      </g>
    </svg>
  );
}

function Press({ children, className = '', ...props }) {
  return <ButtonBase className={'rl-press ' + className} type="button" {...props}>{children}</ButtonBase>;
}

function IconButton({ label, children, ...props }) {
  return <Press aria-label={label} title={label} className="rl-icon" {...props}>{children}</Press>;
}

function Choices({ label, options, value, setValue, children }) {
  return (
    <Tabs unstyled value={value} onChange={next => next && setValue(next)} keepMounted={false} className="rl-choices">
      <Tabs.List aria-label={label} className="rl-tablist">
        {options.map(([key, name, n]) => (
          <Tabs.Tab key={key} value={key} className="rl-tab">{name}{n != null && <b>{n}</b>}</Tabs.Tab>
        ))}
      </Tabs.List>
      {options.map(([key]) => <Tabs.Panel key={key} value={key} className="rl-tabpanel">{children}</Tabs.Panel>)}
    </Tabs>
  );
}

function Frame({ m, children }) {
  const section = navigation.find(([id]) => id === m.page) ?? navigation[0];
  return (
    <>
      <header className="rl-head">
        <button className="rl-home" type="button" aria-label="HireOnyx home" onClick={() => m.go('jobs')}>
          <Mark/><span>HireOnyx</span>
        </button>
        <span className="rl-crumb">/</span>
        <span className="rl-section">{m.page === 'detail' ? 'Job details' : section[2]}</span>
        <div className="rl-tools">
          {m.page === 'recruiter' && <Press className="rl-primary" onClick={m.post}><Plus/> Post a job</Press>}
          {m.page === 'admin' && <Press className="rl-outline" onClick={m.activity}><Clock3/> History</Press>}
          <button role="switch" type="button" aria-checked={m.dark} aria-label="Dark mode" className="rl-mode" onClick={m.toggle}>
            <Sun/><Moon/>
          </button>
        </div>
      </header>
      <nav className="rl-rail" aria-label="HireOnyx workspace">
        {navigation.map(([key, name, title, Glyph]) => (
          <Press key={key} title={title} aria-current={section[0] === key ? 'page' : undefined} onClick={() => m.go(key)}>
            <Glyph/><span>{name}</span>
          </Press>
        ))}
      </nav>
      <main className="rl-work" key={m.page}>{children}</main>
    </>
  );
}

function Save({ m, job }) {
  const saved = m.saved.includes(job.id);
  return (
    <IconButton label={(saved ? 'Unsave ' : 'Save ') + job.title} aria-pressed={saved} onClick={() => m.save(job)}>
      <Bookmark fill={saved ? 'currentColor' : 'none'}/>
    </IconButton>
  );
}

function Empty({ text, action, onClick }) {
  return <div className="rl-empty"><CircleDashed/><p>{text}</p>{action && <Press className="rl-outline" onClick={onClick}>{action}</Press>}</div>;
}

function Logo({ job }) {
  return <span className="rl-emblem" aria-hidden="true">{job.logo}</span>;
}

function place(job) {
  return [...new Set([job.city, job.mode].filter(Boolean))].join(' · ');
}

function Role({ m, job, focus = false, application }) {
  const pane = useRef(null);
  useEffect(() => { if (pane.current) pane.current.scrollTop = 0; }, [job.id]);
  return (
    <article className={'rl-reader' + (focus ? ' rl-focus' : '')} ref={pane} aria-label={job.title}>
      <div className="rl-banner">
        <Signal/>
        <div className="rl-co">
          <Logo job={job}/>
          <div><strong>{job.company}</strong><span>{job.age === 'Now' ? 'Just posted' : job.age ? 'Posted ' + job.age + ' ago' : job.team}</span></div>
        </div>
        {!focus && <IconButton label="Open job details" onClick={() => m.open(job)}><Expand/></IconButton>}
      </div>
      <div className="rl-brief">
        <h1>{job.title}</h1>
        <div className="rl-meta">
          <span><MapPin/>{place(job)}</span><span><BriefcaseBusiness/>{job.type}</span><span><Layers/>{job.team}</span>
        </div>
        {application ? <div className="rl-phase">
          <div><span>Application status</span><strong>{application.status}</strong></div>
          <span>Applied {application.date}</span>
        </div> : <div className="rl-actions">
          <div className="rl-pay"><span>Monthly pay</span><strong>{job.salary || 'Undisclosed'}</strong></div>
          <Save m={m} job={job}/>
          <Press className="rl-primary" onClick={() => m.apply(job)}>
            {m.applied(job) ? 'View application' : 'Apply now'}<ArrowUpRight/>
          </Press>
        </div>}
        <div className="rl-copy">
          <section><h2>About the role</h2><p>{job.description}</p></section>
          <section><h2>What you’ll bring</h2><p>{job.requirements}</p></section>
          {job.skills?.length > 0 && <section><h2>Core skills</h2><div className="rl-tags">{job.skills.map(tag => <span key={tag}>{tag}</span>)}</div></section>}
          {application && <Press className="rl-outline" onClick={() => m.open(job)}>Read job details <ArrowUpRight/></Press>}
        </div>
      </div>
    </article>
  );
}

function Explorer({ m }) {
  const tab = m.onlySaved ? 'saved' : 'all';
  const search = useRef(null);
  const all = m.onlySaved ? allResults(m.jobs, { ...m, onlySaved: false }) : m.results;
  const saved = all.filter(job => m.saved.includes(job.id));
  const jobs = m.results;
  const active = jobs.findIndex(job => job.id === m.selected?.id);
  const i = Math.max(0, active);
  const current = jobs[i];
  const activeItem = useRef(null);
  useEffect(() => {
    const node = activeItem.current;
    if (node) node.scrollIntoView({ block: 'nearest' });
  }, [current?.id, tab]);
  useEffect(() => {
    function jump(event) {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey ||
          event.target.closest('input,textarea,select,[contenteditable],[role="dialog"]') ||
          document.querySelector('dialog[open],[role="dialog"]')) return;
      event.preventDefault();
      search.current?.focus();
    }
    window.addEventListener('keydown', jump);
    return () => window.removeEventListener('keydown', jump);
  }, []);
  const reset = () => { m.clear(); search.current?.focus(); };
  function read(job) {
    if (window.matchMedia('(max-width: 880px)').matches) m.open(job);
    else m.select(job);
  }
  const filtered = Boolean(m.query || m.city || m.minSalary);
  return (
    <div className="rl-split">
      <section className="rl-inbox">
        <div className="rl-search"><Search/><input type="search" placeholder="Search roles, skills or companies" aria-label="Search roles" ref={search}
          value={m.query} onChange={e => m.setQuery(e.target.value)} aria-keyshortcuts="/"/><kbd>/</kbd>
        </div>
        <div className="rl-filters">
          <label><MapPin/><span>{m.city || 'All locations'}</span><ChevronDown/>
            <select aria-label="Location" value={m.city} onChange={e => m.setCity(e.target.value)}>
              <option value="">All locations</option>
              {m.cities.map(city => <option key={city}>{city}</option>)}
            </select>
          </label>
          <label><ArrowUpDown/><span>{m.sort === 'salary' ? 'Pay' : 'Latest'}</span>
            <select aria-label="Sort jobs" value={m.sort} onChange={e => m.setSort(e.target.value)}>
              <option value="newest">Newest</option><option value="salary">Highest pay</option>
            </select>
          </label>
          <Press className="rl-outline" onClick={m.filter} data-filtered={m.minSalary > 0}><SlidersHorizontal/>Filters</Press>
        </div>
        {filtered && <div className="rl-reset"><span>{m.minSalary > 0 ? 'Target ₹' + m.minSalary.toLocaleString('en-IN') + ' / month' : 'Filtered results'}</span>
          <Press onClick={reset}>Clear all <X/></Press></div>}
        <Choices label="Job lists" options={[[ 'all','All roles',all.length ],['saved','Saved',saved.length]]} value={tab} setValue={t => m.setOnlySaved(t === 'saved')}>
          {!jobs.length ? <Empty text={tab === 'saved' && !filtered ? 'Save a job to find it here.' : 'No jobs match this search.'} action="Browse all jobs" onClick={reset}/> :
            jobs.map(job => (
              <div key={job.id} className="rl-item" ref={current.id === job.id ? activeItem : undefined} data-current={current.id === job.id}>
                <button type="button" className="rl-pick" onClick={() => read(job)} aria-pressed={current.id === job.id}>
                  <Logo job={job}/>
                  <span className="rl-stack">
                    <strong>{job.title}</strong><span>{job.company} · {job.city || job.mode}</span>
                    <span className="rl-summary">{job.salary} <small>{job.type}</small></span>
                  </span>
                </button>
                <div className="rl-end"><Save m={m} job={job}/><small>{job.age}</small></div>
              </div>
            ))}
        </Choices>
      </section>
      <div className="rl-reading">
        {current ? <>
          <div className="rl-pagination"><span>Role overview</span>
            <span>{i + 1} / {jobs.length}</span>
            <IconButton label="Previous job" disabled={i === 0} onClick={() => m.select(jobs[i-1])}><ChevronLeft/></IconButton>
            <IconButton label="Next job" disabled={i === jobs.length - 1} onClick={() => m.select(jobs[i+1])}><ChevronRight/></IconButton>
          </div>
          <Role m={m} job={current}/>
        </> : <Empty text="Select a role to read its details."/>}
      </div>
    </div>
  );
}

function Tracker({ m }) {
  const [picked, setPicked] = useState(null);
  const active = m.applications.find(row => row.id === picked)
    ?? m.applications.find(row => row.job.id === m.selected?.id)
    ?? m.applications[0];
  if (!active) return <Empty text="Your applications will appear here." action="Explore jobs" onClick={() => m.go('jobs')}/>;
  return (
    <div className="rl-split">
      <section className="rl-inbox">
        <h1 className="rl-list-title">Applications <b>{m.applications.length}</b></h1>
        <div className="rl-scroll">
          {m.applications.map(row => (
            <div key={row.id} className="rl-item" data-current={row.id === active.id}>
              <button type="button" className="rl-pick" aria-pressed={active.id === row.id} onClick={() => {
                if (window.matchMedia('(max-width: 880px)').matches) m.open(row.job);
                else setPicked(row.id);
              }}>
                <Logo job={row.job}/>
                <span className="rl-stack"><strong>{row.job.title}</strong><span>{row.job.company} · {row.date}</span><span className="rl-stage">{row.status}</span></span>
              </button>
              <IconButton label={'Read ' + row.job.title} onClick={() => m.open(row.job)}><ArrowUpRight/></IconButton>
            </div>
          ))}
        </div>
      </section>
      <div className="rl-reading"><Role m={m} job={active.job} application={active}/></div>
    </div>
  );
}

function Hiring({ m }) {
  const [tab, setTab] = useState('All');
  const rows = m.hiring.filter(job => tab === 'All' || job.status === tab);
  const total = m.hiring.reduce((sum, job) => sum + job.applicants, 0);
  const max = Math.max(1, ...m.hiring.map(job => job.applicants));
  const stats = ['Open', 'Pending', 'Paused'].map(key => [key, key, m.hiring.filter(job => job.status === key).length]);
  const edits = m.hiring.filter(job => job.status === 'Changes requested').length;
  return (
    <section className="rl-office">
      <div className="rl-overview"><Signal/><span><Users/> Hiring overview</span><h1>{total} applicants</h1>
        <p>{stats[0][2]} open · {stats[1][2]} awaiting review · {stats[2][2]} paused{edits > 0 && ' · ' + edits + ' awaiting edits'}</p>
      </div>
      <h2>Job listings</h2>
      <Choices label="Listing status" options={[[ 'All','All positions',m.hiring.length ], ...stats]} value={tab} setValue={setTab}>
        {rows.length ? rows.map(job => (
          <button type="button" className="rl-row" key={job.id} onClick={() => m.manage(job)}>
            <Logo job={job}/><span className="rl-stack"><strong>{job.title}</strong><span>{job.company} · {place(job)}</span></span>
            <span className="rl-distribution"><span className="rl-meter" aria-hidden="true"><i style={{width: (100 * job.applicants / max) + '%'}}/></span>
              <span>{job.applicants} applicants</span></span>
            <span data-kind={job.status} className="rl-stage">{job.status}</span><ChevronRight/>
          </button>
        )) : <Empty text="No listings in this view." action="Post a job" onClick={m.post}/>}
      </Choices>
    </section>
  );
}

function Review({ m }) {
  const [tab, setTab] = useState('All');
  const kinds = [['All','All'],['Company','Companies'],['Job','Jobs'],['Report','Reports']];
  const filter = kind => m.queue.filter(row => kind === 'All' || row.kind === kind);
  const items = filter(tab);
  return (
    <section className="rl-office rl-review">
      <div className="rl-ticket"><Clock3/> Pending decisions</div>
      <h1>Review inbox <b>{m.queue.length}</b></h1>
      <Choices label="Review type" options={kinds.map(([key,name]) => [key, name, filter(key).length])} value={tab} setValue={setTab}>
        {items.length ? items.map(item => {
          const Symbol = { Company: Landmark, Job: FileCheck2, Report: Flag }[item.kind] || FileCheck2;
          return (
            <button type="button" key={item.id} className="rl-row" onClick={() => m.review(item)}>
              <span className="rl-kind" data-kind={item.kind}><Symbol/></span>
              <span className="rl-stack"><span>{item.company} · {item.kind} · {item.date}</span><strong>{item.title}</strong><span>{item.detail}</span></span>
              <span className="rl-decide">Review <ArrowRight/></span>
            </button>
          );
        }) : <div className="rl-empty"><CircleCheck/>No pending decisions in this queue.</div>}
      </Choices>
    </section>
  );
}

export default function Relay({ m }) {
  const job = m.selected || m.results[0];
  return (
    <div className="relay" data-night={m.dark}>
      <MantineProvider withCssVariables={false} withGlobalClasses={false} forceColorScheme={m.dark ? 'dark' : 'light'}
        getRootElement={() => document.querySelector('.relay')}>
        <Frame m={m}>
          {m.page === 'jobs' && <Explorer m={m}/>}
          {m.page === 'detail' && job && <div className="rl-detail"><div className="rl-back">
            <Press onClick={m.back}><ArrowLeft/> Go back</Press>
          </div><Role m={m} job={job} focus/></div>}
          {m.page === 'applications' && <Tracker m={m}/>}
          {m.page === 'recruiter' && <Hiring m={m}/>}
          {m.page === 'admin' && <Review m={m}/>}
        </Frame>
      </MantineProvider>
    </div>
  );
}
