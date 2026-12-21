import { useId } from 'react';
import { formatType } from '../../lib/utils';

const roles = [
  ['', 'All Roles'], ['engineer', 'Engineering'], ['design', 'Design'],
  ['product', 'Product'], ['data', 'Data & ML'],
];
const locations = [
  ['', 'All Locations'], ['remote', 'Remote'], ['bangalore', 'Bangalore'],
  ['pune', 'Pune'], ['mumbai', 'Mumbai'], ['delhi', 'Delhi'],
];
const types = ['full-time', 'part-time', 'remote', 'contract', 'internship'];
const legendClass = 'font-mono text-[11px] font-semibold text-text-secondary uppercase tracking-[0.08em] mb-2';

function RadioGroup({ label, options, value, onChange }) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className={legendClass}>{label}</legend>
      {options.map(([key, text]) => (
        <label key={key} className="flex items-center gap-2 cursor-pointer group">
          <input type="radio" name={name} value={key} checked={value === key}
            onChange={() => onChange(key)} className="w-3.5 h-3.5 accent-primary" />
          <span className={`text-body-sm ${value === key ? 'text-primary font-medium' : 'text-text-secondary group-hover:text-text-primary'}`}>
            {text}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export default function JobFilters({ filters, onChange, reset }) {
  function toggleType(type) {
    const nextTypes = filters.types.includes(type)
      ? filters.types.filter(value => value !== type)
      : [...filters.types, type];
    onChange({ ...filters, types: nextTypes });
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-body-base text-text-primary">Filters</span>
        <button onClick={reset} className="text-[12px] text-primary hover:underline">Reset all</button>
      </div>
      <RadioGroup label="Role" options={roles} value={filters.role}
        onChange={role => onChange({ ...filters, role })} />
      <RadioGroup label="Location" options={locations} value={filters.location}
        onChange={location => onChange({ ...filters, location })} />
      <fieldset>
        <legend className={legendClass}>Type</legend>
        <div className="flex flex-wrap gap-2">
          {types.map(type => (
            <button key={type} onClick={() => toggleType(type)} aria-pressed={filters.types.includes(type)}
              className="px-3 py-1 rounded-full text-[12px] font-medium border text-text-secondary border-border-default hover:text-primary aria-pressed:text-primary aria-pressed:bg-accent-light aria-pressed:border-primary">
              {formatType(type)}
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
