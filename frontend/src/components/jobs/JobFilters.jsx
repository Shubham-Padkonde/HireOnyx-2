import { useId } from 'react';
import { formatType } from '../../lib/utils';
import { cities, knownPlace } from '../../lib/places';

const roles = [
  ['', 'All roles'], ['engineer', 'Engineering'], ['design', 'Design'],
  ['product', 'Product'], ['data', 'Data & ML'],
];
const types = ['full-time', 'part-time', 'remote', 'contract', 'internship'];

function RadioGroup({ label, options, value, onChange }) {
  const name = useId();
  return (
    <fieldset>
      <legend>{label}</legend>
      {options.map(([key, text]) => (
        <label key={key}>
          <input type="radio" name={name} value={key} checked={value === key} onChange={() => onChange(key)} />
          <span>{text}</span>
        </label>
      ))}
    </fieldset>
  );
}

export default function JobFilters({ filters, onChange, reset, active }) {
  const city = knownPlace(filters.location);
  const normalize = text => text === 'Bengaluru' ? 'bangalore' : text.toLowerCase();
  const locations = [['','All locations'], ...['Remote', ...cities.slice(0,-1)].map(text =>
    [normalize(text), text === 'Bengaluru' ? 'Bangalore' : text])];
  if (filters.location && !city) locations.push([filters.location,filters.location]);

  function toggleType(type) {
    const nextTypes = filters.types.includes(type)
      ? filters.types.filter(value => value !== type)
      : [...filters.types, type];
    onChange({ ...filters, types: nextTypes });
  }

  return (
    <div className="hx-filters">
      <div><h2>Filters</h2><button disabled={!active} onClick={reset}>Reset all</button></div>
      <RadioGroup label="Role" options={roles} value={filters.role}
        onChange={role => onChange({ ...filters, role })} />
      <fieldset>
        <legend>Job type</legend>
        {types.map(type => (
          <label key={type}>
            <input type="checkbox" onChange={() => toggleType(type)} checked={filters.types.includes(type)} />
            <span>{formatType(type)}</span>
          </label>
        ))}
      </fieldset>
      <RadioGroup label="Location" options={locations} value={city ? normalize(city) : filters.location}
        onChange={location => onChange({ ...filters, location })} />
    </div>
  );
}
