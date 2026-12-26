import MoreRecords from '../../components/MoreRecords';
import useListPages from '../../lib/useListPages';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import ResumeDocument from '../../components/applications/ResumeDocument';
import StatusBadge from '../../components/applications/StatusBadge';
import RecruiterLayout from '../../components/layout/RecruiterLayout';
import LoadState from './LoadState';
import { EmptyList, Filters, Glyph, Heading } from './Workspace';
import useResource from './useResource';

const STATUS_LABELS = { applied: 'Applied', reviewing: 'Reviewing', selected: 'Selected', rejected: 'Rejected' };

function ApplicationDetails({ id, onUpdate, reloadList, restoreFocus }) {
  const { data, loading, error, reload } = useResource(api.applications.getOne, id);
  const [saving, setSaving] = useState(false);
  const [newStatus, setNewStatus] = useState(null);
  const app = data?.application;
  const status = newStatus ?? app?.status;

  function guardDismiss(event) {
    // Reopening during a pending change would show the old status and re-enable decisions.
    if (saving) event.preventDefault();
  }

  async function updateStatus(next) {
    if (saving) return;
    setSaving(true);
    try {
      const { application } = await api.applications.updateStatus(id, next, status);
      setNewStatus(application.status);
      onUpdate(id, application.status);
      toast.success(`Status updated to ${STATUS_LABELS[application.status]}.`);
    } catch (err) {
      toast.error(err.code === 'APPLICATION_CHANGED'
        ? 'The status changed elsewhere. Reopen the application to review it. Your decision was not saved.'
        : err.message || 'Could not change the status.');
      // Discard stale details and recheck both status and company access.
      reloadList();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 bg-black/40 z-[60]" />
      <Dialog.Content className="hr-inspector" onCloseAutoFocus={restoreFocus}
        onEscapeKeyDown={guardDismiss} onInteractOutside={guardDismiss}>
        <div className="p-5 border-b border-border-default flex items-start justify-between gap-3">
          <div>
            <Dialog.Title className="text-headline-sm font-semibold text-text-primary">{app?.profiles?.full_name || 'Application'}</Dialog.Title>
            <Dialog.Description className="text-body-sm text-text-secondary">
              {app ? `${app.job_title} · Applied ${formatDate(app.applied_at)}` : 'Application details'}
            </Dialog.Description>
          </div>
          <Dialog.Close disabled={saving} aria-label="Close application" className="hr-btn hr-icon hr-small">
            <span className="material-symbols-outlined" aria-hidden="true">close</span>
          </Dialog.Close>
        </div>
        {loading || error ? <LoadState label="application" error={error} reload={reload} /> : (
          <>
            <div className="hr-docs">
              <div className="hr-between">
                <span>{app.profiles.email}</span>
                <StatusBadge status={status} />
              </div>
              <section>
                <h3 className="font-semibold text-text-primary mb-2">Cover letter</h3>
                <p className="whitespace-pre-wrap">{app.cover_letter || 'No cover letter provided.'}</p>
              </section>
              <section>
                <h3 className="font-semibold text-text-primary mb-2">Resume</h3>
                <ResumeDocument application={app} />
              </section>
            </div>
            <div className="hr-decisions">
              <div className="hr-between">
                <strong>Application status</strong>
                {status !== 'applied' && (
                  <button onClick={() => updateStatus('applied')} disabled={saving} className="hr-link">
                    Reset to applied
                  </button>
                )}
              </div>
              {saving ? <p role="status">Saving application status… Please wait.</p>
                : <p>Changes are visible to the candidate.</p>}
              <div className="hr-actions">
                <button onClick={() => updateStatus('reviewing')} disabled={saving || status === 'reviewing'} className="hr-btn">
                  Mark reviewing
                </button>
                <button onClick={() => updateStatus('rejected')} disabled={saving || status === 'rejected'} className="hr-btn hr-reject">
                  Reject
                </button>
                <button onClick={() => updateStatus('selected')} disabled={saving || status === 'selected'} className="hr-btn hr-primary">
                  Select
                </button>
              </div>
            </div>
          </>
        )}
      </Dialog.Content>
    </Dialog.Portal>
  );
}

function CandidateList({ data, jobId, reload }) {
  const { job } = data;
  const { records, more } = useListPages(data, jobId ? 'applicants' : 'applications',
    jobId ? (page, signal) => api.jobs.applicants(jobId, page, signal) : api.applications.recruiterAll);
  const [updates, setUpdates] = useState({});
  const apps = records.map(app => updates[app.id] ? { ...app, status: updates[app.id] } : app);
  const [params, setParams] = useSearchParams();
  const filter = Object.hasOwn(STATUS_LABELS, params.get('status')) ? params.get('status') : 'all';
  function setFilter(next) {
    setParams(next === 'all' ? {} : { status: next }, { replace: true });
  }
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const searchBox = useRef(null);
  const opener = useRef(null);
  function restoreFocus(event) {
    const target = opener.current?.isConnected ? opener.current : searchBox.current;
    if (target) {
      event.preventDefault();
      target.focus();
    }
  }
  const query = search.trim().toLowerCase();
  const filtered = apps.filter(app =>
    (filter === 'all' || app.status === filter) &&
    [app.profiles.full_name, app.profiles.email, app.job_title, job?.title].some(value => value?.toLowerCase().includes(query))
  );
  const counts = { all: apps.length, applied: 0, reviewing: 0, selected: 0, rejected: 0 };
  for (const app of apps) counts[app.status]++;

  function onUpdate(id, status) {
    setUpdates(current => ({ ...current, [id]: status }));
  }

  const options = Object.entries({ all: 'All', ...STATUS_LABELS }).map(([key, text]) => ({ key, text, count: counts[key] }));
  return (
    <section className="hr-candidates">
      <Heading title={job ? job.title : 'Candidates'}
        description={`${job ? job.company + ' · ' : ''}${apps.length} ${apps.length === 1 ? 'application' : 'applications'} · ${counts.reviewing} in review · ${counts.selected} selected`} />
      <MoreRecords more={more} label="applications" buttonClass="hr-btn hr-small" />
      <Filters options={options} active={filter} onChange={setFilter} search={search} onSearch={setSearch} searchRef={searchBox}
        label="Search candidates" reload={reload} />
      <Dialog.Root open={selected !== null} onOpenChange={open => { if (!open) setSelected(null); }}>
        <div className="hr-panel hr-list">
          {filtered.length === 0 ? (
            <EmptyList icon={apps.length ? 'search_off' : 'group'}
              title={apps.length ? 'No candidates match these filters.' : 'No applications to show.'}
              detail={!apps.length && 'Applications for approved jobs appear here while your company access is active.'}>
              {apps.length ? (
                <button className="hr-btn hr-small" onClick={() => { setSearch(''); setFilter('all'); searchBox.current?.focus(); }}>Clear filters</button>
              ) : <Link className="hr-btn hr-small" to="/recruiter/jobs">Check job listings</Link>}
            </EmptyList>
          ) : (
            <div className="hr-person hr-table-head" aria-hidden="true">
              <span>Candidate</span><span>{job ? 'Applied' : 'Role and date'}</span><span>Status</span><span>Review</span>
            </div>
          )}
          {filtered.map(app => (
            <article key={app.id} className="hr-person">
              <div className="hr-person-name">
                <span className="hr-initials" aria-hidden="true">
                  {app.profiles.full_name.trim().split(/\s+/).slice(0, 2).map(name => Array.from(name)[0]).join('').toUpperCase()}
                </span>
                <div className="hr-identity">
                  <h3><bdi>{app.profiles.full_name}</bdi></h3>
                  <p><bdi>{app.profiles.email}</bdi></p>
                </div>
              </div>
              <div className="hr-identity">
                {!job && <bdi>{app.job_title}</bdi>}
                <p>Applied {formatDate(app.applied_at)}</p>
              </div>
              <div className="hr-stage"><StatusBadge status={app.status} /></div>
              <button onClick={event => { opener.current = event.currentTarget; setSelected(app.id); }} aria-label={`View application from ${app.profiles.full_name}`}
                className="hr-btn hr-small hr-view">
                View <Glyph>arrow_forward</Glyph>
              </button>
            </article>
          ))}
        </div>
        {selected && <ApplicationDetails key={selected} id={selected} onUpdate={onUpdate} reloadList={reload} restoreFocus={restoreFocus} />}
      </Dialog.Root>
    </section>
  );
}

export default function Candidates({ jobId }) {
  const loader = jobId ? api.jobs.applicants : api.applications.recruiterAll;
  const { data, loading, error, reload } = useResource(loader, jobId);
  return (
    <RecruiterLayout>
      <div>
        {jobId && <Link to="/recruiter/jobs" className="hr-link hr-back"><Glyph>arrow_back</Glyph>Back to my jobs</Link>}
        {loading || error ? <LoadState label="applications" error={error} reload={reload} /> : (
          <CandidateList data={data} jobId={jobId} reload={reload} />
        )}
      </div>
    </RecruiterLayout>
  );
}
