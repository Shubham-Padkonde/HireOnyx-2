import { matchLabel } from '../../lib/matching';

export default function MatchBadge({ match, loading }) {
  if (loading) return <span className="text-[12px] text-text-secondary">Matching…</span>;
  const label = matchLabel(match);
  return (
    <span className="inline-flex rounded-lg bg-surface-container-low px-2 py-1 text-[12px] font-medium text-text-primary">
      {label}
    </span>
  );
}
