const HEIGHT = 120;
const INSET = 2;

/**
 * One line, no axes, no labels. Drawn in a 100-unit-wide box stretched to the card width;
 * `non-scaling-stroke` keeps the 1.5px stroke from distorting with the stretch. An optional
 * `reference` (a prediction's strike) is a dashed muted line, and the scale always includes it,
 * so the gap between price and strike reads at a glance.
 */
export function Sparkline({ points, reference }: { points: readonly number[]; reference?: number | null }) {
  if (points.length < 2) return <div className="h-full w-full" aria-hidden />;
  const ref = reference ?? null;
  const min = Math.min(...points, ...(ref === null ? [] : [ref]));
  const max = Math.max(...points, ...(ref === null ? [] : [ref]));
  const span = max - min || 1;
  const d = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * 100;
      const y = INSET + (1 - (p - min) / span) * (HEIGHT - INSET * 2);
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");

  return (
    <svg className="h-full w-full text-text" viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" aria-hidden>
      {ref !== null && (
        <line
          x1={0}
          x2={100}
          y1={INSET + (1 - (ref - min) / span) * (HEIGHT - INSET * 2)}
          y2={INSET + (1 - (ref - min) / span) * (HEIGHT - INSET * 2)}
          className="text-muted"
          stroke="currentColor"
          strokeWidth={1}
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
        />
      )}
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
