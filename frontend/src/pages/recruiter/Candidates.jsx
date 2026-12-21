import { useState } from 'react';
import { Link } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import StatusBadge from '../../components/applications/StatusBadge';
import RecruiterLayout from '../../components/layout/RecruiterLayout';
import LoadState from './LoadState';
import useResource from './useResource';

const STATUS_LABELS = { applied: 'Applied', reviewing: 'Reviewing', selected: 'Selected', rejected: 'Rejected' };

function ApplicationDetails({ id, onUpdate, reloadList }) {
  const { data, loading, error, reload } = useResource(api.applications.getOne, id);
  const [saving, setSaving] = useState(false);
  const [newStatus, setNewStatus] = useState(null);
  const app = data?.application;
  const status = newStatus ?? app?.status;

  async function updateStatus(next) {
    setSaving(true);
    try {
      const { application } = await api.applications.updateStatus(id, next);
      setNewStatus(application.status);
      onUpdate(id, application.status);
      toast.success(`Status updated to ${STATUS_LABELS[application.status]}.`);
    } catch (err) {
      toast.error(err.message || 'Could not change the status.');
      // Recheck access in case a reviewer revoked company authorization.
      reloadList();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 bg-black/40 z-[60]" />
      <Dialog.Content className="fixed inset-y-0 right-0 z-[70] w-full sm:max-w-[480px] bg-surface-card border-l border-border-default flex flex-col shadow-2xl [overflow-wrap:anywhere]">
        <div className="p-5 border-b border-border-default flex items-start justify-between gap-3">
          <div>
            <Dialog.Title className="text-headline-sm font-semibold text-text-primary">{app?.profiles.full_name || 'Application'}</Dialog.Title>
            <Dialog.Description className="text-body-sm text-text-secondary">
              {app ? `${app.job_title} · Applied ${formatDate(app.applied_at)}` : 'Application details'}
            </Dialog.Description>
          </div>
          <Dialog.Close aria-label="Close application" className="rounded-lg hover:bg-surface-container-low text-text-secondary p-1">
            <span className="material-symbols-outlined" aria-hidden="true">close</span>
          </Dialog.Close>
        </div>
        {loading || error ? <LoadState label="application" error={error} reload={reload} /> : (
          <>
            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-body-base text-text-secondary">
              <div className="flex flex-wrap items-center gap-3">
                <span>{app.profiles.email}</span>
                <StatusBadge status={status} />
              </div>
              <section>
                <h3 className="font-semibold text-text-primary mb-2">Cover letter</h3>
                <p className="whitespace-pre-wrap">{app.cover_letter || 'No cover letter provided.'}</p>
              </section>
              <section>
                <h3 className="font-semibold text-text-primary mb-2">Résumé text</h3>
                <p className="bg-surface-container-low rounded-lg p-4 whitespace-pre-wrap">{app.resume_text || 'No résumé text provided.'}</p>
              </section>
            </div>
            <div className="p-4 border-t border-border-default flex flex-wrap gap-2 text-body-sm font-medium text-text-primary">
              {status !== 'applied' && (
                <button onClick={() => updateStatus('applied')} disabled={saving}
                  className="py-2 px-3 text-text-secondary hover:underline disabled:opacity-50">
                  Reset to applied
                </button>
              )}
              <button onClick={() => updateStatus('reviewing')} disabled={saving || status === 'reviewing'}
                className="flex-1 py-2 px-3 border border-border-default rounded-lg hover:bg-surface-container-low disabled:opacity-50">
                Mark reviewing
              </button>
              <button onClick={() => updateStatus('selected')} disabled={saving || status === 'selected'}
                className="flex-1 py-2 px-3 bg-primary-container text-white rounded-lg hover:opacity-90 disabled:opacity-50">
                Select
              </button>
              <button onClick={() => updateStatus('rejected')} disabled={saving || status === 'rejected'}
                className="flex-1 py-2 px-3 border border-border-default rounded-lg text-error hover:bg-surface-container-low disabled:opacity-50">
                Reject
              </button>
            </div>
          </>
        )}
      </Dialog.Content>
    </Dialog.Portal>
  );
}

function CandidateList({ initialApplications, job, reload }) {
  const [apps, setApps] = useState(initialApplications);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const query = search.trim().toLowerCase();
  const filtered = apps.filter(app =>
    (filter === 'all' || app.status === filter) &&
    [app.profiles.full_name, app.profiles.email, app.job_title, job?.title].some(value => value?.toLowerCase().includes(query))
  );
  const counts = { all: apps.length, applied: 0, reviewing: 0, selected: 0, rejected: 0 };
  for (const app of apps) counts[app.status]++;

  function onUpdate(id, status) {
    setApps(current => current.map(app => app.id === id ? { ...app, status } : app));
  }

  return (
    <div className="[overflow-wrap:anywhere]">
      <h1 className="font-bold text-[26px] text-text-primary tracking-tight">{job ? job.title : 'Candidates'}</h1>
      <p className="text-body-sm text-text-secondary mt-1 mb-5">
        {job && `${job.company} · `}{apps.length} applications · {counts.reviewing} in review · {counts.selected} selected
      </p>

      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div className="flex flex-wrap items-center gap-1">
          {Object.entries({ all: 'All', ...STATUS_LABELS }).map(([value, label]) => (
            <button key={value} onClick={() => setFilter(value)} aria-pressed={filter === value}
              className={`px-3 py-2 rounded-lg text-body-sm font-medium ${filter === value ? 'bg-accent-light text-primary' : 'text-text-secondary hover:text-primary'}`}>
              {label} ({counts[value]})
            </button>
          ))}
        </div>
        <input value={search} onChange={e => setSearch(e.target.value)} type="search" aria-label="Search candidates" placeholder="Search candidates…"
          className="flex-1 basis-48 min-w-0 h-10 px-3 bg-surface-card border border-border-default rounded-lg text-body-sm text-text-primary" />
        <button onClick={reload} className="text-body-sm text-primary hover:underline">Refresh</button>
      </div>

      <Dialog.Root open={selected !== null} onOpenChange={open => { if (!open) setSelected(null); }}>
        <div className="bg-surface-card border border-border-default rounded-xl divide-y divide-border-default">
          {filtered.length === 0 ? (
            <p className="text-body-base text-text-secondary py-16 px-4 text-center">
              {apps.length === 0 ? 'No applications to show.' : 'No candidates match these filters.'}
            </p>
          ) : filtered.map(app => (
            <article key={app.id} className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-6">
              <div className="min-w-0 flex-1 basis-52">
                <p className="font-semibold text-body-base text-text-primary">{app.profiles.full_name}</p>
                <p className="text-body-sm text-text-secondary">{app.profiles.email}</p>
                <p className="text-body-sm text-text-secondary">{!job && `${app.job_title} · `}Applied {formatDate(app.applied_at)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge status={app.status} />
                <button onClick={() => setSelected(app.id)} aria-label={`View application from ${app.profiles.full_name}`}
                  className="py-2 px-4 text-body-sm font-medium text-primary bg-accent-light rounded-lg hover:underline">
                  View
                </button>
              </div>
            </article>
          ))}
        </div>
        {selected && <ApplicationDetails key={selected} id={selected} onUpdate={onUpdate} reloadList={reload} />}
      </Dialog.Root>
    </div>
  );
}

export default function Candidates({ jobId }) {
  const loader = jobId ? api.jobs.applicants : api.applications.recruiterAll;
  const { data, loading, error, reload } = useResource(loader, jobId);
  return (
    <RecruiterLayout>
      <div className="px-4 md:px-margin-page py-8 max-w-[1280px] mx-auto">
        {jobId && <Link to="/recruiter/jobs" className="text-body-sm text-primary hover:underline inline-block mb-4">Back to my jobs</Link>}
        {loading || error ? <LoadState label="applications" error={error} reload={reload} /> : (
          <CandidateList initialApplications={jobId ? data.applicants : data.applications} job={data.job} reload={reload} />
        )}
      </div>
    </RecruiterLayout>
  );
}
