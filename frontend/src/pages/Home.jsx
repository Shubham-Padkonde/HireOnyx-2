import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { cities, jobsUrl } from '../lib/places';
import Footer from '../components/layout/Footer';
import JobCard from '../components/jobs/JobCard';
import CityPicture from '../components/jobs/CityPicture';
import HiringGuide from '../components/jobs/HiringGuide';

function JobSearch() {
  const navigate = useNavigate();
  return (
    <form className="hx-search" role="search" onSubmit={e => {
      e.preventDefault();
      const { query, city } = e.currentTarget.elements;
      navigate(jobsUrl(query.value, city.value));
    }}>
      <label>
        <span className="material-symbols-outlined" aria-hidden="true">search</span>
        <input name="query" type="search" aria-label="Job title, skill or company" placeholder="Job title, skill or company" maxLength={160} />
      </label>
      <label>
        <span className="material-symbols-outlined" aria-hidden="true">location_on</span>
        <input name="city" list="places" aria-label="Location" placeholder="Any location" maxLength={100} />
        <datalist id="places">{cities.map(city => <option key={city}>{city}</option>)}</datalist>
      </label>
      <button>Find jobs <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></button>
    </form>
  );
}

function Destinations() {
  const rail = useRef(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  useEffect(() => {
    const el = rail.current;
    function check() {
      const start = el.scrollLeft < 2;
      const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
      setEdges(old => old.start === start && old.end === end ? old : { start, end });
    }
    el.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    check();
    return () => {
      el.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  }, []);
  function move(direction) {
    const el = rail.current;
    const stride = el.children[1].offsetLeft - el.children[0].offsetLeft || el.children[2].offsetLeft - el.children[0].offsetLeft;
    const step = Math.max(1, Math.round(el.clientWidth / stride));
    el.scrollBy({ left: step * stride * direction, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  return (
    <section className="hx-places" aria-labelledby="cities-title">
      <div className="hx-sectionHead">
        <h2 id="cities-title">By location</h2>
        <div className="hx-railActions">

          <button type="button" aria-label="Previous locations" disabled={edges.start} onClick={() => move(-1)}>
            <span aria-hidden="true" className="material-symbols-outlined">arrow_back</span>
          </button>
          <button type="button" aria-label="More locations" disabled={edges.end} onClick={() => move(1)}>
            <span aria-hidden="true" className="material-symbols-outlined">arrow_forward</span>
          </button>
        </div>
      </div>
      <div ref={rail} className="hx-rail">
        {cities.map(city => (
          <Link className="hx-city" key={city} to={jobsUrl('',city)}>
            <CityPicture city={city} />
            <span>{city}<span aria-hidden="true" className="material-symbols-outlined">north_east</span></span>
          </Link>
        ))}
      </div>
      <Link to="/locations" className="hx-allPlaces">All locations <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></Link>
    </section>
  );
}

function Openings() {
  const [jobs, setJobs] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.jobs.list({ limit: 6 },controller.signal)
      .then(result => { if (!controller.signal.aborted) setJobs(result.jobs); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);

  return (
    <section className="hx-open">
      <div className="hx-sectionHead">
        <h2>Latest jobs</h2>
        <Link to="/jobs">All jobs <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></Link>
      </div>
      {failed ? (
        <p role="alert">Jobs could not be loaded.{' '}
          <button className="underline" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Try again</button>
        </p>
      ) : !jobs?.length ? (
        <p role="status">{jobs ? 'No open listings yet. New jobs appear after review.' : 'Loading jobs…'}</p>
      ) : jobs.map(job => <JobCard key={job.id} job={job} />)}
    </section>
  );
}

export default function Home() {
  return (
    <>
      <section className="hx-campaign">
        <img src="/images/stride.webp" width="1550" height="775" fetchPriority="high" alt="" />
        <div className="hx-wrap">
          <h1>Find your<br />next <em>role</em><span>.</span></h1>
          <p>Explore jobs and internships across India.</p>
          <JobSearch />
          <nav aria-label="Quick searches" className="hx-suggestions">
            <Link to="/jobs?role=engineer">Engineering</Link>
            <Link to="/jobs?role=design">Design</Link>
            <Link to="/jobs?type=internship">Internships</Link>
            <Link to="/jobs?location=Remote">Remote</Link>
          </nav>
        </div>
      </section>
      <div className="hx-edition hx-wrap">
        <Openings />
        <Destinations />
      </div>
      <HiringGuide />
      <Footer />
    </>
  );
}
