export default function LoadingCards() {
  return (
    <div className="summit-grid" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => (
        <div className="summit-card summit-loading" key={index}>
          <span /><span /><span /><span />
        </div>
      ))}
    </div>
  );
}
