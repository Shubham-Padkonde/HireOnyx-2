// Local identifiers keep repeated employers recognizable without remote image requests.
const marks = [
  ['#1d252d', '#acff95', 'M2 21 13 2h4L6 21zm7 0 8-14 6 14h-5l-2-5-3 5Z'],
  ['#f6e696', '#352f10', 'M2 12 12 2l10 10-10 10Zm5 0 5 5 5-5-5-5Z'],
  ['#d2f3e1', '#005848', 'M9 2h6v7h7v6h-7v7H9v-7H2V9h7z'],
  ['#ffcfbe', '#972f18', 'M2 3c6 0 9 3 9 8v10C5 20 2 17 2 12Zm20 0c-6 0-9 3-9 8v10c6-1 9-4 9-9Z'],
  ['#4d46bc', '#fff', 'M2 10 21 2 10 13Zm9 4L22 3l-7 19Z'],
  ['#003c38', '#ffecae', 'M2 12C2 6 6 2 12 2c-1 6-4 9-10 10Zm0 5C9 16 15 10 17 2c2 1 3 2 4 4-2 7-8 13-15 15-2-1-3-2-4-4Zm10 5 10-10c0 6-4 10-10 10Z'],
  ['#dfdbf5', '#453376', 'M4 2h16v5H4Zm0 7h12v5H4Zm0 7h7v5H4Z'],
  ['#af3019', '#ffdcb9', 'M2 2h10v10H2Zm10 10h10v10H12Z'],
];

export default function CompanyMark({ name }) {
  const key = Array.from(String(name || '').trim()).reduce((sum, ch) => (sum * 31 + ch.codePointAt(0)) >>> 0, 0);
  const [background, fill, shape] = marks[key % marks.length];
  return (
    <span aria-hidden="true" className="hx-mark" style={{ background }}>
      <svg viewBox="0 0 24 24" width="67%" fill={fill}><path fillRule="evenodd" d={shape} /></svg>
    </span>
  );
}
