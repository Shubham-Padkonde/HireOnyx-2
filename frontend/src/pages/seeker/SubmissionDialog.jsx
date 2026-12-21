import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { request } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import StatusBadge from '../../components/applications/StatusBadge';

function SubmissionDetails({ path, onConfirm }) {
  const [submission, setSubmission] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    request(path, { signal })
      .then(result => { if (!signal.aborted) setSubmission(result.submission); })
      .catch(err => { if (!signal.aborted) setError(err.message || 'Could not load your submission.'); });
    return () => controller.abort();
  }, [path]);

  if (error) return <p role="alert" className="mt-4 text-error">{error}</p>;
  if (!submission) return <p role="status" className="mt-4">Loading submission…</p>;

  return (
    <>
      <div className="mt-4 flex items-center gap-3 flex-wrap">
        <StatusBadge status={submission.status} />
        <span>Applied {formatDate(submission.applied_at)}</span>
      </div>
      <dl className="mt-5 space-y-4">
        <div>
          <dt className="font-semibold text-text-primary">Account contact</dt>
          <dd>{submission.full_name} · {submission.email}</dd>
        </div>
        <div>
          <dt className="font-semibold text-text-primary">Cover letter</dt>
          <dd className="mt-1 whitespace-pre-wrap">{submission.cover_letter || 'No cover letter submitted.'}</dd>
        </div>
        <div>
          <dt className="font-semibold text-text-primary">Résumé text</dt>
          <dd className="mt-1 whitespace-pre-wrap">{submission.resume_text}</dd>
        </div>
      </dl>
      <button type="button" onClick={onConfirm}
        className="mt-6 text-error bg-surface-card rounded-lg font-semibold border border-error px-4 py-2">
        Withdraw application
      </button>
    </>
  );
}

export default function SubmissionDialog({ application, onWithdraw }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const path = '/api/submissions/' + encodeURIComponent(application.id);
  const job = application.jobs;

  function changeOpen(next) {
    if (pending) return;
    if (next) {
      setConfirming(false);
      setError('');
    }
    setOpen(next);
  }

  async function withdraw() {
    if (!confirming || pending) return;
    setPending(true);
    setError('');
    try {
      await request(path, { method: 'DELETE' });
      onWithdraw(application.id);
    } catch {
      setPending(false);
      setError('We could not confirm withdrawal. Reopen My Applications to check before retrying.');
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger className="text-body-sm text-primary font-medium hover:underline py-2"
        aria-label={`View submission for ${job.title} at ${job.company}`}>
        View submission
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 bg-surface-card rounded-xl p-5 md:p-7 text-body-base text-text-secondary shadow-xl max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto [overflow-wrap:anywhere]">
          <div className="flex items-center justify-between gap-4">
            <Dialog.Title className="text-lg font-semibold text-text-primary">
              {confirming ? 'Withdraw this application?' : 'Your submission'}
            </Dialog.Title>
            <Dialog.Close disabled={pending} className="text-primary font-medium hover:underline">Close</Dialog.Close>
          </div>
          <Dialog.Description className="mt-2">{job.title} · {job.company}</Dialog.Description>
          {confirming ? (
            <div className="mt-5 space-y-4">
              <p>
                This permanently deletes the application, résumé text and cover letter from HireOnyx.
                The recruiter loses access to this submission and its contact details.
                Copies already viewed or saved cannot be recalled. Backups may still contain the data.
              </p>
              <p>
                You cannot undo this. You can apply again if the job is open.
                Your account and other applications stay unchanged.
              </p>
              {error && <p role="alert" className="text-error">{error}</p>}
              <div className="flex flex-wrap justify-end gap-3">
                <button type="button" autoFocus disabled={pending} onClick={() => setConfirming(false)}
                  className="rounded-lg border border-border-default text-text-primary px-4 py-2">
                  Keep application
                </button>
                <button type="button" disabled={pending} onClick={withdraw}
                  className="rounded-lg bg-red-700 text-white font-semibold px-4 py-2 disabled:opacity-60">
                  {pending ? 'Withdrawing…' : 'Withdraw permanently'}
                </button>
              </div>
            </div>
          ) : (
            <SubmissionDetails path={path} onConfirm={() => { setError(''); setConfirming(true); }} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
