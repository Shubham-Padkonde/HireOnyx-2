import { useEffect, useRef, useState } from 'react';
import { parseResume } from '../../lib/aiMatchingApi';
import PdfPicker from '../applications/PdfPicker';

export default function PdfImport({ onParsed, label, hint }) {
  const pending = useRef(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => () => pending.current?.abort(), []);

  async function readPdf(files) {
    if (pending.current) return;
    if (files.length !== 1) { setError('Choose one PDF.'); return; }
    const file = files[0];
    const controller = new AbortController();
    pending.current = controller;
    setError('');
    setBusy(true);
    try {
      const profile = await parseResume(file, controller.signal);
      if (!controller.signal.aborted) onParsed(profile);
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message || 'Could not read this PDF.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="ap-pdf">
      <PdfPicker busy={busy} label={label} onFiles={readPdf}
        help={<>
          {import.meta.env.VITE_STAGING_ACCESS === 'true' && 'Use fictional details only. '}
          Choose a text-based PDF (max 5 MB, 10 pages, 30,000 characters). We detect skills, then discard the PDF.
        </>} />
      {error && <p role="alert">{error} {hint}</p>}
    </div>
  );
}
