import { Link, useNavigate } from 'react-router-dom';
import { cities, jobsUrl } from '../lib/places';
import CityPicture from '../components/jobs/CityPicture';
import Footer from '../components/layout/Footer';

export default function Locations() {
  const navigate = useNavigate();
  return (
    <>
      <div className="hx-wrap hx-locations">
        <div className="hx-locateHead">
          <h1>Explore by location</h1>
          <form onSubmit={event => {
            event.preventDefault();
            const city = event.currentTarget.elements.city.value.trim();
            if (city) navigate(jobsUrl('',city));
          }}>
            <span className="material-symbols-outlined" aria-hidden="true">location_on</span>
            <input required name="city" pattern=".*\S.*" aria-label="City or region" placeholder="Enter any city or region" maxLength={100} />
            <button className="hx-action">Find jobs</button>
          </form>
        </div>
        <div className="hx-grid">
          {cities.map(city => (
            <Link className="hx-city" key={city} to={jobsUrl('',city)}>
              <CityPicture city={city} />
              <span>{city}<span className="material-symbols-outlined" aria-hidden="true">north_east</span></span>
            </Link>
          ))}
        </div>
      </div>
      <Footer />
    </>
  );
}
