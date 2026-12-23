import { Link } from 'react-router-dom';

export function Glyph({ children }) {
  return <span aria-hidden="true" className="material-symbols-outlined">{children}</span>;
}

export function Heading({ title, description, children }) {
  return (
    <header className="hr-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children}
    </header>
  );
}

export function Metrics({ items }) {
  return (
    <div className="hr-metrics">
      {items.map(({ label, value, icon, to, sub }) => {
        const content = (
          <>
            <span><Glyph>{icon}</Glyph>{label}</span>
            <strong>{value}</strong>
            {sub && <small>{sub}</small>}
            {to && <Glyph>arrow_outward</Glyph>}
          </>
        );
        return to ? <Link to={to} key={label}>{content}</Link> : <div key={label}>{content}</div>;
      })}
    </div>
  );
}

export function RefreshButton({ reload, disabled }) {
  return (
    <button type="button" className="hr-btn hr-small hr-icon" onClick={reload} disabled={disabled} aria-label="Refresh">
      <Glyph>refresh</Glyph>
    </button>
  );
}

export function Filters({ options, active, onChange, search, onSearch, searchRef, label, placeholder, reload, disabled }) {
  return (
    <div className="hr-tools">
      {options && (
        <>
          <div className="hr-filters" role="group" aria-label="Filter by status">
            {options.map(({ key, text, count }) => (
              <button type="button" key={key} aria-pressed={active === key} onClick={() => onChange(key)}>
                {count == null ? text : text + " (" + count + ")"}
              </button>
            ))}
          </div>
          <select className="hr-picker" aria-label="Filter by status" value={active} onChange={e => onChange(e.target.value)}>
            {options.map(({ key, text, count }) => (
              <option key={key} value={key}>{key.toLowerCase() === 'all' ? 'All statuses' : text}{count != null && ` (${count})`}</option>
            ))}
          </select>
        </>
      )}
      <label className="hr-search">
        <Glyph>search</Glyph>
        <input ref={searchRef} type="search" aria-label={label} placeholder={placeholder || label} value={search}
          onKeyDown={event => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing && search) {
              event.preventDefault();
              onSearch('');
            }
          }}
          onChange={e => onSearch(e.target.value)} />
      </label>
      <RefreshButton reload={reload} disabled={disabled} />
    </div>
  );
}

export function EmptyList({ icon, title, detail, children }) {
  return (
    <div className="hr-empty">
      <Glyph>{icon}</Glyph>
      <h3>{title}</h3>
      {detail && <p>{detail}</p>}
      {children}
    </div>
  );
}
