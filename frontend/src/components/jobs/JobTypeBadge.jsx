import { formatType } from '../../lib/utils';

export default function JobTypeBadge({ type }) {
  return (
    <span className="px-2 py-0.5 text-[.75rem] font-medium border border-border-default text-text-secondary rounded">
      {formatType(type)}
    </span>
  );
}
