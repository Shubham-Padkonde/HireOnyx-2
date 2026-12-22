import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { cities, jobsUrl } from '../lib/places';
import Footer from '../components/layout/Footer';
import JobCard from '../components/jobs/JobCard';
import PlaceLink from '../components/jobs/PlaceLink';
import HiringGuide from '../components/jobs/HiringGuide';

function JobSearch() {
  const navigate = useNavigate();
  return (
    <form className="hx-search" role="search" aria-label="Search jobs" onSubmit={e => {
      e.preventDefault();
      const { query, city } = e.currentTarget.elements;
      navigate(jobsUrl(query.value, city.value));
    }}>
      <label>
        <span>Job title, skill or company</span>
        <input name="query" type="search" placeholder="e.g. Product designer" maxLength={160} />
      </label>
      <label>
        <span>Location</span>
        <input name="city" list="places" placeholder="City or remote" maxLength={100} />
      </label>
      <datalist id="places">{cities.map(city => <option key={city} value={city} />)}</datalist>
      <button type="submit">Find jobs <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></button>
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
    // CSS scroll snapping stops at a whole city, even after resizing or zooming.
    el.scrollBy({ left: el.clientWidth * direction, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  return (
    <section className="hx-places" aria-labelledby="cities-title">
      <div className="hx-sectionHead">
        <h2 id="cities-title">By location</h2>
        <Link to="/locations">All locations <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></Link>
        <div className="hx-railActions">
          <button type="button" aria-label="Previous locations" aria-controls="cities" disabled={edges.start} onClick={() => move(-1)}>
            <span aria-hidden="true" className="material-symbols-outlined">arrow_back</span>
          </button>
          <button type="button" aria-label="More locations" aria-controls="cities" disabled={edges.end} onClick={() => move(1)}>
            <span aria-hidden="true" className="material-symbols-outlined">arrow_forward</span>
          </button>
        </div>
      </div>
      <div ref={rail} id="cities" className="hx-rail">
        {cities.map(city => <PlaceLink city={city} key={city} />)}
      </div>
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
    <section className="hx-open" aria-labelledby="latest-title">
      <div className="hx-sectionHead">
        <h2 id="latest-title">Latest jobs</h2>
        {failed ? (
          <p role="alert">Jobs could not be loaded.{' '}
            <button type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Try again</button>
          </p>
        ) : !jobs?.length && (
          <p role="status">{jobs ? 'No open listings yet. New jobs appear after review.' : 'Loading jobs…'}</p>
        )}
        <Link to="/jobs">All jobs <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></Link>
      </div>
      {jobs?.map(job => <JobCard key={job.id} job={job} />)}
    </section>
  );
}

export default function Home() {
  return (
    <>
      <section className="hx-campaign">
        <img src="/images/stride.webp" width="1550" height="775" fetchPriority="high" alt="" />
        <div className="hx-wrap">
          <h1>Find work<br />across India<span aria-hidden="true">.</span></h1>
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
