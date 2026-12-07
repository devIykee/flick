"use client";

import { computeUnrealizedPnl1e6, USDC_PRECISION, type PythPriceSnapshot } from "@flick/sdk";
import NumberFlow, { type Format } from "@number-flow/react";
import Image from "next/image";
import { useEffect, useState } from "react";

import { formatUsd } from "@/lib/assets";
import type { SinceSeen } from "@/lib/feed-order";
import type { ExternalInfo, FeedCard as FeedCardData } from "@/lib/feed-types";
import type { VenueQuote } from "@/lib/venues";
import { priceFormat, sizeLabel } from "@/lib/format";
import type { PositionItem } from "@/lib/prediction-positions";

import { BigNumber } from "./big-number";
import { EventMedia, WatchLine } from "./event-media";
import { Pressable } from "./pressable";
import { SentimentBar } from "./sentiment-bar";
import { Sparkline } from "./sparkline";

const PERCENT_0: Format = { style: "percent", maximumFractionDigits: 0 };
const CHANGE: Format = {
  style: "percent",
  signDisplay: "always",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
};
/** |24h move| that earns the "moving" chip. */
const MOVING = 0.05;
/** Hours left that earn the "closing soon" chip. */
const CLOSING_SOON_H = 3;

/** "polymarket 62% · world 60%": other venues' prices for the same question. */
function venueLine(venues: readonly VenueQuote[]): string {
  return venues.map((v) => `${v.venue} ${Math.round(v.yes * 100)}%`).join(" · ");
}

/** The source's picture for a real-world question, under a scrim, with where it comes from. */
function ExternalMedia({ external }: { external: ExternalInfo }) {
  return (
    <div className="relative h-21 min-h-10 w-full shrink overflow-hidden rounded-[16px] border border-border bg-bg">
      {external.image && <Image src={external.image} alt="" fill sizes="400px" className="object-cover opacity-80" unoptimized />}
      <div className="absolute inset-0 bg-scrim/35" aria-hidden />
      <span className="absolute bottom-1 left-1 rounded-full bg-scrim/60 px-1 text-label font-medium text-on-media">
        {/* Panta's terms require exactly "Powered by Panta" next to its data. */}
        {external.source === "panta" ? "Powered by Panta" : `via ${external.source}`}
      </span>
    </div>
  );
}

/** Re-renders every second while mounted, for countdowns. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** `3d 4h`, `14h 32m`, `32m 05s`. */
function countdown(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
}

/** `4m ago`, `2h ago`, `3d ago`. */
function agoShort(secs: number): string {
  return secs < 3600 ? `${Math.max(1, Math.round(secs / 60))}m` : secs < 86_400 ? `${Math.round(secs / 3600)}h` : `${Math.round(secs / 86_400)}d`;
}

function sinceLabel(card: FeedCardData, since: SinceSeen | null): string | null {
  if (!since || since.agoSecs < 60) return null;
  const d =
    card.kind === "perp"
      ? `${since.delta >= 0 ? "+" : "−"}${(Math.abs(since.delta) * 100).toFixed(2)}%`
      : `${since.delta >= 0 ? "+" : "−"}${Math.abs(since.delta).toFixed(0)} pts`;
  return `${d} since you looked ${agoShort(since.agoSecs)} ago`;
}

function Chip({ children }: { children: string }) {
  return (
    <span className="inline-flex h-3 shrink-0 items-center rounded-full border border-border px-1 text-label font-medium whitespace-nowrap text-muted uppercase">
      {children}
    </span>
  );
}

/** Where the live price sits in the 24h range: a hairline track and a dot (a minimal bullet graph). */
function RangeBar({ low, high, value }: { low: number; high: number; value: number }) {
  const t = high > low ? Math.min(1, Math.max(0, (value - low) / (high - low))) : 0.5;
  return (
    <div className="flex items-center gap-1 text-body text-muted tabular-nums">
      <span>{formatUsd(low)}</span>
      <div className="relative h-0.5 flex-1 rounded-full bg-border">
        <span className="absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-text" style={{ left: `${t * 100}%` }} />
      </div>
      <span>{formatUsd(high)}</span>
    </div>
  );
}

/** "your long · +$1.20" or "you hold 15.9 yes". */
function PositionTag({ card, position, live }: { card: FeedCardData; position: PositionItem; live: number }) {
  if (card.kind === "perp" && position.entryPriceUsd && live > 0) {
    const pnl =
      Number(
        computeUnrealizedPnl1e6(
          BigInt(Math.round(position.sizeUsd * USDC_PRECISION)),
          BigInt(Math.round(position.entryPriceUsd * USDC_PRECISION)),
          BigInt(Math.round(live * USDC_PRECISION)),
          position.side === "long"
        )
      ) / USDC_PRECISION;
    return (
      <span className="shrink-0 text-body whitespace-nowrap text-muted">
        {`your ${position.side} · `}
        <span className={pnl >= 0 ? "text-long" : "text-short"}>{`${pnl >= 0 ? "+" : "−"}$${Math.abs(pnl).toFixed(2)}`}</span>
      </span>
    );
  }
  return <span className="shrink-0 text-body whitespace-nowrap text-muted">{`you hold ${position.sizeUsd.toFixed(1)} ${position.side}`}</span>;
}

/**
 * One market card, laid out top to bottom as docs/ui.md lists it, with the context that makes a
 * card worth a decision (Pirolli & Card's information scent): prediction cards show the live
 * price against the strike, the gap to it, a dashed strike line on the chart, a live countdown
 * and yes / no prices; perp cards show where the price sits in its 24h range. Both show what
 * changed since you last looked, your position, and "moving" / "closing soon" chips. Sports
 * cards swap the chart for the match: badges over the latest official highlights (playing muted
 * on the top card), the home-win price, World's odds for the same match, and where to watch.
 * Every line has a fixed height so live updates and "price paused" never reflow.
 */
export function FeedCard({
  card,
  price,
  spotUsd,
  since,
  position,
  active = false,
  onChartPress,
  sizeUsd,
  leverage,
  onSizePress,
}: {
  card: FeedCardData;
  /** Live gated price for perp cards; ignored for predictions. */
  price: PythPriceSnapshot | undefined;
  /** Live price of a prediction's asset. */
  spotUsd?: number;
  /** Change since the user last swiped past this card. */
  since?: SinceSeen | null;
  /** The wallet's position in this market, if any. */
  position?: PositionItem;
  /** Top card: plays its highlights. */
  active?: boolean;
  /** Tap on a perp's chart: opens the full market view. */
  onChartPress?: () => void;
  sizeUsd: number;
  leverage: number;
  /** Opens the size sheet. */
  onSizePress: () => void;
}) {
  const now = useNow();
  const isPerp = card.kind === "perp";
  const paused = isPerp && (price?.isPaused ?? true);
  const live = price?.priceUsd ?? 0;
  const change24h = isPerp && card.open24hUsd ? (live - card.open24hUsd) / card.open24hUsd : null;
  const secsLeft = card.kind === "prediction" ? card.expiryTs - now : null;
  const event = card.kind === "prediction" ? card.event : null;
  const external = card.kind === "prediction" ? card.external : null;
  const venues = card.kind === "prediction" ? card.venues : [];
  const priceGap = card.kind === "prediction" ? card.gap : null;
  const chips = [
    isPerp ? "perp" : event ? event.sport : external ? external.category : "predict",
    ...(priceGap ? [`gap ${Math.round(priceGap.edge * 100)}¢`] : []),
    ...(change24h !== null && Math.abs(change24h) >= MOVING ? ["moving"] : []),
    ...(secsLeft !== null && secsLeft > 0 && secsLeft < CLOSING_SOON_H * 3600 ? ["closing soon"] : []),
  ];
  const sinceText = sinceLabel(card, since ?? null);

  // Prediction context: where the asset is against the strike.
  const strike = card.kind === "prediction" ? card.strikeUsd : null;
  const gap = strike !== null && spotUsd ? (strike - spotUsd) / spotUsd : null;
  const yes = card.kind === "prediction" ? card.probYes : 0;

  const range = isPerp && card.sparkline.length > 1 ? [...card.sparkline, ...(live > 0 && !paused ? [live] : [])] : [];

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-card border border-border bg-surface p-3">
      <div className="flex h-3 items-center justify-between gap-1">
        <div className="flex min-w-0 items-center gap-0.5 overflow-hidden">
          {chips.map((c) => (
            <Chip key={c}>{c}</Chip>
          ))}
        </div>
        {position ? (
          <PositionTag card={card} position={position} live={live} />
        ) : secsLeft !== null ? (
          <span className="shrink-0 text-body whitespace-nowrap text-muted tabular-nums">
            {secsLeft > 0 ? `${countdown(secsLeft)} left` : "resolving"}
          </span>
        ) : null}
      </div>
      <h2 className="mt-2 text-title font-semibold text-balance">{isPerp ? card.symbol : card.question}</h2>

      {event ? (
        <div className="flex min-h-0 flex-1 flex-col justify-center gap-1 py-2">
          <EventMedia event={event} active={active} />
          <BigNumber value={yes} format={PERCENT_0} paused={false} />
          <p className="h-2.5 truncate text-body text-muted tabular-nums">
            {`${event.home} to win`}
            {venues.length > 0 ? ` · ${venueLine(venues)}` : ""}
          </p>
          <p className="h-2.5 truncate text-body text-muted tabular-nums">
            {`yes ${Math.round(yes * 100)}¢ · no ${Math.round((1 - yes) * 100)}¢ · ${event.league}`}
          </p>
          <div className="h-2.5">
            <WatchLine event={event} />
          </div>
        </div>
      ) : external ? (
        <div className="flex min-h-0 flex-1 flex-col justify-center gap-1 py-2">
          <ExternalMedia external={external} />
          <BigNumber value={yes} format={PERCENT_0} paused={false} />
          <p className="h-2.5 truncate text-body text-muted tabular-nums">{venues.length > 0 ? venueLine(venues) : "chance of yes"}</p>
          <p className="h-2.5 truncate text-body text-muted tabular-nums">
            {`yes ${Math.round(yes * 100)}¢ · no ${Math.round((1 - yes) * 100)}¢ · pays $1`}
          </p>
        </div>
      ) : (
      <div className="flex min-h-0 flex-1 flex-col justify-center py-3">
        {isPerp ? (
          <BigNumber value={live} format={priceFormat(card.open24hUsd ?? live)} paused={paused} />
        ) : (
          <BigNumber value={card.probYes} format={PERCENT_0} paused={false} />
        )}
        <div className="mt-1 h-2.5 truncate text-body text-muted tabular-nums">
          {!isPerp ? (
            strike !== null && spotUsd ? (
              <span>
                {`${card.symbol} ${formatUsd(spotUsd)} · `}
                {gap !== null && gap <= 0 ? (
                  <span className="text-long">{`above ${formatUsd(strike)} by ${(Math.abs(gap) * 100).toFixed(1)}%`}</span>
                ) : (
                  <span>{`needs +${((gap ?? 0) * 100).toFixed(1)}% to ${formatUsd(strike)}`}</span>
                )}
              </span>
            ) : (
              "chance of yes"
            )
          ) : paused ? (
            "price paused"
          ) : change24h === null ? null : (
            <NumberFlow value={change24h} format={CHANGE} locales="en-US" prefix="24h " />
          )}
        </div>
        <div
          // Up to 120px, shrinking to 48px when the card is short (desktop, small phones), so the
          // footer never spills out of the card.
          className="mt-3 flex h-15 min-h-6 shrink"
          // A tap (not a drag) on a perp's chart opens the market view. The card captures the
          // pointer, so the release is read on window; any real movement stays a swipe.
          onPointerDown={(e) => {
            if (!isPerp || !onChartPress) return;
            const x0 = e.clientX;
            const y0 = e.clientY;
            const t0 = performance.now();
            window.addEventListener(
              "pointerup",
              (up) => {
                if (Math.hypot(up.clientX - x0, up.clientY - y0) < 8 && performance.now() - t0 < 350) onChartPress();
              },
              { once: true }
            );
          }}
        >
          <Sparkline points={range.length > 0 ? range : card.sparkline} reference={strike} />
        </div>
        <div className="mt-1 h-2.5 text-body text-muted tabular-nums">
          {isPerp ? (
            range.length > 1 ? (
              <RangeBar low={Math.min(...range)} high={Math.max(...range)} value={live > 0 ? live : range[range.length - 1]!} />
            ) : null
          ) : (
            `yes ${Math.round(yes * 100)}¢ · no ${Math.round((1 - yes) * 100)}¢ · pays $1`
          )}
        </div>
        <p className="mt-0.5 h-2.5 truncate text-body text-muted">{sinceText ?? ""}</p>
      </div>
      )}

      <div>
        <SentimentBar pct={card.sentimentPct} kind={card.kind} />
        <Pressable
          className="mt-3 h-6 w-full rounded-full border border-border text-body font-medium"
          // The size line is its own control: pressing it must not start a card drag.
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onSizePress}
        >
          {sizeLabel(sizeUsd, isPerp ? leverage : null)}
        </Pressable>
      </div>
    </article>
  );
}
