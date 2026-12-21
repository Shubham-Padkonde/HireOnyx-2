export function formatDate(dateStr) {
  if (!dateStr) return '—';
  const date = new Date(dateStr);
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function daysAgo(dateStr) {
  if (!dateStr) return '—';
  const diff = Date.now() - new Date(dateStr).getTime();
  const minutes = Math.floor(diff / (1000 * 60));
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const months = Math.floor(days / 30);

  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days === 1) return '1 day ago';
  if (days < 30) return `${days} days ago`;
  if (months === 1) return '1 month ago';
  return `${months} months ago`;
}

export function formatSalary(min, max) {
  if (min == null && max == null) return null;
  const fmt = n => '₹' + Number(n).toLocaleString('en-IN');
  if (min != null && max != null) return `${fmt(min)} – ${fmt(max)} per month`;
  if (min != null) return `From ${fmt(min)} per month`;
  return `Up to ${fmt(max)} per month`;
}

// Capitalise job type for display: "full-time" → "Full-time"
export function formatType(type = '') {
  return type.split('-').map((w, i) =>
    i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w
  ).join('-');
}
