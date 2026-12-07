"use client";

import { useId, useMemo, useState } from "react";

import type { Candle, Timeframe } from "@/app/api/candles/route";
import { formatUsd } from "@/lib/assets";

const H = 200;
const PAD_Y = 14;
const SHOWN = 80;
const STEP = 10;

function axisUsd(v: number): string {
  return v >= 1000 ? `$${Math.round(v).toLocaleString("en-US")}` : formatUsd(v);
}

function timeLabel(t: number, tf: Timeframe): string {
  const d = new Date(t * 1000);
  return tf === "6h" || tf === "1d"
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
    : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

/**
 * Apple Stocks-inspired price chart:
 * - Default `"line"` mode renders a crisp, calm smooth area curve with touch-scrubbing crosshair
 *   and zero cluttered right-axis labels colliding with candles.
 * - Optional `"candles"` mode remains available for traders who toggle it.
 */
export function CandleChart({
  candles,
  live,
  tf,
  mode,
  reference = null,
  format = axisUsd,
}: {
  candles: readonly Candle[];
  live: number | null;
  tf: Timeframe;
  mode: "candles" | "line";
  reference?: { value: number; label: string } | null;
  format?: (v: number) => string;
}) {
  const gradId = useId();
  const [hover, setHover] = useState<number | null>(null);
  const view = useMemo(() => candles.slice(-SHOWN), [candles]);

  const { min, max } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const [, , h, l] of view) {
      lo = Math.min(lo, l);
      hi = Math.max(hi, h);
    }
    for (const v of [live, reference?.value]) {
      if (!v) continue;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    return { min: lo, max: hi };
  }, [view, live, reference?.value]);

  if (view.length === 0) {
    return (
      <div className="flex items-center justify-center text-[13px] font-medium text-muted" style={{ height: H + 28 }}>
        Loading chart…
      </div>
    );
  }

  const W = Math.max(1, (view.length - 1) * STEP);
  const mapY = (v: number) => PAD_Y + (1 - (v - min) / (max - min || 1)) * (H - PAD_Y * 2);
  const yPct = (v: number) => (mapY(v) / H) * 100;

  const first = view[0]!;
  const last = view[view.length - 1]!;
  const rising = (live ?? last[4]) >= first[1];
  const toneClass = rising ? "text-long" : "text-short";

  const pts = view.map(([, , , , close], i) => [i * STEP, mapY(close)] as const);
  const lineD = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const areaD = `${lineD} L ${W} ${H} L 0 ${H} Z`;

  const shown = hover !== null ? view[hover] : null;
  const timeIdx = [0.08, 0.5, 0.92].map((f) => Math.floor(f * (view.length - 1)));

  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (view.length - 1));
    setHover(Math.max(0, Math.min(view.length - 1, i)));
  };

  return (
    <div className="px-2">
      {/* Clean inline touch readout above chart (never collides with candles or strike!) */}
      <div className="mb-1 flex h-[20px] items-center justify-between text-[12px] font-medium tabular-nums">
        {shown ? (
          <>
            <span className="text-text">{format(shown[4])}</span>
            <span className="text-muted">
              {new Date(shown[0] * 1000).toLocaleString("en-US", {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
                timeZone: "UTC",
              })}{" "}
              UTC
            </span>
          </>
        ) : (
          <>
            <span className="text-muted">{`Low ${format(min)}`}</span>
            <span className="text-muted">{`High ${format(max)}`}</span>
          </>
        )}
      </div>

      <div className="relative" style={{ height: H }}>
        <svg
          className={`h-full w-full touch-none overflow-visible ${toneClass}`}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          onPointerDown={pick}
          onPointerMove={(e) => (e.buttons > 0 || e.pointerType === "mouse") && pick(e)}
          onPointerUp={() => setHover(null)}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`price ${mode}, ${tf}`}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
              <stop offset="85%" stopColor="currentColor" stopOpacity="0.02" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>

          {reference && (
            <line
              x1={0}
              x2={W}
              y1={mapY(reference.value)}
              y2={mapY(reference.value)}
              stroke="var(--color-muted)"
              strokeOpacity={0.5}
              strokeWidth={1}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
          )}

          {mode === "line" ? (
            <>
              <path d={areaD} fill={`url(#${gradId})`} />
              <path
                d={lineD}
                fill="none"
                stroke="currentColor"
                strokeWidth={2.2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </>
          ) : (
            view.map(([, open, high, low, close], i) => {
              const up = close >= open;
              const x = i * STEP;
              const top = mapY(Math.max(open, close));
              const bottom = mapY(Math.min(open, close));
              return (
                <g key={i} className={up ? "text-long" : "text-short"} opacity={hover === null || hover === i ? 1 : 0.4}>
                  <line x1={x} x2={x} y1={mapY(high)} y2={top} stroke="currentColor" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                  <line x1={x} x2={x} y1={bottom} y2={mapY(low)} stroke="currentColor" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                  <rect
                    x={x - 3}
                    y={top}
                    width={6}
                    height={Math.max(1.5, bottom - top)}
                    fill={up ? "none" : "currentColor"}
                    stroke="currentColor"
                    strokeWidth={1.25}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            })
          )}

          {hover !== null && (
            <line
              x1={hover * STEP}
              x2={hover * STEP}
              y1={0}
              y2={H}
              stroke="var(--color-muted)"
              strokeOpacity={0.6}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>

        {reference && (
          <span
            className="pointer-events-none absolute right-0 -translate-y-1/2 rounded-full bg-surface-2 px-1.25 py-[2px] text-[11px] font-semibold text-text tabular-nums ring-1 ring-border"
            style={{ top: `${Math.min(88, Math.max(12, yPct(reference.value)))}%` }}
          >
            {reference.label}
          </span>
        )}
      </div>

      {/* Minimal UTC timestamps */}
      <div className="mt-1 flex items-center justify-between text-[11px] font-medium text-muted tabular-nums">
        {timeIdx.map((i) => (
          <span key={i}>{timeLabel(view[i]![0], tf)}</span>
        ))}
      </div>
    </div>
  );
}
