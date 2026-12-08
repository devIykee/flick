"use client";

import { computeUnrealizedPnl1e6, USDC_PRECISION, type PythPriceSnapshot } from "@flick/sdk";
import NumberFlow from "@number-flow/react";
import { ChevronDown, ChevronRight } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { ASSETS, formatUsd } from "@/lib/assets";
import { sizeLabel } from "@/lib/format";
import type { SinceSeen } from "@/lib/feed-order";
import type { FeedCard as FeedCardData } from "@/lib/feed-types";
import { assetLogo } from "@/lib/logos";
import type { PositionItem } from "@/lib/prediction-positions";

import { CardAmbient, ExternalMediaBox, SportsMediaBox } from "./card-backdrop";
import { useHandles } from "./handles-provider";
import { Pressable } from "./pressable";
import { SentimentBar } from "./sentiment-bar";
import { useSettings } from "./settings-provider";
import { Sparkline } from "./sparkline";

const PERCENT_0 = { style: "percent", maximumFractionDigits: 0 } as const;
const CHANGE = { style: "percent", signDisplay: "always", minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

const TAP_SLOP_PX = 8;
const TAP_MAX_MS = 350;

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
      <div className={`feed-card-price text-price font-bold tabular-nums transition-colors duration-200 ${tone}`}>
        <NumberFlow value={value} format={format} locales="en-US" />
      </div>
      {suffix && <span className="text-[15px] font-medium text-muted">{suffix}</span>}
    </div>
  );
}

function useNow(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now() / 1000);
    const tick = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      setNow(Date.now() / 1000);
    };
    const t = setInterval(tick, 1000);
    const onVis = () => {
      if (document.visibilityState === "visible") setNow(Date.now() / 1000);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [enabled]);
  return now;
}

function countdown(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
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
      <span className={`text-[12px] font-semibold whitespace-nowrap tabular-nums ${up ? "text-long" : "text-short"}`}>
        {`${position.side} ${up ? "+" : "−"}$${Math.abs(pnl).toFixed(2)}`}
      </span>
    );
  }
  return (
    <span className="text-[12px] font-semibold whitespace-nowrap text-accent tabular-nums">
      {`${position.sizeUsd.toFixed(1)} ${position.side}`}
    </span>
  );
}

/**
 * Calm, decluttered Apple-style Feed Card (5 clear layers only):
 * 1. Top line: 1 category chip + plain countdown / position status
 * 2. Header: Ticker + name (or crisp question) with quiet `›` detail signifier
 * 3. Focal visual: Framed 16:9 media (sports/external) OR smooth Bezier sparkline (perps/price)
 * 4. Hero number + 1 calm context line (no badge soup or redundant Yes/No chips)
 * 5. Footer: subtle sentiment bar + single `$10 · 5x ⌄` pill
 */
export function FeedCard({
  card,
  price,
  spotUsd,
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
  const { handleOf } = useHandles();
  const isPerp = card.kind === "perp";
  const now = useNow(!isPerp && active);
  const paused = isPerp && (price?.isPaused ?? true);
  const live = price?.priceUsd ?? 0;
  const change24h = isPerp && card.open24hUsd ? (live - card.open24hUsd) / card.open24hUsd : null;
  const secsLeft = card.kind === "prediction" ? card.expiryTs - now : null;
  const event = card.kind === "prediction" ? card.event : null;
  const external = card.kind === "prediction" ? card.external : null;
  const venues = card.kind === "prediction" ? card.venues : [];
  const strike = card.kind === "prediction" ? card.strikeUsd : null;
  const gap = strike !== null && spotUsd ? (strike - spotUsd) / spotUsd : null;
  const yes = card.kind === "prediction" ? card.probYes : 0;

  const community = card.kind === "prediction" && Boolean(card.community);
  const creatorShort =
    card.kind === "prediction" && card.creator
      ? (handleOf(card.creator) ?? `${card.creator.slice(0, 4)}…${card.creator.slice(-4)}`)
      : null;

  const category = isPerp
    ? "Perp"
    : event
      ? event.sport
      : external
        ? external.category
        : community
          ? "Community"
          : "Predict";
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

  const firstVenue = venues[0];
  const isMedium = settings.theme === "medium" || settings.theme === "medium-dark";

  return (
    <article className="card-rim relative isolate h-full overflow-hidden rounded-card bg-surface text-text">
      {!event && !external && !isMedium && <CardAmbient symbol={card.symbol} />}

      <div className="feed-card-body relative flex h-full flex-col justify-between p-2.5">
        {/* 1 & 2. Quiet Top Row + Clean Header */}
        <div className="shrink-0" onPointerDown={tapHandler(onOpen)}>
          <div
            className={`flex items-center justify-between gap-1 ${
              isMedium ? "border-b border-border pb-1.25" : ""
            }`}
          >
            {isMedium ? (
              <span className="inline-flex items-center gap-[7px] text-[12px] font-semibold tracking-[-0.005em] text-muted">
                <span className="size-[6px] rounded-full bg-long" aria-hidden />
                <span>{category}</span>
              </span>
            ) : (
              <span className="inline-flex h-[24px] items-center rounded-full bg-fill px-1.25 text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">
                {category}
              </span>
            )}
            {position ? (
              <PositionTag card={card} position={position} live={live} />
            ) : secsLeft !== null ? (
              <span className="text-[12px] font-medium text-muted tabular-nums">
                {secsLeft > 0 ? `${countdown(secsLeft)} left` : "Resolving"}
              </span>
            ) : null}
          </div>

          {sharedBy && (
            <p className="mt-1 text-[12px] font-medium text-accent">{`Shared by ${sharedBy}`}</p>
          )}

          {isPerp ? (
            <div className="mt-2 flex items-center justify-between gap-1">
              <div className="flex min-w-0 items-center gap-1.5">
                {assetLogo(card.symbol) && (
                  <span
                    className={`flex size-[38px] shrink-0 items-center justify-center rounded-full p-[3px] ${
                      isMedium ? "border border-border bg-bg" : "bg-fill ring-1 ring-border"
                    }`}
                  >
                    <Image src={assetLogo(card.symbol)!} alt="" width={32} height={32} className="size-[32px] rounded-full" />
                  </span>
                )}
                <div className="min-w-0">
                  <h2 className="text-[22px] leading-[24px] font-bold tracking-[-0.03em] text-text">{card.symbol}</h2>
                  <p className="text-[13px] font-medium text-muted">{ASSETS[card.symbol].name}</p>
                </div>
              </div>
              {onOpen && <ChevronRight size={18} strokeWidth={1.8} className="shrink-0 text-muted/65" aria-hidden />}
            </div>
          ) : (
            <div className="mt-1.75 flex items-start justify-between gap-1">
              <h2
                className={`line-clamp-3 font-bold text-balance text-text ${
                  isMedium
                    ? "text-[23px] leading-[29px] tracking-[-0.03em]"
                    : "text-[21px] leading-[26px] tracking-[-0.025em]"
                }`}
              >
                {card.question}
              </h2>
              {onOpen && <ChevronRight size={18} strokeWidth={1.8} className="mt-0.5 shrink-0 text-muted/65" aria-hidden />}
            </div>
          )}
        </div>

        {/* 3 & 4. Focal Visual + Hero Number (1 clean subtitle only) */}
        {event ? (
          <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 overflow-hidden py-1.5" onPointerDown={tapHandler(onOpen)}>
            <SportsMediaBox event={event} active={active} />
            <div className="shrink-0">
              <BigNumber value={yes} format={PERCENT_0} paused={false} suffix={`${event.home} to win`} />
              <p className="mt-0.5 truncate text-[13px] font-medium text-muted tabular-nums">
                {event.league}
                {firstVenue ? ` · ${firstVenue.venue} ${Math.round(firstVenue.yes * 100)}%` : ""}
              </p>
            </div>
          </div>
        ) : external ? (
          <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 overflow-hidden py-1.5" onPointerDown={tapHandler(onOpen)}>
            <ExternalMediaBox external={external} />
            <div className="shrink-0">
              <BigNumber value={yes} format={PERCENT_0} paused={false} suffix="chance of Yes" />
              <p className="mt-0.5 truncate text-[13px] font-medium text-muted tabular-nums">
                {firstVenue ? `${firstVenue.venue} ${Math.round(firstVenue.yes * 100)}% · ` : ""}
                Pays $1 if right
              </p>
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 overflow-hidden py-2" onPointerDown={tapHandler(onOpen)}>
            <div>
              {isPerp ? (
                <BigNumber value={live} format={priceFormat(card.open24hUsd ?? live)} paused={paused} />
              ) : (
                <BigNumber value={card.probYes} format={PERCENT_0} paused={false} suffix="chance of Yes" />
              )}
              <p className="mt-0.5 min-h-[20px] truncate text-[14px] font-medium tabular-nums">
                {isPerp ? (
                  paused ? (
                    <span className="text-muted">Price paused</span>
                  ) : change24h !== null ? (
                    <span className={change24h >= 0 ? "text-long" : "text-short"}>
                      <NumberFlow value={change24h} format={CHANGE} locales="en-US" />
                      <span className="text-muted"> past 24h</span>
                    </span>
                  ) : null
                ) : strike !== null && spotUsd ? (
                  <span className="text-muted">
                    {`${card.symbol} ${formatUsd(spotUsd)} · `}
                    {gap !== null && gap <= 0 ? (
                      <span className="text-long">{`above ${formatUsd(strike)}`}</span>
                    ) : (
                      <span>{`+${((gap ?? 0) * 100).toFixed(1)}% to ${formatUsd(strike)}`}</span>
                    )}
                  </span>
                ) : creatorShort ? (
                  <span className="text-muted">{`By ${creatorShort} · Pays $1 if right`}</span>
                ) : (
                  <span className="text-muted">Pays $1 if right</span>
                )}
              </p>
            </div>

            <div className="flex h-[116px] min-h-[56px] shrink">
              <Sparkline
                points={range.length > 0 ? range : card.sparkline}
                reference={strike}
                referenceLabel={strike !== null ? formatUsd(strike) : null}
                tone={sparkTone}
              />
            </div>
          </div>
        )}

        {/* 5. Calm Footer: Crowd Bar + Single Size Control */}
        <div className={`flex flex-col gap-1.5 ${isMedium ? "border-t border-border pt-1.5" : ""}`}>
          <SentimentBar pct={card.sentimentPct} kind={card.kind} blind={settings.blindMode} />
          <Pressable
            aria-label="change trade size and leverage"
            className={`flex h-[42px] w-full items-center justify-center gap-0.75 rounded-full text-[14px] font-semibold text-text ${
              isMedium ? "border border-border bg-transparent hover:bg-fill" : "bg-fill"
            }`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onSizePress}
          >
            <span className="tabular-nums">{sizeLabel(sizeUsd, isPerp ? leverage : null)}</span>
            <ChevronDown size={15} strokeWidth={2} className="text-muted" aria-hidden />
          </Pressable>
        </div>
      </div>
    </article>
  );
}
