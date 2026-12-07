"use client";

import { useMemo, useState } from "react";

import type { Candle, Timeframe } from "@/app/api/candles/route";
import { formatUsd } from "@/lib/assets";

const H = 250;
const PAD_Y = 12;
/** Right gutter for the price axis and the live price tag, in px. */
const GUTTER = 82;

/** Axis and tag labels: whole dollars from $1,000 up, so four- and five-digit prices fit the gutter. */
function axisUsd(v: number): string {
  return v >= 1000 ? `$${Math.round(v).toLocaleString("en-US")}` : formatUsd(v);
}
const SHOWN = 80;
const STEP = 10;

/** Round tick spacing (1, 2, 2.5 or 5 × 10^n) giving about `count` lines across `range`. */
function tickStep(range: number, count: number): number {
  const raw = range / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 2.25 ? 2 : n < 3.5 ? 2.5 : n < 7.5 ? 5 : 10) * mag;
}

function timeLabel(t: number, tf: Timeframe): string {
  const d = new Date(t * 1000);
  return tf === "6h" || tf === "1d"
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
    : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

/**
 * Price chart for the market view: candlesticks (rising hollow, falling filled, so direction reads
 * without colour) or a close-price line, with a price axis and gridlines on the right, time labels
 * (UTC) below, and the live price as a dashed line with a tag in the gutter (axis labels under the
 * tag are hidden). Touching or hovering shows one candle's open / high / low / close over the chart.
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
  /** A level to mark, such as a prediction's strike: a dashed accent line with its label. */
  reference?: { value: number; label: string } | null;
  /** Axis, tag and readout format; dollars by default, percent for probability charts. */
  format?: (v: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const view = useMemo(() => candles.slice(-SHOWN), [candles]);
  const { min, max, ticks } = useMemo(() => {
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
    const step = tickStep(hi - lo || hi * 0.01 || 1, 4);
    const out: number[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
    return { min: lo, max: hi, ticks: out };
  }, [view, live, reference?.value]);

  if (view.length === 0) {
    return <div className="flex items-center justify-center text-body text-muted" style={{ height: H + 40 }}>loading chart…</div>;
  }

  const W = view.length * STEP;
  const yFrac = (v: number) => (PAD_Y + (1 - (v - min) / (max - min || 1)) * (H - PAD_Y * 2)) / H;
  const y = (v: number) => yFrac(v) * H;
  const shown = view[hover ?? view.length - 1]!;
  const [t, o, h, l, c] = shown;
  const change = (c - o) / o;
  const first = view[0]!;
  const rising = (live ?? view[view.length - 1]![4]) >= first[1];
  const timeIdx = [0.12, 0.38, 0.64, 0.9].map((f) => Math.floor(f * (view.length - 1)));

  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(((e.clientX - r.left) / r.width) * view.length);
    setHover(Math.max(0, Math.min(view.length - 1, i)));
  };

  return (
    <div>
      <div className="relative" style={{ height: H }}>
        {/* One candle's numbers while touching, over the chart's top-left, so the chart never shifts */}
        {hover !== null && (
          <div className="pointer-events-none absolute top-0 left-2 z-10 rounded-[8px] border border-border bg-surface px-1 py-0.5 text-label text-muted tabular-nums">
            <p>{`${new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" })} UTC`}</p>
            <p>
              {`o ${format(o)} h ${format(h)} l ${format(l)} c ${format(c)} `}
              <span className={change >= 0 ? "text-long" : "text-short"}>{`${change >= 0 ? "+" : ""}${(change * 100).toFixed(2)}%`}</span>
            </p>
          </div>
        )}
        {/* Gridlines and price axis */}
        {ticks.filter((v) => !live || Math.abs(y(v) - y(live)) > 22).map((v) => (
          <div key={v} className="pointer-events-none absolute inset-x-0 flex items-center" style={{ top: `${yFrac(v) * 100}%` }}>
            <div className="h-px flex-1 bg-border" />
            <span className="w-[82px] shrink-0 -translate-y-1/2 pr-1.5 text-right text-[11px] font-medium text-muted tabular-nums">
              {format(v)}
            </span>
          </div>
        ))}

        <svg
          className="absolute inset-y-0 left-0 touch-none"
          style={{ width: `calc(100% - ${GUTTER}px)`, height: H }}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          onPointerDown={pick}
          onPointerMove={(e) => (e.buttons > 0 || e.pointerType === "mouse") && pick(e)}
          onPointerUp={() => setHover(null)}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`price ${mode === "line" ? "line" : "candles"}, ${tf}`}
        >
          {mode === "line" ? (
            <polyline
              className={rising ? "text-long" : "text-short"}
              points={view.map(([, , , , close], i) => `${i * STEP + STEP / 2},${y(close)}`).join(" ")}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.75}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : (
            view.map(([, open, high, low, close], i) => {
              const up = close >= open;
              const x = i * STEP + STEP / 2;
              const top = y(Math.max(open, close));
              const bottom = y(Math.min(open, close));
              return (
                <g key={i} className={up ? "text-long" : "text-short"} opacity={hover === null || hover === i ? 1 : 0.45}>
                  {/* The wick stops at the body so a hollow (rising) body stays empty. */}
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
            })
          )}
          {hover !== null && (
            <line
              x1={hover * STEP + STEP / 2}
              x2={hover * STEP + STEP / 2}
              y1={0}
              y2={H}
              className="text-muted"
              stroke="currentColor"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>

        {/* Live price: dashed line across the plot and a tag in the gutter */}
        {live && (
          <div className="pointer-events-none absolute inset-x-0 flex items-center" style={{ top: `${yFrac(live) * 100}%` }}>
            <div className={`flex-1 border-t border-dashed ${rising ? "border-long" : "border-short"}`} />
            <span
              className={`mr-1 w-[76px] shrink-0 -translate-y-1/2 rounded-full py-[2px] px-1 text-center text-[11px] font-semibold text-white tabular-nums ${
                rising ? "bg-long" : "bg-short"
              }`}
            >
              {format(live)}
            </span>
          </div>
        )}
        {reference && (
          <div className="pointer-events-none absolute inset-x-0 flex items-center" style={{ top: `${yFrac(reference.value) * 100}%` }}>
            <span className="absolute left-2 -translate-y-full rounded-[6px] bg-accent/20 px-0.5 text-label font-semibold text-accent">
              {reference.label}
            </span>
            <div className="flex-1 border-t-2 border-dashed border-accent" style={{ marginRight: GUTTER }} />
          </div>
        )}
      </div>

      {/* Time axis (UTC) */}
      <div className="relative mt-1 h-2.5 text-label text-muted tabular-nums" style={{ marginRight: GUTTER }}>
        {timeIdx.map((i) => (
          <span key={i} className="absolute -translate-x-1/2" style={{ left: `${((i + 0.5) / view.length) * 100}%` }}>
            {timeLabel(view[i]![0], tf)}
          </span>
        ))}
      </div>
    </div>
  );
}
