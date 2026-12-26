export default function MoreRecords({ more, buttonClass, label = 'records', disabled }) {
  if (!more) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
      <span role="status">Search, filters and counts cover the first {more.count} {label} loaded.</span>
      {more.error && <span role="alert">{more.error}</span>}
      <button type="button" className={buttonClass} disabled={disabled || more.loading} onClick={more.next}>
        {more.loading ? 'Loading…' : 'Load more ' + label}
      </button>
    </div>
  );
}
