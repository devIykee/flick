"use client";

import { computeUnrealizedPnl1e6, USDC_PRECISION, type PythPriceSnapshot } from "@flick/sdk";
import NumberFlow from "@number-flow/react";
import { BarChart2, ChevronDown, ChevronRight, ExternalLink, Tv } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { ASSETS, formatUsd } from "@/lib/assets";
import { sizeLabel } from "@/lib/format";
import type { SinceSeen } from "@/lib/feed-order";
import type { EventInfo, ExternalInfo, FeedCard as FeedCardData } from "@/lib/feed-types";
import { assetLogo, VENUE_LOGOS } from "@/lib/logos";
import type { PositionItem } from "@/lib/prediction-positions";
import type { VenueQuote } from "@/lib/venues";

import { CardBackdrop } from "./card-backdrop";
import { Pressable } from "./pressable";
import { SentimentBar } from "./sentiment-bar";
import { useSettings } from "./settings-provider";
import { Sparkline } from "./sparkline";

const MOVING = 0.05;
const CLOSING_SOON_H = 3;

const PERCENT_0 = { style: "percent", maximumFractionDigits: 0 } as const;
const CHANGE = { style: "percent", signDisplay: "always", minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

const TAP_SLOP_PX = 8;
const TAP_MAX_MS = 350;

/** Recognizes a deliberate tap on the card body without interfering with drags or long-presses. */
function tapHandler(onOpen: (() => void) | undefined) {
  return (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!onOpen || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("a, button")) return;
    const start = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== start.id) return;
      cleanup();
      if (
        ev.type === "pointerup" &&
        ev.timeStamp - start.t < TAP_MAX_MS &&
        Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < TAP_SLOP_PX
      ) {
        onOpen();
      }
    };
    const cleanup = () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
}

function priceFormat(base: number) {
  const digits = base >= 10_000 ? 0 : 2;
  return { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits } as const;
}

/** Rolling hero price / probability with 300ms directional color pulse on live updates. */
function BigNumber({
  value,
  format,
  paused,
  suffix,
}: {
  value: number;
  format: Parameters<typeof NumberFlow>[0]["format"];
  paused: boolean;
  suffix?: string;
}) {
  const prev = useRef<number | null>(null);
  const [flash, setFlash] = useState<"long" | "short" | null>(null);

  useEffect(() => {
    if (paused) return;
    const before = prev.current;
    prev.current = value;
    if (before === null || before === value) return;
    setFlash(value > before ? "long" : "short");
    const timer = setTimeout(() => setFlash(null), 300);
    return () => clearTimeout(timer);
  }, [value, paused]);

  const tone = paused ? "text-muted" : flash === "long" ? "text-long" : flash === "short" ? "text-short" : "text-text";
  return (
    <div className="flex items-baseline gap-1.5">
      <div className={`text-price font-bold tabular-nums transition-colors duration-200 ${tone}`}>
        <NumberFlow value={value} format={format} locales="en-US" />
      </div>
      {suffix && <span className="text-[15px] font-medium text-muted">{suffix}</span>}
    </div>
  );
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function countdown(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
}

function agoShort(secs: number): string {
  return secs < 3600 ? `${Math.max(1, Math.round(secs / 60))}m` : secs < 86_400 ? `${Math.round(secs / 3600)}h` : `${Math.round(secs / 86_400)}d`;
}

function sinceLabel(card: FeedCardData, since: SinceSeen | null): string | null {
  if (!since || since.agoSecs < 60) return null;
  const d =
    card.kind === "perp"
      ? `${since.delta >= 0 ? "+" : "−"}${(Math.abs(since.delta) * 100).toFixed(2)}%`
      : `${since.delta >= 0 ? "+" : "−"}${Math.abs(since.delta).toFixed(0)} pts`;
  return `${d} since ${agoShort(since.agoSecs)} ago`;
}

function Chip({ children, tone = "neutral" }: { children: string; tone?: "neutral" | "accent" | "live" }) {
  const cls =
    tone === "accent"
      ? "bg-accent/20 text-accent"
      : tone === "live"
        ? "bg-long/20 text-long"
        : "bg-white/12 text-white/85";
  return (
    <span className={`inline-flex h-[24px] shrink-0 items-center rounded-full px-1.25 text-[11px] font-semibold tracking-[0.04em] whitespace-nowrap uppercase backdrop-blur-md ${cls}`}>
      {children}
    </span>
  );
}

/** 24h range bullet bar with crisp hairline track and elevated dot. */
function RangeBar({ low, high, value }: { low: number; high: number; value: number }) {
  const t = high > low ? Math.min(1, Math.max(0, (value - low) / (high - low))) : 0.5;
  return (
    <div className="flex items-center gap-1.5 text-[12px] font-medium text-muted tabular-nums">
      <span>{formatUsd(low)}</span>
      <div className="relative h-[3px] flex-1 rounded-full bg-white/15">
        <span
          className="absolute top-1/2 size-[8px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white"
          style={{ left: `${t * 100}%`, boxShadow: "0 0 8px rgb(255 255 255 / 0.45)" }}
        />
      </div>
      <span>{formatUsd(high)}</span>
    </div>
  );
}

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
    const up = pnl >= 0;
    return (
      <span className={`inline-flex h-[24px] shrink-0 items-center gap-0.5 rounded-full px-1.25 text-[12px] font-semibold whitespace-nowrap tabular-nums ${up ? "bg-long/20 text-long" : "bg-short/20 text-short"}`}>
        {`${position.side} ${up ? "+" : "−"}$${Math.abs(pnl).toFixed(2)}`}
      </span>
    );
  }
  return (
    <span className="inline-flex h-[24px] shrink-0 items-center rounded-full bg-accent/20 px-1.25 text-[12px] font-semibold whitespace-nowrap text-accent tabular-nums">
      {`${position.sizeUsd.toFixed(1)} ${position.side}`}
    </span>
  );
}

/**
 * Hero Feed Card — Apple Stocks × Apple Wallet visual craft:
 * - 30px continuous card shell with directional rim light & calm studio wash
 * - Semantic tinted 24h delta pills & crisp Yes/No price badges
 * - Smooth Bezier sparkline with area fill & live endpoint beacon
 * - Unmistakable glass footer controls (`$10 · 5x ⌄` and `Details ›`) so every interaction is self-evident
 */
export function FeedCard({
  card,
  price,
  spotUsd,
  since,
  position,
  active = false,
  onOpen,
  sizeUsd,
  leverage,
  onSizePress,
  sharedBy,
}: {
  card: FeedCardData;
  price: PythPriceSnapshot | undefined;
  spotUsd?: number;
  since?: SinceSeen | null;
  position?: PositionItem;
  active?: boolean;
  onOpen?: () => void;
  sizeUsd: number;
  leverage: number;
  onSizePress: () => void;
  sharedBy?: string | null;
}) {
  const { settings } = useSettings();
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
    isPerp ? "Perp" : event ? event.sport : external ? external.category : "Predict",
    ...(priceGap ? [`Gap ${Math.round(priceGap.edge * 100)}¢`] : []),
    ...(change24h !== null && Math.abs(change24h) >= MOVING ? ["Moving"] : []),
    ...(secsLeft !== null && secsLeft > 0 && secsLeft < CLOSING_SOON_H * 3600 ? ["Closing soon"] : []),
  ];

  const sinceText = sinceLabel(card, since ?? null);
  const strike = card.kind === "prediction" ? card.strikeUsd : null;
  const gap = strike !== null && spotUsd ? (strike - spotUsd) / spotUsd : null;
  const yes = card.kind === "prediction" ? card.probYes : 0;
  const yesCents = Math.round(yes * 100);
  const noCents = 100 - yesCents;

  const range = isPerp && card.sparkline.length > 1 ? [...card.sparkline, ...(live > 0 && !paused ? [live] : [])] : [];
  const sparkTone = isPerp
    ? change24h === null
      ? "neutral"
      : change24h >= 0
        ? "up"
        : "down"
    : gap !== null && gap <= 0
      ? "up"
      : "neutral";

  return (
    <article className="media-card card-rim relative isolate h-full overflow-hidden rounded-card">
      <CardBackdrop card={card} active={active} />

      <div className="relative flex h-full flex-col justify-between p-2.5">
        {/* Top Metadata Row */}
        <div>
          <div className="flex items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-0.75 overflow-hidden">
              {chips.map((c, idx) => (
                <Chip key={c} tone={idx === 0 ? "neutral" : c.startsWith("Gap") ? "accent" : "live"}>
                  {c}
                </Chip>
              ))}
            </div>
            {position ? (
              <PositionTag card={card} position={position} live={live} />
            ) : secsLeft !== null ? (
              <span className="inline-flex h-[24px] shrink-0 items-center rounded-full bg-white/10 px-1.25 text-[12px] font-medium whitespace-nowrap text-white/80 tabular-nums">
                {secsLeft > 0 ? `${countdown(secsLeft)} left` : "Resolving"}
              </span>
            ) : null}
          </div>

          {sharedBy && (
            <p className="mt-1 inline-flex items-center rounded-full bg-accent/18 px-1.25 py-[2px] text-[12px] font-medium text-accent">
              {`Shared by ${sharedBy}`}
            </p>
          )}

          {/* Header Identity */}
          {isPerp ? (
            <div className="mt-2 flex items-center gap-1.5">
              {assetLogo(card.symbol) && (
                <span className="flex size-[40px] shrink-0 items-center justify-center rounded-full bg-white/10 p-[3px] ring-1 ring-white/15">
                  <Image src={assetLogo(card.symbol)!} alt="" width={34} height={34} className="size-[34px] rounded-full" />
                </span>
              )}
              <div className="min-w-0">
                <h2 className="text-[22px] leading-[25px] font-bold tracking-[-0.025em] text-white">{card.symbol}</h2>
                <p className="text-[13px] font-medium text-muted">{`${ASSETS[card.symbol].name} Perpetual`}</p>
              </div>
            </div>
          ) : (
            <div className="mt-2">
              <h2 className="text-[22px] leading-[27px] font-bold tracking-[-0.025em] text-balance text-white">
                {card.question}
              </h2>
              {external && <SourceCredit external={external} />}
            </div>
          )}
        </div>

        {/* Center Interactive Data Canvas — tap anywhere here to open full chart, holders & takes */}
        {event ? (
          <div className="flex min-h-0 flex-1 flex-col justify-center gap-1.5 py-1.5" onPointerDown={tapHandler(onOpen)}>
            <Matchup event={event} />
            <div>
              <BigNumber value={yes} format={PERCENT_0} paused={false} suffix={`${event.home} to win`} />
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <span className="rounded-full bg-long/18 px-1.25 py-[3px] text-[12px] font-semibold text-long tabular-nums">
                  {`Yes ${yesCents}¢`}
                </span>
                <span className="rounded-full bg-short/18 px-1.25 py-[3px] text-[12px] font-semibold text-short tabular-nums">
                  {`No ${noCents}¢`}
                </span>
                <span className="text-[12px] font-medium text-muted">{event.league}</span>
              </div>
              {venues.length > 0 && <p className="mt-1 truncate text-[12px] text-muted tabular-nums">{venueLine(venues)}</p>}
              <WatchLine event={event} />
            </div>
          </div>
        ) : external ? (
          <div className="flex min-h-0 flex-1 flex-col justify-end gap-1.5 pb-2" onPointerDown={tapHandler(onOpen)}>
            <BigNumber value={yes} format={PERCENT_0} paused={false} suffix="chance of Yes" />
            <div className="flex flex-wrap items-center gap-1">
              <span className="rounded-full bg-long/18 px-1.25 py-[3px] text-[12px] font-semibold text-long tabular-nums">
                {`Yes ${yesCents}¢`}
              </span>
              <span className="rounded-full bg-short/18 px-1.25 py-[3px] text-[12px] font-semibold text-short tabular-nums">
                {`No ${noCents}¢`}
              </span>
              <span className="text-[12px] font-medium text-muted">Pays $1</span>
            </div>
            {venues.length > 0 && <p className="truncate text-[12px] text-muted tabular-nums">{venueLine(venues)}</p>}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col justify-center gap-1.5 py-2" onPointerDown={tapHandler(onOpen)}>
            <div>
              {isPerp ? (
                <BigNumber value={live} format={priceFormat(card.open24hUsd ?? live)} paused={paused} />
              ) : (
                <BigNumber value={card.probYes} format={PERCENT_0} paused={false} suffix="chance of Yes" />
              )}

              <div className="mt-1 flex min-h-[24px] flex-wrap items-center gap-1 text-[13px] font-medium tabular-nums">
                {isPerp ? (
                  paused ? (
                    <span className="rounded-full bg-white/10 px-1.25 py-[2px] text-[12px] text-muted">Price paused</span>
                  ) : change24h !== null ? (
                    <span
                      className={`inline-flex items-center rounded-full px-1.25 py-[2px] text-[12px] font-semibold ${
                        change24h >= 0 ? "bg-long/18 text-long" : "bg-short/18 text-short"
                      }`}
                    >
                      {change24h >= 0 ? "▲ " : "▼ "}
                      <NumberFlow value={Math.abs(change24h)} format={CHANGE} locales="en-US" suffix=" 24h" />
                    </span>
                  ) : null
                ) : strike !== null && spotUsd ? (
                  <span className="text-[13px] text-white/80">
                    {`${card.symbol} ${formatUsd(spotUsd)} · `}
                    {gap !== null && gap <= 0 ? (
                      <span className="font-semibold text-long">{`above ${formatUsd(strike)} (+${(Math.abs(gap) * 100).toFixed(1)}%)`}</span>
                    ) : (
                      <span className="text-muted">{`needs +${((gap ?? 0) * 100).toFixed(1)}% to ${formatUsd(strike)}`}</span>
                    )}
                  </span>
                ) : null}

                {sinceText && <span className="text-[12px] text-muted">{`· ${sinceText}`}</span>}
              </div>
            </div>

            {/* Smooth Apple Stocks Sparkline */}
            <div className="my-1 flex h-[108px] min-h-[52px] shrink">
              <Sparkline
                points={range.length > 0 ? range : card.sparkline}
                reference={strike}
                referenceLabel={strike !== null ? `Strike ${formatUsd(strike)}` : null}
                tone={sparkTone}
              />
            </div>

            {isPerp ? (
              range.length > 1 && <RangeBar low={Math.min(...range)} high={Math.max(...range)} value={live > 0 ? live : range[range.length - 1]!} />
            ) : (
              <div className="flex items-center gap-1">
                <span className="rounded-full bg-long/18 px-1.25 py-[3px] text-[12px] font-semibold text-long tabular-nums">
                  {`Yes ${yesCents}¢`}
                </span>
                <span className="rounded-full bg-short/18 px-1.25 py-[3px] text-[12px] font-semibold text-short tabular-nums">
                  {`No ${noCents}¢`}
                </span>
                <span className="ml-auto text-[12px] font-medium text-muted">Pays $1 / share</span>
              </div>
            )}
          </div>
        )}

        {/* Footer: Crowd Sentiment + Explicit Interactive Controls */}
        <div className="flex flex-col gap-1.5">
          <SentimentBar pct={card.sentimentPct} kind={card.kind} blind={settings.blindMode} />
          <div className="flex items-center gap-1">
            <Pressable
              aria-label="change trade size and leverage"
              className="flex h-[42px] flex-1 items-center justify-center gap-0.75 rounded-full bg-white/12 px-2 text-[14px] font-semibold text-white backdrop-blur-md"
              style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.16)" }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={onSizePress}
            >
              <span className="tabular-nums">{sizeLabel(sizeUsd, isPerp ? leverage : null)}</span>
              <ChevronDown size={15} strokeWidth={2.2} className="text-white/70" aria-hidden />
            </Pressable>
            {onOpen && (
              <Pressable
                aria-label="open chart, holders and takes"
                className="flex h-[42px] items-center justify-center gap-0.75 rounded-full bg-white/10 px-2 text-[13px] font-semibold text-white/90 backdrop-blur-md"
                style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.14)" }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={onOpen}
              >
                <BarChart2 size={14} strokeWidth={2} className="text-white/75" aria-hidden />
                <span>Chart</span>
                <ChevronRight size={14} strokeWidth={2.2} className="text-white/60" aria-hidden />
              </Pressable>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

function Matchup({ event }: { event: EventInfo }) {
  return (
    <div className="flex items-center justify-around rounded-[18px] bg-black/35 px-2 py-2 backdrop-blur-md" style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.12)" }}>
      <TeamBadge name={event.home} badge={event.homeBadge} />
      <span className="flex size-[30px] items-center justify-center rounded-full bg-white/12 text-[11px] font-bold tracking-wider text-white/85 uppercase">
        vs
      </span>
      <TeamBadge name={event.away} badge={event.awayBadge} />
    </div>
  );
}

function TeamBadge({ name, badge }: { name: string; badge: string | null }) {
  return (
    <div className="flex w-[40%] flex-col items-center gap-1">
      {badge ? (
        <Image src={badge} alt="" width={48} height={48} className="size-[46px] object-contain" unoptimized />
      ) : (
        <span className="flex size-[46px] items-center justify-center rounded-full bg-white/12 text-[15px] font-bold text-white uppercase">
          {name.slice(0, 3)}
        </span>
      )}
      <span className="w-full truncate text-center text-[13px] font-semibold text-white">{name}</span>
    </div>
  );
}

function venueLine(venues: readonly VenueQuote[]): string {
  return venues.map((v) => `${v.venue} ${Math.round(v.yes * 100)}¢`).join(" · ");
}

function WatchLine({ event }: { event: EventInfo }) {
  const first = event.tv[0];
  if (!first && !event.highlightsVideoId) return null;
  return (
    <div className="mt-1 flex items-center justify-between gap-1 text-[12px] text-muted">
      {first ? (
        <span className="flex min-w-0 items-center gap-0.5 truncate">
          <Tv size={13} strokeWidth={1.8} className="shrink-0" aria-hidden />
          <span className="truncate">{first.country ? `${first.channel} (${first.country})` : first.channel}</span>
        </span>
      ) : (
        <span />
      )}
      {event.highlightsVideoId && (
        <a
          href={`https://www.youtube.com/watch?v=${event.highlightsVideoId}`}
          target="_blank"
          rel="noreferrer"
          onPointerDown={(e) => e.stopPropagation()}
          className="inline-flex shrink-0 items-center gap-0.5 font-medium text-white/85 underline"
        >
          Highlights
          <ExternalLink size={11} strokeWidth={2} aria-hidden />
        </a>
      )}
    </div>
  );
}

function SourceCredit({ external }: { external: ExternalInfo }) {
  const logo = VENUE_LOGOS[external.source];
  const label = external.source === "panta" ? "Powered by Panta" : "via Polymarket";
  return (
    <a
      href={external.url}
      target="_blank"
      rel="noreferrer"
      onPointerDown={(e) => e.stopPropagation()}
      className="mt-1 inline-flex items-center gap-0.75 text-[12px] font-medium text-muted"
    >
      {logo && <Image src={logo} alt="" width={14} height={14} className="size-[14px] rounded-full" />}
      <span>{label}</span>
      <ExternalLink size={11} strokeWidth={1.8} aria-hidden />
    </a>
  );
}
