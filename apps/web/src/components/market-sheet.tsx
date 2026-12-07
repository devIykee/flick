"use client";

import type { PythPriceSnapshot } from "@flick/sdk";
import NumberFlow from "@number-flow/react";
import type { MotionValue } from "framer-motion";
import { CandlestickChart, ExternalLink, LineChart, Share } from "lucide-react";
import { useEffect, useState } from "react";

import { TIMEFRAMES, type Candle, type Timeframe } from "@/app/api/candles/route";
import type { MarketActivity } from "@/app/api/market/route";
import type { TradePrefs } from "@/hooks/use-trade-prefs";
import { ASSETS, formatUsd } from "@/lib/assets";
import { ASSET_COLORS, ASSET_SOLID, addressGradient } from "@/lib/colors";
import type { PerpCard } from "@/lib/feed-types";
import { priceFormat } from "@/lib/format";
import { ago, fundingLabel, usd, usdCompact } from "@/lib/trade-details";

import { CandleChart } from "./candle-chart";
import { Details } from "./details";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { Sheet } from "./sheet";
import { useToast } from "./toast";
import { useFlickWallet } from "./WalletProvider";

const HEIGHT_FRACTION = 0.92;
const ICON = { size: 20, strokeWidth: 1.5 } as const;
const ACTIVITY_POLL_MS = 10_000;
type Tab = "holders" | "feed" | "about";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const explorer = (kind: "tx" | "address", id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
const signed = (v: number) => `${v >= 0 ? "+" : "−"}${usd(Math.abs(v))}`;

/** A round avatar: an asset's brand colour, or a gradient unique to a wallet address. */
function Monogram({ text, background, size = "size-5" }: { text: string; background: string; size?: string }) {
  return (
    <span
      className={`flex ${size} shrink-0 items-center justify-center rounded-full text-label font-bold text-white uppercase`}
      style={{ background, textShadow: "0 1px 2px rgb(0 0 0 / 0.35)" }}
    >
      {text}
    </span>
  );
}

/** "5x long" with the side's colour and its word, so it reads without colour too. */
function SideBadge({ isLong, leverage }: { isLong: boolean; leverage: number }) {
  return (
    <span className={`rounded-full px-0.5 text-label font-semibold ${isLong ? "bg-long/15 text-long" : "bg-short/15 text-short"}`}>
      {`${leverage}x ${isLong ? "long" : "short"}`}
    </span>
  );
}

/**
 * The full market view behind a perp card (tap the card's chart), laid out like a trading app:
 * ticker and max leverage, live Pyth price with the 24h change, open interest, a candle or line
 * chart with price and time axes, then three tabs. Holders: every open position on the market,
 * read from its on-chain `Position` account, with live PnL. Feed: the market's last trades from
 * its transactions. About: the numbers behind the market and Phoenix's price. Long and short at
 * the default size stay at the bottom. Candles are Coinbase spot (labelled); trades execute on
 * flick_perps at Pyth's price.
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
  const [tf, setTf] = useState<Timeframe>("15m");
  const [mode, setMode] = useState<"candles" | "line">("candles");
  const [tab, setTab] = useState<Tab>("holders");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [activity, setActivity] = useState<MarketActivity | null>(null);
  const [activityError, setActivityError] = useState(false);
  const { publicKey } = useFlickWallet();
  const toast = useToast();
  const symbol = card?.symbol;
  const marketId = card?.marketId;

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

  useEffect(() => {
    if (!open || marketId === undefined) return;
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/market?id=${marketId}`, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as MarketActivity;
        if (!stopped) {
          setActivity(body);
          setActivityError(false);
        }
      } catch {
        if (!stopped) setActivityError(true);
      }
    };
    setActivity(null);
    void load();
    const t = setInterval(() => void load(), ACTIVITY_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [open, marketId]);

  const live = price && price.priceUsd > 0 ? price.priceUsd : null;
  const s = card?.stats;
  const changeUsd = card?.open24hUsd && live ? live - card.open24hUsd : null;
  const changePct = changeUsd !== null && card?.open24hUsd ? changeUsd / card.open24hUsd : null;
  const me = publicKey?.toBase58();
  const holders = activity?.holders ?? [];
  const pnl = (h: MarketActivity["holders"][number]) =>
    live && h.entryUsd > 0 ? (h.isLong ? 1 : -1) * h.sizeUsd * (live / h.entryUsd - 1) : null;

  const share = async () => {
    if (!card) return;
    const text = `${card.symbol} ${live ? formatUsd(live) : ""} on flick`.trim();
    const url = window.location.origin;
    try {
      if (navigator.share) await navigator.share({ title: "flick", text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        toast.show({ tone: "neutral", text: "link copied", autoDismissMs: 2000 });
      }
    } catch {
      // The share sheet was dismissed.
    }
  };

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="market">
      {card && (
        <>
          {/* The asset's colour as a soft glow behind the header: lively here, never on the feed. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-[260px] rounded-t-[inherit]"
            style={{ background: `radial-gradient(120% 100% at 0% 0%, ${ASSET_SOLID[card.symbol] ?? "#8E8E93"}38 0%, transparent 70%)` }}
          />
          <div className="relative flex shrink-0 items-center gap-1 px-2 pb-1">
            <Monogram text={card.symbol.slice(0, 1)} background={ASSET_COLORS[card.symbol] ?? "#8E8E93"} size="size-6" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-0.5 text-title font-bold">
                {card.symbol}
                {s && <span className="rounded-full bg-accent/20 px-0.5 text-label font-semibold text-accent">{`${s.maxLeverage}x`}</span>}
              </p>
              <p className="text-body text-muted">{`${ASSETS[card.symbol].name} perp`}</p>
            </div>
            <Pressable aria-label="share" className="flex size-5 items-center justify-center" onClick={() => void share()}>
              <Share {...ICON} />
            </Pressable>
          </div>

          <ScrollArea className="relative flex-1">
            <div className="flex flex-col gap-2 pb-2">
              <div className="flex items-start justify-between gap-2 px-2">
                <div>
                  <p className="text-price font-bold tracking-tight tabular-nums">
                    {live ? <NumberFlow value={live} format={priceFormat(card.open24hUsd ?? live)} locales="en-US" /> : "—"}
                  </p>
                  <p className={`text-body tabular-nums ${changeUsd === null ? "text-muted" : changeUsd >= 0 ? "text-long" : "text-short"}`}>
                    {changeUsd === null || changePct === null
                      ? "24h change unavailable"
                      : `${changeUsd >= 0 ? "▲" : "▼"} ${formatUsd(Math.abs(changeUsd))} (${Math.abs(changePct * 100).toFixed(2)}%) `}
                    {changeUsd !== null && <span className="text-muted">24h</span>}
                  </p>
                </div>
                {s && (
                  <div className="pt-1 text-right">
                    <p className="text-title font-bold tabular-nums">{usdCompact(s.longOiUsd + s.shortOiUsd)}</p>
                    <p className="text-body text-muted">open interest</p>
                  </div>
                )}
              </div>

              <CandleChart candles={candles} live={live} tf={tf} mode={mode} />

              <div className="flex items-center gap-0.5 px-2">
                {(Object.keys(TIMEFRAMES) as Timeframe[]).map((k) => (
                  <Pressable
                    key={k}
                    aria-pressed={tf === k}
                    onClick={() => setTf(k)}
                    className={`h-4 flex-1 rounded-full text-label font-semibold uppercase ${tf === k ? "bg-surface text-text" : "text-muted"}`}
                  >
                    {k}
                  </Pressable>
                ))}
                <span className="mx-0.5 h-3 w-px bg-border" />
                <Pressable
                  aria-label={mode === "candles" ? "show line chart" : "show candles"}
                  className="flex size-4 items-center justify-center text-muted"
                  onClick={() => setMode(mode === "candles" ? "line" : "candles")}
                >
                  {mode === "candles" ? <LineChart {...ICON} /> : <CandlestickChart {...ICON} />}
                </Pressable>
              </div>

              <div role="tablist" className="flex border-b border-border px-2">
                {(["holders", "feed", "about"] as Tab[]).map((k) => (
                  <button
                    key={k}
                    role="tab"
                    type="button"
                    aria-selected={tab === k}
                    onClick={() => setTab(k)}
                    className={`-mb-px h-5 flex-1 border-b-2 text-body font-medium ${tab === k ? "border-accent text-text" : "border-transparent text-muted"}`}
                  >
                    {k === "holders" && activity ? `holders (${holders.length})` : k}
                  </button>
                ))}
              </div>

              <div role="tabpanel" className="px-2">
                {tab !== "about" && !activity && (
                  <p className="py-2 text-body text-muted">{activityError ? "couldn't read the market right now." : "loading…"}</p>
                )}

                {tab === "holders" && activity && (
                  <>
                    <div className="flex items-center justify-between pb-1 text-body text-muted">
                      <span>{`${holders.filter((h) => h.isLong).length} long · ${holders.filter((h) => !h.isLong).length} short`}</span>
                      <span>leveraged size · pnl</span>
                    </div>
                    {holders.length === 0 && <p className="py-2 text-body text-muted">no open positions yet. be the first.</p>}
                    <ul className="flex flex-col">
                      {holders.map((h) => {
                        const p = pnl(h);
                        return (
                          <li key={h.owner}>
                            <a href={explorer("address", h.owner)} target="_blank" rel="noreferrer" className="flex items-center gap-1 py-1">
                              <Monogram text={h.owner.slice(0, 2)} background={addressGradient(h.owner)} />
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-0.5 text-body font-medium">
                                  {h.owner === me ? "you" : short(h.owner)}
                                  <SideBadge isLong={h.isLong} leverage={h.leverage} />
                                </span>
                                <span className="block text-label text-muted tabular-nums">{`avg. entry ${formatUsd(h.entryUsd)}`}</span>
                              </span>
                              <span className="text-right tabular-nums">
                                <span className="block text-body font-semibold">{usd(h.sizeUsd)}</span>
                                <span className={`block text-label ${p === null ? "text-muted" : p >= 0 ? "text-long" : "text-short"}`}>
                                  {p === null ? "—" : signed(p)}
                                </span>
                              </span>
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}

                {tab === "feed" && activity && (
                  <>
                    {activity.trades.length === 0 && <p className="py-2 text-body text-muted">no trades yet.</p>}
                    <ul className="flex flex-col">
                      {activity.trades.map((t) => (
                        <li key={t.signature}>
                          <a href={explorer("tx", t.signature)} target="_blank" rel="noreferrer" className="flex items-center gap-1 py-1">
                            <Monogram text={t.trader.slice(0, 2)} background={addressGradient(t.trader)} />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-0.5 text-body">
                                <span className="font-medium">{t.trader === me ? "you" : short(t.trader)}</span>
                                <span className="text-muted">{t.action}</span>
                                {t.isLong !== null && t.leverage !== null && <SideBadge isLong={t.isLong} leverage={t.leverage} />}
                              </span>
                              <span className="block text-label text-muted">{t.time ? ago(t.time) : "just now"}</span>
                            </span>
                            {t.sizeUsd !== null && <span className="text-body font-semibold tabular-nums">{usd(t.sizeUsd)}</span>}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                {tab === "about" && (
                  <div className="flex flex-col gap-2">
                    <Details
                      rows={[
                        { label: "pyth price", value: price ? `${formatUsd(price.priceUsd)} · ${price.isPaused ? "paused" : ago(price.publishTime)}` : "—" },
                        ...(s
                          ? [
                              { label: "funding", value: fundingLabel(s.fundingPerHour) },
                              { label: "open interest", value: `${usdCompact(s.longOiUsd)} long · ${usdCompact(s.shortOiUsd)} short` },
                              { label: "cap per side", value: `${usdCompact(s.oiCapUsd)} · pool ${usdCompact(s.poolTvlUsd)}` },
                              { label: "fees", value: `${(s.feeBps / 100).toFixed(2)}% to open and to close` },
                              { label: "leverage", value: `up to ${s.maxLeverage}x · min ${usd(s.minCollateralUsd)}` },
                            ]
                          : []),
                        { label: "settles", value: "flick_perps on solana devnet, pyth price ± confidence" },
                        { label: "chart", value: "coinbase spot candles, for reference" },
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
                          <ExternalLink size={16} strokeWidth={1.5} />
                        </span>
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>
          </ScrollArea>

          <div className="pb-safe relative flex shrink-0 gap-1 border-t border-border px-2 pt-1.5 pb-1.5">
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
        </>
      )}
    </Sheet>
  );
}
