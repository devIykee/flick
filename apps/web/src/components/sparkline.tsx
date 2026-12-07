import { useId } from "react";

const WIDTH = 300;
const HEIGHT = 112;
const PAD_TOP = 10;
const PAD_BOTTOM = 10;
const PAD_RIGHT = 8;

/** Converts ordered `[x, y]` points into a smooth cubic Bezier SVG path (Catmull-Rom tension). */
function smoothPath(pts: readonly [number, number][]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0]![0].toFixed(2)} ${pts[0]![1].toFixed(2)}`;
  let d = `M ${pts[0]![0].toFixed(2)} ${pts[0]![1].toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
    const cp1y = p1[1] + (p2[1] - p0[1]) / 6;
    const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
    const cp2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
  }
  return d;
}

/**
 * Apple Stocks-inspired sparkline: smooth Bezier trajectory, soft vertical area gradient fade,
 * semantic colour (emerald up / coral down / ice-blue neutral), optional dashed strike reference
 * line, and a live glowing terminal endpoint dot.
 */
export function Sparkline({
  points,
  reference,
  referenceLabel,
  tone = "neutral",
}: {
  points: readonly number[];
  reference?: number | null;
  referenceLabel?: string | null;
  tone?: "up" | "down" | "neutral";
}) {
  const gradId = useId();
  if (points.length < 2) return <div className="h-full w-full" aria-hidden />;

  const ref = reference ?? null;
  const min = Math.min(...points, ...(ref === null ? [] : [ref]));
  const max = Math.max(...points, ...(ref === null ? [] : [ref]));
  const span = max - min || 1;
  const plotW = WIDTH - PAD_RIGHT;
  const plotH = HEIGHT - PAD_TOP - PAD_BOTTOM;

  const mapY = (v: number) => PAD_TOP + (1 - (v - min) / span) * plotH;
  const coords: [number, number][] = points.map((p, i) => [(i / (points.length - 1)) * plotW, mapY(p)]);
  const lineD = smoothPath(coords);
  const last = coords[coords.length - 1]!;
  const areaD = `${lineD} L ${last[0].toFixed(2)} ${HEIGHT} L 0 ${HEIGHT} Z`;
  const refY = ref !== null ? mapY(ref) : null;

  const strokeColor = tone === "up" ? "#30D158" : tone === "down" ? "#FF453A" : "#A5C4FF";

  return (
    <div className="relative h-full w-full" aria-hidden>
      <svg className="h-full w-full overflow-visible" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.26" />
            <stop offset="85%" stopColor={strokeColor} stopOpacity="0.03" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
          </linearGradient>
        </defs>
        {refY !== null && (
          <line
            x1={0}
            x2={WIDTH}
            y1={refY}
            y2={refY}
            stroke="rgb(255 255 255 / 0.32)"
            strokeWidth={1}
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
          />
        )}
        <path d={areaD} fill={`url(#${gradId})`} />
        <path
          d={lineD}
          fill="none"
          stroke={strokeColor}
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {/* Live terminal beacon positioned via percentage so it stays a true circle despite preserveAspectRatio="none". */}
      <span
        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          left: `${(last[0] / WIDTH) * 100}%`,
          top: `${(last[1] / HEIGHT) * 100}%`,
          width: 8,
          height: 8,
          backgroundColor: strokeColor,
          boxShadow: `0 0 0 4px ${strokeColor}33`,
        }}
      />
      {refY !== null && referenceLabel && (
        <span
          className="pointer-events-none absolute right-0 -translate-y-1/2 rounded-full bg-black/60 px-1 py-[1px] text-[11px] font-semibold text-white/85 tabular-nums backdrop-blur-sm"
          style={{ top: `${Math.min(88, Math.max(12, (refY / HEIGHT) * 100))}%` }}
        >
          {referenceLabel}
        </span>
      )}
    </div>
  );
}
