const dateInIndia = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', hour12: false, timeZone: 'Asia/Kolkata',
});

// Show the deadline supplied by the server. Only company_verified determines access.
export default function ReverificationDate({ membership, className }) {
  if (membership.review_status !== 'approved' || !membership.reverify_at) return null;
  const date = new Date(membership.reverify_at);
  if (!Number.isFinite(date.getTime())) return null;
  return (
    <p className={className}>Reverification due <time dateTime={membership.reverify_at}>{dateInIndia.format(date)} IST</time></p>
  );
}
