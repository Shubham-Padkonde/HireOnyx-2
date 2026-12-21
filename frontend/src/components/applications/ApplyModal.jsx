import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { api } from '../../lib/api';
import { MAX_COVER, MAX_RESUME } from '../../lib/matching';
import PdfImport from '../ai/PdfImport';
import '../../styles/application.css';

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

export default function ApplyModal({ job, onClose, onSuccess }) {
  const [coverLetter, setCoverLetter] = useState('');
  const [resumeText, setResumeText] = useState('');
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const tooLong = resumeText.length > MAX_RESUME || coverLetter.length > MAX_COVER;

  async function handleSubmit(event) {
    event.preventDefault();
    if (importing || loading || tooLong) return;
    if (!resumeText.trim()) { setError('Resume text is required.'); return; }
    setError('');
    setLoading(true);
    try {
      const { application } = await api.applications.create({
        job_id: job.id,
        cover_letter: coverLetter,
        resume_text: resumeText,
      });
      onSuccess(application);
    } catch (err) {
      setError(err.message || 'Failed to submit. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !loading) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="ap-overlay" />
        <Dialog.Content className="ap-dialog" onPointerDownOutside={event => event.preventDefault()}>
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
              <p className="ap-note">
                <strong>Use fictional details.</strong> HireOnyx stores your application when you submit.
                The recruiter sees your name, email, résumé text and cover letter. No PDF is attached.
              </p>
              <PdfImport label={resumeText ? 'Replace text from PDF' : 'Import text from PDF'}
                disabled={loading} hint="Try another PDF or paste text below."
                onBusy={setImporting}
                onParsed={({ rawText }) => {
                  setResumeText(rawText);
                  setImported(true);
                  setError('');
                }} />
              {imported && (
                <p role="status" className="ap-note">
                  Imported text. Check for missing content and formatting errors before submitting.
                </p>
              )}
              <TextField id="resume" label="Résumé text (required)" aria-label="Résumé text (required) — Paste text or edit your imported résumé"
                rows={5} required disabled={loading || importing} value={resumeText} onChange={setResumeText}
                limit={MAX_RESUME} placeholder="Paste your résumé or edit the text imported from your PDF." />
              <TextField id="cover" label="Cover Letter (optional)" rows={3}
                disabled={loading} value={coverLetter} onChange={setCoverLetter} limit={MAX_COVER}
                placeholder="What would you like the hiring team to know?" />
              <p className="ap-note">
                We’ll email your verified address when you apply and when the recruiter updates your status.
              </p>
            </div>
            <footer className="ap-actions">
              {tooLong && <p role="alert">Shorten the text to fit the limits above.</p>}
              {error && <p role="alert">{error}</p>}
              <Dialog.Close type="button" disabled={loading} className="ap-btn">Cancel</Dialog.Close>
              <button type="submit" disabled={loading || importing || tooLong} className="ap-btn ap-btn-primary">
                {loading ? 'Submitting…' : 'Submit Application'}
              </button>
            </footer>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
