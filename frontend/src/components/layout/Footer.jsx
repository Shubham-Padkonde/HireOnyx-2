import { Link } from 'react-router-dom';
import Brand from './Brand';

export default function Footer() {
  return (
    <footer className="hx-footer">
      <div className="hx-wrap">
        <Link to="/"><Brand /></Link>
        <span>{import.meta.env.VITE_STAGING_ACCESS === 'true'
          ? 'Invited testers only · Use fictional details.'
          : 'Never pay to apply for a job.'}</span>
        <Link to="/privacy">How data is used</Link>
      </div>
    </footer>
  );
}
