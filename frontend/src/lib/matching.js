// The list API accepts at most 50 IDs. Only score the visible page.
export const PAGE_SIZE = 10;
export const MAX_RESUME = 30_000;
export const MAX_COVER = 5_000;

export function fileError(file) {
  if (file.type !== 'application/pdf') return 'Choose a PDF document.';
  if (file.size === 0) return 'This PDF is empty.';
  if (file.size > 5 * 1024 * 1024) return 'This PDF exceeds the 5 MB limit.';
  return '';
}

export function matchLabel(match) {
  const score = match?.matchScore;
  if (!Number.isInteger(score) || score < 0 || score > 100) return 'Match unavailable';
  return `${match.aiAvailable === true ? 'AI + keyword match' : 'Keyword match'} · ${score}%`;
}
