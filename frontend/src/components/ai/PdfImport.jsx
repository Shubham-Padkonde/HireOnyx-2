import { useEffect, useRef, useState } from 'react';
import { parseResume } from '../../lib/aiMatchingApi';

export default function PdfImport({ onParsed, onBusy, disabled, label, hint }) {
  const input = useRef(null);
  const pending = useRef(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => () => pending.current?.abort(), []);

  async function readPdf(file) {
    if (!file || disabled || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setError('');
    setBusy(true);
    onBusy?.(true);
    try {
      const profile = await parseResume(file, controller.signal);
      if (!controller.signal.aborted) onParsed(profile);
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message || 'Could not read this PDF.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        onBusy?.(false);
      }
    }
  }

  return (
    <div>
      <p className="text-body-sm text-text-secondary mb-2">
        Demo only. Use a fictional, text-based PDF up to 5 MB and 10 pages.
        HireOnyx processes it on the server to extract up to 30,000 characters.
        Larger documents are rejected. The PDF is discarded after processing.
      </p>
      <input ref={input} type="file" accept="application/pdf" hidden disabled={disabled || busy}
        onChange={event => {
          const file = event.target.files[0];
          event.target.value = '';
          readPdf(file);
        }} />
      <button type="button" disabled={disabled || busy}
        onClick={() => input.current.click()}
        onDragOver={event => event.preventDefault()}
        onDrop={event => { event.preventDefault(); readPdf(event.dataTransfer.files[0]); }}
        className="inline-flex items-center gap-2 py-2 px-3 text-primary font-medium text-body-sm border border-dashed border-primary rounded-lg hover:bg-accent-light disabled:opacity-60">
        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">upload_file</span>
        {busy ? 'Reading PDF…' : label}
      </button>
      {error && <p role="alert" className="text-body-sm text-error mt-2">{error} {hint}</p>}
    </div>
  );
}
