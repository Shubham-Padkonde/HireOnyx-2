import { Link } from 'react-router-dom';
import { jobsUrl } from '../../lib/places';
import CityPicture from './CityPicture';

export default function PlaceLink({ city }) {
  return (
    <Link className="hx-city" to={jobsUrl('', city)}>
      <CityPicture city={city} />
      <span className="hx-caption">
        {city}
        <span aria-hidden="true" className="material-symbols-outlined">arrow_forward</span>
      </span>
    </Link>
  );
}
