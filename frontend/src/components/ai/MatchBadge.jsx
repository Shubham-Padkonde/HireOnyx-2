import { matchLabel } from '../../lib/matching';
import '../../styles/application.css';

export default function MatchBadge({ match, loading }) {
  const label = loading ? 'Matching…' : matchLabel(match);
  return <span className="ap-match">{label}</span>;
}
