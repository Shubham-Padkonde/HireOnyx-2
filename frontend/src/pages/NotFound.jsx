import { Link } from 'react-router-dom';
import '../styles/auth.css';

export default function NotFound() {
  return (
    <section className="auth-missing" aria-labelledby="missing-heading">
      <p>404</p>
      <h1 className="auth-title" id="missing-heading">Page not found</h1>
      <p className="auth-description">The link may be incomplete or the page may have moved.</p>
      <div>
        <Link to="/jobs" className="auth-primary">Browse jobs</Link>
        <Link to="/" className="auth-secondary">Back to HireOnyx</Link>
      </div>
    </section>
  );
}
