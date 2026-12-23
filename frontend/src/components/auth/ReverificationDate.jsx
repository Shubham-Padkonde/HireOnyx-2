import { formatDateTime } from '../../lib/utils';

// Show the deadline supplied by the server. Only company_verified determines access.
export default function ReverificationDate({ membership, className }) {
  if (membership.review_status !== 'approved' || !membership.reverify_at) return null;
  const date = new Date(membership.reverify_at);
  if (!Number.isFinite(date.getTime())) return null;
  return (
    <p className={className}>Reverification due <time dateTime={membership.reverify_at}>{formatDateTime(membership.reverify_at)}</time></p>
  );
}
