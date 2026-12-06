const HEIGHT = 120;
const INSET = 2;

/**
 * One line, no axes, no labels. Drawn in a 100-unit-wide box stretched to the card width;
 * `non-scaling-stroke` keeps the 1.5px stroke from distorting with the stretch.
 */
export function Sparkline({ points }: { points: readonly number[] }) {
  if (points.length < 2) return <div className="h-15" aria-hidden />;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const d = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * 100;
      const y = INSET + (1 - (p - min) / span) * (HEIGHT - INSET * 2);
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");

  return (
    <svg className="h-15 w-full text-text" viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" aria-hidden>
      <polyline
        points={d}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
