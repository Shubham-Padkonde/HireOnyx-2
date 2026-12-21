import { useId, useRef, useState } from 'react';

// Keep selection separate from uploading. Applications send the file on submit,
// while the optional skills tool can process a selection immediately.
export default function PdfPicker({ label, help, onFiles, disabled, busy = false, file, onRemove }) {
  const input = useRef(null);
  const choose = useRef(null);
  const helpId = useId();
  const [dragging, setDragging] = useState(false);

  return (
    <div className="ap-pdf">
      <input ref={input} type="file" accept=".pdf,application/pdf" aria-label={label}
        hidden disabled={disabled || busy}
        onChange={event => {
          if (event.target.files.length) onFiles(event.target.files);
          event.target.value = '';
        }} />
      <div className={file ? 'ap-file-row' : undefined}>
        <button type="button" ref={choose} disabled={disabled || busy} aria-describedby={helpId} aria-busy={busy}
          onClick={() => input.current.click()}
          onDragOver={event => {
            event.preventDefault();
            if (!disabled && !busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={event => {
            event.preventDefault();
            setDragging(false);
            if (!disabled && !busy) onFiles(event.dataTransfer.files);
          }}
          className={dragging ? 'ap-drop ap-dragging' : 'ap-drop'}>
          <span className="material-symbols-outlined" aria-hidden="true">
            {busy ? 'hourglass_top' : file ? 'picture_as_pdf' : 'upload_file'}
          </span>
          {file && <bdi>{file.name}</bdi>}
          <span>{busy ? 'Reading PDF…' : label}</span>
        </button>
        {file && (
          <button type="button" disabled={disabled} className="ap-close" aria-label="Remove résumé"
            onClick={() => { onRemove(); choose.current.focus(); }}>
            <span className="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        )}
      </div>
      <p id={helpId} className="ap-note">{help}</p>
    </div>
  );
}
