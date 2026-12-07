"use client";

import type { PythPriceSnapshot } from "@flick/sdk";
import NumberFlow from "@number-flow/react";
import type { MotionValue } from "framer-motion";
import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";

import { TIMEFRAMES, type Candle, type Timeframe } from "@/app/api/candles/route";
import type { TradePrefs } from "@/hooks/use-trade-prefs";
import { formatUsd } from "@/lib/assets";
import type { PerpCard } from "@/lib/feed-types";
import { priceFormat } from "@/lib/format";
import { ago, fundingLabel, usd, usdCompact } from "@/lib/trade-details";

import { CandleChart } from "./candle-chart";
import { Details } from "./details";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { Sheet } from "./sheet";

const HEIGHT_FRACTION = 0.92;
const ICON = { size: 16, strokeWidth: 1.5 } as const;

/**
 * The full market view behind a perp card (tap the card's chart): live Pyth price and 24h change,
 * candlesticks with timeframe chips, the numbers behind the market (24h range, funding, open
 * interest, cap, fees, oracle age), Phoenix's live mainnet price with a link to trade there, and
 * long / short at the current size. Candles are Coinbase spot (public API, labelled); trades here
 * execute on flick_perps at Pyth's price.
 */
export function MarketSheet({
  open,
  onClose,
  progress,
  card,
  price,
  phoenixMark,
  prefs,
  onTrade,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  card: PerpCard | null;
  price: PythPriceSnapshot | undefined;
  phoenixMark: number | undefined;
  prefs: TradePrefs;
  onTrade: (card: PerpCard, direction: "left" | "right") => void;
}) {
  const [tf, setTf] = useState<Timeframe>("1h");
  const [candles, setCandles] = useState<Candle[]>([]);
  const symbol = card?.symbol;

  useEffect(() => {
    if (!open || !symbol) return;
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/candles?symbol=${symbol}&tf=${tf}`, { cache: "no-store" });
        if (res.ok && !stopped) setCandles((await res.json()) as Candle[]);
      } catch {
        // Keep the last candles.
      }
    };
    setCandles([]);
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [open, symbol, tf]);

  const live = price && price.priceUsd > 0 ? price.priceUsd : null;
  const s = card?.stats;
  const day = candles.length > 0 && tf === "1h" ? candles.slice(-24) : [];
  const high = day.length ? Math.max(...day.map((c) => c[2])) : null;
  const low = day.length ? Math.min(...day.map((c) => c[3])) : null;
  const change = card?.open24hUsd && live ? (live - card.open24hUsd) / card.open24hUsd : null;

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="market">
      {card && (
        <ScrollArea className="flex-1 px-2">
          <div className="flex flex-col gap-2 pb-2">
            <div className="flex items-end justify-between gap-2">
              <div>
                <p className="text-label font-medium text-muted uppercase">{`${card.symbol} perp`}</p>
                <p className="text-price font-bold tracking-tight tabular-nums">
                  {live ? <NumberFlow value={live} format={priceFormat(card.open24hUsd ?? live)} locales="en-US" /> : "—"}
                </p>
              </div>
              <p className={`pb-1 text-body tabular-nums ${change === null ? "text-muted" : change >= 0 ? "text-long" : "text-short"}`}>
                {change === null ? "" : `${change >= 0 ? "+" : ""}${(change * 100).toFixed(2)}% 24h`}
              </p>
            </div>

            <div className="flex gap-1">
              {(Object.keys(TIMEFRAMES) as Timeframe[]).map((k) => (
                <Pressable
                  key={k}
                  aria-pressed={tf === k}
                  onClick={() => setTf(k)}
                  className={`h-4 flex-1 rounded-full text-label font-medium uppercase ${tf === k ? "bg-text text-bg" : "border border-border"}`}
                >
                  {k}
                </Pressable>
              ))}
            </div>

            <CandleChart candles={candles} live={live} />
            <p className="text-label text-muted">candles: coinbase spot · trades execute at the pyth price on solana devnet</p>

            <Details
              rows={[
                { label: "pyth price", value: price ? `${formatUsd(price.priceUsd)} · ${price.isPaused ? "paused" : ago(price.publishTime)}` : "—" },
                ...(high !== null && low !== null ? [{ label: "24h range", value: `${formatUsd(low)} – ${formatUsd(high)}` }] : []),
                ...(s
                  ? [
                      { label: "funding", value: fundingLabel(s.fundingPerHour) },
                      { label: "open interest", value: `${usdCompact(s.longOiUsd)} long · ${usdCompact(s.shortOiUsd)} short` },
                      { label: "cap per side", value: `${usdCompact(s.oiCapUsd)} · pool ${usdCompact(s.poolTvlUsd)}` },
                      { label: "fees", value: `${(s.feeBps / 100).toFixed(2)}% to open and to close` },
                      { label: "leverage", value: `up to ${s.maxLeverage}x · min ${usd(s.minCollateralUsd)}` },
                    ]
                  : []),
              ]}
            />

            {phoenixMark && (
              <a
                href="https://phoenix.trade"
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-card border border-border px-2 py-1.5 text-body"
              >
                <span>
                  <span className="block text-label font-medium text-muted uppercase">phoenix · solana mainnet</span>
                  <span className="tabular-nums">{`${card.symbol} ${formatUsd(phoenixMark)}`}</span>
                </span>
                <span className="flex items-center gap-0.5 font-medium">
                  trade on phoenix
                  <ExternalLink {...ICON} />
                </span>
              </a>
            )}
          </div>
        </ScrollArea>
      )}
      {card && (
        <div className="pb-safe flex shrink-0 gap-1 border-t border-border px-2 pt-1.5 pb-1.5">
          <Pressable
            className="h-6 flex-1 rounded-full bg-short text-body font-semibold text-on-media disabled:opacity-50"
            disabled={!price || price.isPaused}
            onClick={() => onTrade(card, "left")}
          >
            {`short $${prefs.sizeUsd} · ${prefs.leverage}x`}
          </Pressable>
          <Pressable
            className="h-6 flex-1 rounded-full bg-long text-body font-semibold text-on-media disabled:opacity-50"
            disabled={!price || price.isPaused}
            onClick={() => onTrade(card, "right")}
          >
            {`long $${prefs.sizeUsd} · ${prefs.leverage}x`}
          </Pressable>
        </div>
      )}
    </Sheet>
  );
}
