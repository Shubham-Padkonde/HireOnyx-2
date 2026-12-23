// One calendar for public listings, applications, reviewer decisions and company deadlines.
// Keep server timestamps intact. Durations and session expiry still use elapsed time.
const india = options => new Intl.DateTimeFormat('en-IN', { ...options, timeZone: 'Asia/Kolkata' });
const day = india({ day: 'numeric', month: 'short', year: 'numeric' });
const weekday = india({ weekday: 'short' });
const clock = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
const minute = india(clock);
const second = india({ ...clock, second: '2-digit' });
const calendarDate = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value) {
  if (value == null || value === '') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function formatDate(value) {
  const date = validDate(value);
  return date ? day.format(date) : '—';
}

export function formatWeekday(value) {
  const date = validDate(value);
  return date ? weekday.format(date) : '—';
}

export function formatTime(value, { seconds = false } = {}) {
  const date = validDate(value);
  if (!date || calendarDate.test(value)) return '—';
  return (seconds ? second : minute).format(date) + ' IST';
}

export function formatDateTime(value, options) {
  // A date without a clock (e.g. a legacy record) has no time to infer.
  const time = formatTime(value, options);
  return time === '—' ? formatDate(value) : formatDate(value) + ', ' + time;
}

export function daysAgo(value, now = Date.now()) {
  const date = validDate(value);
  if (!date) return '—';
  if (calendarDate.test(value)) return formatDate(date);
  const minutes = Math.floor((now - date.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return '1 day ago';
  if (days < 30) return `${days} days ago`;
  return formatDate(date);
}

export function formatSalary(min, max) {
  if (min == null && max == null) return null;
  const fmt = n => '₹' + Number(n).toLocaleString('en-IN');
  if (min != null && max != null) return `${fmt(min)} – ${fmt(max)} per month`;
  if (min != null) return `From ${fmt(min)} per month`;
  return `Up to ${fmt(max)} per month`;
}

// Keep a separate type when it adds information (Pune + Remote or
// Remote + Full-time). Do not repeat a location that already says Remote.
export function formatType(type = '', location) {
  if (type === 'remote' && location?.trim().toLowerCase() === 'remote') return '';
  return type.split('-').map((w, i) =>
    i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w
  ).join('-');
}
