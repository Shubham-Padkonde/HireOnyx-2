import { Link } from 'react-router-dom';

export default function Footer() {
  return (
    <footer className="border-t border-border-default bg-surface-card">
      <div className="max-w-6xl mx-auto flex justify-between gap-4 px-5 py-7 text-body-sm text-text-secondary">
        <span>HireOnyx · Demo</span>
        <Link to="/privacy" className="underline underline-offset-2 hover:text-primary">How data is used</Link>
      </div>
    </footer>
  );
}
