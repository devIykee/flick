"use client";

import { useMemo, useState } from "react";

import type { Candle } from "@/app/api/candles/route";
import { formatUsd } from "@/lib/assets";

const H = 220;
const PAD_Y = 8;

/**
 * Candlesticks drawn in SVG: green body when close >= open, red otherwise, wick from low to high,
 * and a dashed line at the live price. Touch or hover a candle to read its open / high / low /
 * close; lifting the finger returns to the latest candle. No axes, only the high / low of the
 * window and the live price as labels, so the shape stays the point.
 */
export function CandleChart({ candles, live }: { candles: readonly Candle[]; live: number | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const view = candles.slice(-60);
  const { min, max } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const [, , h, l] of view) {
      lo = Math.min(lo, l);
      hi = Math.max(hi, h);
    }
    if (live) {
      lo = Math.min(lo, live);
      hi = Math.max(hi, live);
    }
    return { min: lo, max: hi };
  }, [view, live]);
  if (view.length === 0) return <div className="flex h-[220px] items-center justify-center text-body text-muted">loading chart…</div>;

  const W = view.length * 10;
  const y = (v: number) => PAD_Y + (1 - (v - min) / (max - min || 1)) * (H - PAD_Y * 2);
  const shown = view[hover ?? view.length - 1]!;
  const [t, o, h, l, c] = shown;
  const change = (c - o) / o;

  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(((e.clientX - r.left) / r.width) * view.length);
    setHover(Math.max(0, Math.min(view.length - 1, i)));
  };

  return (
    <div>
      <div className="flex h-2.5 items-baseline justify-between gap-1 text-label text-muted tabular-nums">
        <span>{new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" })} UTC</span>
        <span>
          {`o ${formatUsd(o)} h ${formatUsd(h)} l ${formatUsd(l)} c ${formatUsd(c)} `}
          <span className={change >= 0 ? "text-long" : "text-short"}>{`${change >= 0 ? "+" : ""}${(change * 100).toFixed(2)}%`}</span>
        </span>
      </div>
      <div className="relative mt-1">
        <svg
          className="h-[220px] w-full touch-none"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          onPointerDown={pick}
          onPointerMove={(e) => (e.buttons > 0 || e.pointerType === "mouse") && pick(e)}
          onPointerUp={() => setHover(null)}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label="price candles"
        >
          {view.map(([, open, high, low, close], i) => {
            const up = close >= open;
            const x = i * 10 + 5;
            const top = y(Math.max(open, close));
            const bottom = y(Math.min(open, close));
            return (
              <g key={i} className={up ? "text-long" : "text-short"} opacity={hover === null || hover === i ? 1 : 0.45}>
                {/* Rising candles are hollow and falling ones filled, so direction reads without
                    colour (WCAG 1.4.1). The wick stops at the body so a hollow body stays empty. */}
                <line x1={x} x2={x} y1={y(high)} y2={top} stroke="currentColor" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                <line x1={x} x2={x} y1={bottom} y2={y(low)} stroke="currentColor" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                <rect
                  x={x - 3.2}
                  y={top}
                  width={6.4}
                  height={Math.max(1, bottom - top)}
                  fill={up ? "none" : "currentColor"}
                  stroke="currentColor"
                  strokeWidth={1.25}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
          {live && (
            <line
              x1={0}
              x2={W}
              y1={y(live)}
              y2={y(live)}
              className="text-muted"
              stroke="currentColor"
              strokeDasharray="4 4"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <span className="pointer-events-none absolute top-0 right-0 text-label text-muted tabular-nums">{formatUsd(max)}</span>
        <span className="pointer-events-none absolute right-0 bottom-0 text-label text-muted tabular-nums">{formatUsd(min)}</span>
      </div>
    </div>
  );
}
