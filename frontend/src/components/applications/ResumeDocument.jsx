import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import '../../styles/application.css';

export default function ResumeDocument({ application }) {
  const pending = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => () => pending.current?.abort(), [application.id]);

  // Earlier applications contain only the text sent at the time.
  if (!application.has_resume_pdf) {
    return <p className="whitespace-pre-wrap">{application.resume_text || 'No Resume available.'}</p>;
  }

  async function download() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const blob = await api.applications.resume(application.id, controller.signal);
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      link.download = 'resume.pdf';
      link.href = URL.createObjectURL(blob);
      try {
        link.click();
      } finally {
        // Let the browser start the download before releasing the local file.
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message || 'Could not download this Resume.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={download} disabled={busy} aria-busy={busy} className="ap-btn ap-download">
        <span className="material-symbols-outlined" aria-hidden="true">download</span>
        {busy ? 'Downloading…' : 'Download Resume (PDF)'}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
