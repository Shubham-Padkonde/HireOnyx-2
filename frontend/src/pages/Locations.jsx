import { useNavigate } from 'react-router-dom';
import { cities, jobsUrl } from '../lib/places';
import PlaceLink from '../components/jobs/PlaceLink';
import Footer from '../components/layout/Footer';

export default function Locations() {
  const navigate = useNavigate();
  return (
    <>
      <div className="hx-wrap hx-locations">
        <div className="hx-locateHead">
          <h1>Explore by location</h1>
          <form role="search" aria-label="Search locations" onSubmit={event => {
            event.preventDefault();
            const city = event.currentTarget.elements.city.value.trim();
            if (city) navigate(jobsUrl('',city));
          }}>
            <span className="material-symbols-outlined" aria-hidden="true">location_on</span>
            <input required type="search" name="city" list="places" pattern=".*\S.*" aria-label="City or region" placeholder="Any city or region" maxLength={100} />
            <datalist id="places">{cities.map(city => <option key={city} value={city} />)}</datalist>
            <button type="submit" className="hx-action">Find jobs</button>
          </form>
        </div>
        <div className="hx-grid">
          {cities.map(city => <PlaceLink city={city} key={city} />)}
        </div>
      </div>
      <Footer />
    </>
  );
}
