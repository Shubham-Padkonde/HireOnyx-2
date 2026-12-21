import { useEffect, useId, useRef, useState } from 'react';
import { parseResume } from '../../lib/aiMatchingApi';
import '../../styles/application.css';

export default function PdfImport({ onParsed, onBusy, disabled, label, hint }) {
  const input = useRef(null);
  const pending = useRef(null);
  const helpId = useId();
  const [dragging, setDragging] = useState(false);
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
    <div className="ap-pdf">
      <input ref={input} type="file" accept="application/pdf" hidden disabled={disabled || busy}
        onChange={event => {
          const file = event.target.files[0];
          event.target.value = '';
          readPdf(file);
        }} />
      <button type="button" disabled={disabled || busy} aria-describedby={helpId} aria-busy={busy}
        onClick={() => input.current.click()}
        onDragOver={event => {
          event.preventDefault();
          if (!disabled && !busy) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => {
          event.preventDefault();
          setDragging(false);
          readPdf(event.dataTransfer.files[0]);
        }}
        className={dragging ? 'ap-drop ap-dragging' : 'ap-drop'}>
        <span className="material-symbols-outlined" aria-hidden="true">{busy ? 'hourglass_top' : 'upload_file'}</span>
        <span>{busy ? 'Reading PDF…' : label}</span>
      </button>
      <p id={helpId} className="ap-note">
        Use a fictional, text-based PDF (max 5 MB, 10 pages, 30,000 characters).
        Our server extracts the text, then discards the PDF.
      </p>
      {error && <p role="alert">{error} {hint}</p>}
    </div>
  );
}
