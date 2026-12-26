import { useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { api } from '../../lib/api';
import { MAX_COVER, fileError } from '../../lib/matching';
import PdfPicker from './PdfPicker';
import '../../styles/application.css';

const uncertain = 'We could not confirm your submission. Check its status before sending your PDF again.';

function TextField({ id, label, limit, value, onChange, ...props }) {
  const over = value.length > limit;
  const counterId = id + '-length';
  return (
    <div className="ap-field">
      <div className="ap-label">
        <label htmlFor={id}>{label}</label>
        <span id={counterId} className={over ? 'ap-over' : undefined}>
          {value.length.toLocaleString('en-IN')} / {limit.toLocaleString('en-IN')}
        </span>
      </div>
      <textarea id={id} value={value} onChange={event => onChange(event.target.value)}
        aria-invalid={over} aria-describedby={counterId} {...props} />
    </div>
  );
}

export default function ApplyModal({ job, applicant, onClose, onSuccess, onListingChanged }) {
  const staging = import.meta.env.VITE_STAGING_ACCESS === 'true';
  const [confirmedAdmin, setConfirmedAdmin] = useState(false);
  const needsConfirmation = applicant?.is_reviewer && !confirmedAdmin;
  const [coverLetter, setCoverLetter] = useState('');
  const [resume, setResume] = useState(null);
  const [loading, setLoading] = useState(false);
  const submission = useRef(null);
  const [error, setError] = useState('');
  const [checkBeforeRetry, setCheckBeforeRetry] = useState(false);
  const tooLong = coverLetter.length > MAX_COVER;

  function selectResume(files) {
    const issue = files.length === 1 ? fileError(files[0]) : 'Choose one PDF for your Resume.';
    setError(issue);
    setResume(issue ? null : files[0]);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (loading || tooLong || needsConfirmation) return;
    if (!resume) { setError('Choose your Resume as a PDF to apply.'); return; }
    setError('');
    setLoading(true);
    try {
      if (checkBeforeRetry) {
        const { application } = await api.applications.check(job.id);
        if (application) return onSuccess(application, true);
        setCheckBeforeRetry(false);
        setError('No application is on file yet. Your draft is still here. Check that the role is open before retrying.');
        return;
      }
      const body = new FormData();
      body.append('job_id', job.id);
      body.append('revision', String(job.revision));
      if (coverLetter.trim()) body.append('cover_letter', coverLetter.trim());
      body.append('resume', resume, 'resume.pdf');
      const last = submission.current;
      if (last?.file !== resume || last?.letter !== coverLetter || last?.revision !== job.revision || last?.job !== job.id) {
        submission.current = { file: resume, letter: coverLetter, revision: job.revision, job: job.id, key: crypto.randomUUID() };
      }
      const { application } = await api.applications.create(body, submission.current.key);
      if (!application?.id) {
        setCheckBeforeRetry(true);
        setError(uncertain);
        return;
      }
      onSuccess(application);
    } catch (err) {
      if (checkBeforeRetry) {
        setError('Could not confirm your application. Check again before submitting.');
      } else if (err.status === 409 && err.code === 'LISTING_CHANGED') {
        onListingChanged();
      } else if (err.outcomeUnknown || err.status >= 500 || err.status === 409) {
        setCheckBeforeRetry(true);
        setError(err.status === 409 ? err.message : uncertain);
      } else {
        setError(err.message || 'Failed to submit. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !loading) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="ap-overlay ap-apply-overlay" />
        <Dialog.Content className="ap-dialog ap-apply-dialog" onPointerDownOutside={event => event.preventDefault()}>
          <header className="ap-dialog-header">
            <div>
              <Dialog.Title>Apply for {job.title}</Dialog.Title>
              <Dialog.Description>{job.company}{job.location && ' · ' + job.location}</Dialog.Description>
            </div>
            <Dialog.Close disabled={loading} aria-label="Close application" className="ap-close">
              <span className="material-symbols-outlined" aria-hidden="true">close</span>
            </Dialog.Close>
          </header>

          <form onSubmit={handleSubmit} autoComplete="off">
            <div className="ap-body">
              {applicant?.email && (
                <p className="ap-identity">Applying as <strong><bdi>{applicant.email}</bdi></strong></p>
              )}
              {applicant?.is_reviewer && (
                <label className="ap-confirm-admin">
                  <input type="checkbox" checked={confirmedAdmin} required disabled={loading || checkBeforeRetry}
                    onChange={event => setConfirmedAdmin(event.target.checked)} />
                  <span>I want to apply with my admin account and share its email with this recruiter.</span>
                </label>
              )}
              <div>
                <div className="ap-label">Resume (required)<span>PDF · 5 MB · 5 pages max</span></div>
                <PdfPicker label={resume ? 'Replace PDF' : 'Choose Resume (PDF)'}
                  help="Use an unlocked PDF. Scans are welcome. Your file uploads only when you submit."
                  file={resume} disabled={loading || checkBeforeRetry} onFiles={selectResume}
                  onRemove={() => { setResume(null); setError(''); }} />
              </div>
              <TextField id="cover" label="Cover Letter (optional)" rows={3}
                disabled={loading || checkBeforeRetry} value={coverLetter} onChange={setCoverLetter} limit={MAX_COVER}
                placeholder="What would you like the hiring team to know?" />
              <p className="ap-note">
                <strong>{staging ? 'Use fictional details.' : 'Leave out bank details and ID numbers.'}</strong>{' '}
                The recruiter can see your name, email, cover letter and Resume.
                We store an encrypted, image-only PDF without clickable links, selectable text or file metadata.
              </p>
              <p className="ap-note">
                {staging
                  ? 'Application receipts and status updates go to the staging owner’s inbox.'
                  : 'We’ll email your verified address when you apply and when your status changes.'}
              </p>
            </div>
            <footer className="ap-actions">
              {tooLong && <p role="alert">Shorten your cover letter to 5,000 characters.</p>}
              {error && <p role="alert">{error}</p>}
              <Dialog.Close type="button" disabled={loading} className="ap-btn">Cancel</Dialog.Close>
              <button type="submit" disabled={loading || !resume || tooLong || needsConfirmation} className="ap-btn ap-btn-primary">
                {checkBeforeRetry ? (loading ? 'Checking…' : 'Check submission') : (loading ? 'Submitting…' : 'Submit Application')}
              </button>
            </footer>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
