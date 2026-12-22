import { useId } from 'react';
import { Link } from 'react-router-dom';
import { jobsUrl } from '../../lib/places';
import CityPicture from './CityPicture';

export default function PlaceLink({ city, count }) {
  const description = useId();
  const known = Number.isSafeInteger(count) && count >= 0;
  return (
    <Link className="hx-city" to={jobsUrl('', city)} aria-label={city}
      aria-describedby={known ? description : undefined}>
      <CityPicture city={city} />
      <span className="hx-caption">
        {city}
        <span aria-hidden="true" className="material-symbols-outlined">arrow_forward</span>
      </span>
      {known && (
        <span id={description} className="hx-city-count">
          {count ? count.toLocaleString('en-IN') + (count === 1 ? ' open role' : ' open roles') : 'No open roles yet'}
        </span>
      )}
    </Link>
  );
}
