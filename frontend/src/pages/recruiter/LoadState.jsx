export default function LoadState({ error, reload, label }) {
  if (!error) {
    return <p role="status" className="p-6 text-body-base text-text-secondary">Loading {label}…</p>;
  }
  return (
    <div role="alert" className="border border-border-default rounded-xl p-6 bg-surface-card text-body-base text-text-primary">
      <p>{error.message || `Could not load ${label}.`}</p>
      <button type="button" onClick={reload} className="mt-3 text-primary font-semibold hover:underline">Try again</button>
    </div>
  );
}
