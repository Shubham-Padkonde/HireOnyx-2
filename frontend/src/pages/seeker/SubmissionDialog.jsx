import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { request } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import ResumeDocument from '../../components/applications/ResumeDocument';
import StatusBadge from '../../components/applications/StatusBadge';
import '../../styles/application.css';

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

  if (error) return <p role="alert" className="ap-body">{error}</p>;
  if (!submission) return <p role="status" className="ap-body">Loading submission…</p>;

  return (
    <>
      <div className="ap-body" tabIndex={0} role="region" aria-label="Submitted details">
        <div className="ap-summary">
          <StatusBadge status={submission.status} />
          <span>Applied {formatDate(submission.applied_at)}</span>
        </div>
        <dl className="ap-details">
          <div>
            <dt>Account contact</dt>
            <dd>{submission.full_name} · {submission.email}</dd>
          </div>
          <div>
            <dt>Résumé</dt>
            <dd><ResumeDocument application={submission} /></dd>
          </div>
          <div>
            <dt>Cover letter</dt>
            <dd>{submission.cover_letter || 'No cover letter submitted.'}</dd>
          </div>
        </dl>
      </div>
      <footer className="ap-actions">
        <button type="button" onClick={onConfirm} className="ap-btn ap-btn-danger">
          Withdraw application
        </button>
      </footer>
    </>
  );
}

export default function SubmissionDialog({ application, onWithdraw }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const path = '/api/submissions/' + encodeURIComponent(application.id);
  const title = application.jobs?.title || 'Role unavailable';
  const company = application.jobs?.company || 'Company unavailable';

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
      <Dialog.Trigger className="ap-view" aria-label={`View submission for ${title} at ${company}`}>
        View submission <span className="material-symbols-outlined" aria-hidden="true">chevron_right</span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="ap-overlay" />
        <Dialog.Content className="ap-dialog">
          <header className="ap-dialog-header">
            <div>
              <Dialog.Title>{confirming ? 'Withdraw this application?' : 'Your submission'}</Dialog.Title>
              <Dialog.Description>{title} · {company}</Dialog.Description>
            </div>
            <Dialog.Close disabled={pending} aria-label="Close" className="ap-close">
              <span aria-hidden="true" className="material-symbols-outlined">close</span>
            </Dialog.Close>
          </header>
          {confirming ? (
            <>
              <div className="ap-body">
                <p>
                  This immediately deletes the application and cover letter. We queue any privately stored PDF for deletion.
                  The recruiter loses access to this submission and its contact details.
                  Copies already viewed or saved cannot be recalled. Backups may still contain the data.
                </p>
                <p>
                  <strong>You cannot undo this.</strong> You can apply again if the job is open.
                  Your account and other applications stay unchanged.
                </p>
                {error && <p role="alert">{error}</p>}
              </div>
              <footer className="ap-actions ap-confirm">
                <button type="button" autoFocus disabled={pending} onClick={() => setConfirming(false)}
                  className="ap-btn">
                  Keep application
                </button>
                <button type="button" disabled={pending} onClick={withdraw} className="ap-btn ap-btn-destructive">
                  {pending ? 'Withdrawing…' : 'Withdraw permanently'}
                </button>
              </footer>
            </>
          ) : (
            <SubmissionDetails path={path} onConfirm={() => { setError(''); setConfirming(true); }} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
