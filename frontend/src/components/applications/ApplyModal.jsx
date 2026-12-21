import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { api } from '../../lib/api';
import { MAX_COVER, MAX_RESUME } from '../../lib/matching';
import PdfImport from '../ai/PdfImport';

const textareaCls = 'w-full px-3 py-2.5 bg-surface-container-low border border-border-default rounded-lg text-body-base text-text-primary placeholder:text-text-muted focus:outline-none focus:border-primary-container focus:ring-2 focus:ring-primary-container/10 transition-all resize-y leading-relaxed';
const labelCls = 'block text-body-sm font-semibold text-text-primary mb-1.5';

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
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]" />
        <Dialog.Content
          onPointerDownOutside={event => event.preventDefault()}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-[600px] max-h-[90dvh] overflow-y-auto bg-surface-card border border-border-default rounded-xl shadow-2xl p-5 md:p-6">
          <div className="flex items-start justify-between gap-3 mb-2">
            <Dialog.Title className="font-semibold text-[20px] text-text-primary break-words min-w-0">
              Apply for {job.title} at {job.company}
            </Dialog.Title>
            <Dialog.Close disabled={loading} aria-label="Close application" className="text-text-secondary">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
            </Dialog.Close>
          </div>
          <Dialog.Description className="text-body-sm text-text-secondary mb-4">
            Use fictional details. When you submit, HireOnyx stores your application.
            The recruiter can read your name, email, résumé text and cover letter. No PDF is attached.
          </Dialog.Description>

          <form onSubmit={handleSubmit} autoComplete="off" className="flex flex-col gap-4">
            <div>
              <label htmlFor="cover" className={labelCls}>Cover Letter (optional)</label>
              <textarea rows={3} id="cover" disabled={loading}
                value={coverLetter} onChange={event => setCoverLetter(event.target.value)}
                aria-invalid={coverLetter.length > MAX_COVER}
                placeholder="Tell us why you're a great fit…" className={textareaCls} />
              <p className="text-body-sm text-text-secondary">{coverLetter.length} / 5,000</p>
            </div>
            <PdfImport label={resumeText ? 'Replace text from PDF' : 'Import text from PDF'}
              disabled={loading}
              hint="Try a different PDF or paste text below."
              onBusy={setImporting}
              onParsed={({ rawText }) => {
                setResumeText(rawText);
                setImported(true);
                setError('');
              }} />
            <div>
              <label htmlFor="resume" className={labelCls}>Paste text or edit your résumé preview (required)</label>
              {imported && (
                <p role="status" className="text-body-sm text-text-secondary mb-2">
                  Imported text. Check for missing content and formatting errors before submitting.
                </p>
              )}
              <textarea id="resume" rows={7} required disabled={loading || importing}
                value={resumeText} onChange={event => setResumeText(event.target.value)}
                aria-invalid={resumeText.length > MAX_RESUME}
                placeholder="Paste your résumé text here…" className={textareaCls} />
              <p className="text-body-sm text-text-secondary">{resumeText.length} / 30,000</p>
            </div>

            <p className="text-body-sm text-text-secondary">
              We’ll email your verified address when you apply and when the recruiter changes your application status.
            </p>
            {tooLong && <p role="alert" className="text-body-sm text-error">Shorten the text to fit the limits above.</p>}
            {error && <p role="alert" className="text-body-sm text-error">{error}</p>}

            <div className="flex items-center justify-end flex-wrap gap-3 border-t border-border-default pt-4">
              <Dialog.Close type="button" disabled={loading}
                className="h-10 px-4 border border-border-default text-text-primary font-medium text-[14px] rounded-lg hover:bg-surface-container-low">
                Cancel
              </Dialog.Close>
              <button type="submit" disabled={loading || importing || tooLong}
                className="h-10 px-4 bg-primary-container text-white font-semibold text-[14px] rounded-lg hover:opacity-90 disabled:opacity-50">
                {loading ? 'Submitting…' : 'Submit Application'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
