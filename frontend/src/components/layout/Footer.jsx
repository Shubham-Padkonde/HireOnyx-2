import { Link } from 'react-router-dom';
import Brand from './Brand';

export default function Footer() {
  return (
    <footer className="hx-footer">
      <div className="hx-wrap">
        <Link to="/"><Brand /></Link>
        <span>Demo only · Use a test inbox and fictional data.</span>
        <Link to="/privacy">How data is used</Link>
      </div>
    </footer>
  );
}
