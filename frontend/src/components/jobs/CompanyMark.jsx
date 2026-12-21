// Company initials give each listing a consistent visual anchor without fetching third-party logos.
const colors = ['#f5e4da','#dde6f1','#dfebdc','#eee1f0','#faecbf','#d2eae5'];
export default function CompanyMark({ name }) {
  const words = String(name || '?').trim().split(/\s+/);
  const symbol = words.slice(0,2).map(word => Array.from(word)[0]).join('').toUpperCase();
  const index = (symbol.codePointAt(0) || 0) % colors.length;
  return <span aria-hidden="true" className="hx-mark" style={{ background: colors[index] }}>{symbol}</span>;
}
