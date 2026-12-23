import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { request } from '../../lib/api';

const fieldClass = 'block w-full mt-2 p-3 rounded-lg bg-surface-container-low border border-border-default text-body-base text-text-primary';

export default function ReportJob({ job, onListingChanged }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');

  function changeOpen(next) {
    if (pending) return;
    setOpen(next);
    setError('');
  }

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const category = data.get('category');
    const details = data.get('details').trim();
    setPending(true);
    setError('');
    try {
      await request('/api/reports', {
        method: 'POST',
        body: { job_id: job.id, revision: job.revision, category, ...(details && { details }) },
      });
      setReceipt('Report submitted for review.');
    } catch (err) {
      if (err.status === 409 && err.code === 'LISTING_CHANGED') {
        setOpen(false);
        onListingChanged();
      } else if (err.status === 409) setReceipt('You have already reported this job.');
      else setError(err.message || 'Unable to submit your report. Please try again.');
    } finally {
      setPending(false);
    }
  }

  if (receipt) return <p role="status" className="font-medium text-text-primary">{receipt}</p>;

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger className="text-primary font-medium underline underline-offset-2 py-2">
        Report job
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content className="fixed z-50 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-surface-card rounded-xl p-6 shadow-xl max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto text-body-base text-text-primary [overflow-wrap:anywhere]">
          <Dialog.Title className="text-lg font-semibold">Report job</Dialog.Title>
          <Dialog.Description className="mt-1 text-text-secondary">
            {job.title} at {job.company}
          </Dialog.Description>
          <form onSubmit={submit} autoComplete="off" className="mt-5 space-y-4">
            <div>
              <label htmlFor="report-category" className="font-semibold">Category</label>
              <select id="report-category" name="category" required disabled={pending} defaultValue="" className={fieldClass}>
                <option value="" disabled>Choose a reason</option>
                <option value="fee_request">Request for payment</option>
                <option value="fraud">Suspected scam or impersonation</option>
                <option value="inappropriate">Inappropriate content</option>
                <option value="other">Other concern</option>
              </select>
            </div>
            <div>
              <label htmlFor="report-details" className="font-semibold">Details (optional)</label>
              <p id="report-privacy" className="mt-1 text-body-sm text-text-secondary">
                HireOnyx saves your report for reviewers. Leave out names, contact details, identity numbers and other private information. Limit 1,000 characters.
              </p>
              <textarea id="report-details" name="details" rows={4} maxLength={1000}
                aria-describedby="report-privacy" disabled={pending} className={fieldClass} />
            </div>
            {error && <p role="alert" className="text-error">{error}</p>}
            <div className="flex flex-wrap justify-end gap-3">
              <Dialog.Close type="button" disabled={pending} className="rounded-lg border border-border-default px-4 py-2">
                Cancel
              </Dialog.Close>
              <button type="submit" disabled={pending}
                className="rounded-lg bg-primary-container text-white font-semibold px-4 py-2 disabled:opacity-60">
                {pending ? 'Sending…' : 'Send report'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
