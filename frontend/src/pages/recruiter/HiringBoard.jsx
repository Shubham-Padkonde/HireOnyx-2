import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, CircleCheck, Clock, MapPin, PauseCircle, RotateCcw, ShieldOff } from 'lucide-react';
import CompanyMark from '../../components/jobs/CompanyMark';
import { daysAgo, formatDateTime, formatType } from '../../lib/utils';
import { canReviewApplications, listingStatus } from './listings';
import { ListingAction, ListingFeedback } from './ListingControls';
import ListingDetails from './ListingDetails';
import './hiring-board.css';

const stages = [
  { status: 'Open', title: 'Open', icon: CircleCheck, empty: 'No open jobs.' },
  { status: 'Pending', title: 'Awaiting review', icon: Clock, empty: 'Nothing awaiting review.' },
  { status: 'Paused', title: 'Paused', icon: PauseCircle, empty: 'No paused jobs.' },
  { status: 'Rejected', title: 'Rejected', icon: RotateCcw },
  { status: 'Revoked', title: 'Revoked', icon: ShieldOff },
];

function BoardCard({ job, saving, toggle, headingRef }) {
  const [expanded, setExpanded] = useState(false);
  const detailId = useId();
  const titleId = useId();
  const companyId = useId();
  const manage = useRef(null);
  const type = formatType(job.type, job.location);
  const canReview = canReviewApplications(job);
  const rejected = ['rejected', 'revoked'].includes(job.review_status);
  return (
    <article className="hr-board-card" aria-labelledby={titleId}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !expanded || event.defaultPrevented) return;
        event.stopPropagation();
        setExpanded(false);
        manage.current?.focus();
      }}>
      <header>
        <CompanyMark name={job.company} />
        <bdi id={companyId}>{job.company}</bdi>
        <time dateTime={job.created_at} title={formatDateTime(job.created_at)}>
          <span className="sr-only">Submitted </span>{daysAgo(job.created_at)}
        </time>
      </header>
      <h4 id={titleId} ref={headingRef} tabIndex={-1}><bdi>{job.title}</bdi></h4>
      <p className="hr-board-place">
        <MapPin size={14} aria-hidden="true" />
        <span><bdi>{job.location}</bdi>{type && ' · ' + type}</span>
      </p>
      {!job.is_active && !canReview && <p className="hr-note">Also paused</p>}
      <ListingFeedback job={job} />
      <footer>
        {canReview ? (
          <Link to={'/recruiter/jobs/' + encodeURIComponent(job.id) + '/applicants'}
            aria-describedby={titleId + ' ' + companyId}
            aria-label={'Applicants (' + job.application_count + ')'}>
            {job.application_count} {job.application_count === 1 ? 'applicant' : 'applicants'}
            <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        ) : (
          <span>{!job.company_verified ? 'Check company access' : rejected ? 'Not public' : 'In review'}</span>
        )}
        <button ref={manage} type="button" className="hr-btn hr-small" aria-expanded={expanded} aria-controls={detailId}
          aria-label={(expanded ? 'Close ' : 'Manage ') + job.title + ' at ' + job.company}
          onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Close' : 'Manage'} <ChevronDown size={15} aria-hidden="true" />
        </button>
      </footer>
      <div id={detailId} hidden={!expanded}>
        {expanded && <>
          <ListingAction job={job} saving={saving} toggle={toggle} />
          <p className="hr-note">{job.company_verified ? 'Company authority verified' : 'Company authority unverified'} · Listing {job.review_status}</p>
          <ListingDetails job={job} />
        </>}
      </div>
    </article>
  );
}

function Lane({ stage, jobs, focused, ...controls }) {
  const { title, icon: Icon, empty, status } = stage;
  const [showAll, setShowAll] = useState(false);
  const stackId = useId();
  const firstNewTitle = useRef(null);
  const limit = focused ? 6 : 2;
  const visible = showAll ? jobs : jobs.slice(0, limit);
  // More cards are inserted before the disclosure. Keep keyboard users at
  // the start of that batch instead of skipping straight to the next lane.
  useLayoutEffect(() => {
    if (showAll) firstNewTitle.current?.focus();
  }, [showAll]);
  return (
    <section className="hr-board-lane" data-stage={status} aria-label={title + ' listings'}>
      <h3><Icon size={18} aria-hidden="true" />{title} <span>{jobs.length}</span></h3>
      {jobs.length ? (
        <div className="hr-board-stack" id={stackId}>
          {visible.map((job, index) => <BoardCard key={job.id} job={job}
            headingRef={index === limit ? firstNewTitle : undefined} {...controls} />)}
        </div>
      ) : <p className="hr-board-empty">{empty}</p>}
      {jobs.length > limit && (
        <button type="button" className="hr-board-more" aria-controls={stackId} aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show fewer' : 'Show ' + (jobs.length - limit) + ' more'}{' '}
          <span className="sr-only">{title.toLowerCase()} listings</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

// Group the entire filtered set before clipping any lane. A recent run of
// open listings must never hide pending reviews or a request for changes.
export default function HiringBoard({ jobs, filter, saving, toggle }) {
  const focused = filter !== 'All';
  const groups = new Map(stages.map(({ status }) => [status, []]));
  for (const job of jobs) groups.get(listingStatus(job)).push(job);
  return (
    <div className="hr-hiring-board" data-focused={focused}>
      {stages.map(stage => {
        const group = groups.get(stage.status);
        if (!group.length && (focused || !stage.empty)) return null;
        return <Lane key={stage.status} stage={stage} jobs={group} focused={focused} saving={saving} toggle={toggle} />;
      })}
    </div>
  );
}
