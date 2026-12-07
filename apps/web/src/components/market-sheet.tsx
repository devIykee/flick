"use client";

import { getMarketPda, type PythPriceSnapshot } from "@flick/sdk";
import NumberFlow from "@number-flow/react";
import type { MotionValue } from "framer-motion";
import { CandlestickChart, ExternalLink, LineChart, Share, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { TIMEFRAMES, type Candle, type Timeframe } from "@/app/api/candles/route";
import type { MarketActivity } from "@/app/api/market/route";
import { useFollowing } from "@/hooks/use-following";
import type { TradePrefs } from "@/hooks/use-trade-prefs";
import { ASSETS, formatUsd } from "@/lib/assets";
import { ASSET_SOLID, addressGradient } from "@/lib/colors";
import { assetLogo } from "@/lib/logos";
import type { PerpCard } from "@/lib/feed-types";
import { priceFormat } from "@/lib/format";
import { buildShareUrl } from "@/lib/social";
import { ago, fundingLabel, usd, usdCompact } from "@/lib/trade-details";

import { CandleChart } from "./candle-chart";
import { Details } from "./details";
import { Avatar, explorer, shortAddress as short, SideBadge, signedUsd as signed, Tabs } from "./market-bits";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { Sheet } from "./sheet";
import { TakesTab, type MirrorAction } from "./takes-tab";
import { useToast } from "./toast";
import { useFlickWallet } from "./WalletProvider";

const HEIGHT_FRACTION = 0.92;
const ICON = { size: 20, strokeWidth: 1.5 } as const;
const ACTIVITY_POLL_MS = 10_000;
type Tab = "holders" | "feed" | "takes" | "about";

/**
 * The full market view behind a perp card (tap the card's chart), laid out like a trading app:
 * ticker and max leverage, live Pyth price with the 24h change, open interest, a candle or line
 * chart with price and time axes, then four tabs: Holders, Feed, Takes (100% on-chain Memo
 * skin-in-the-game thesis), and About.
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
  onSelectTrader,
  onMirrorFade,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  card: PerpCard | null;
  price: PythPriceSnapshot | undefined;
  phoenixMark: number | undefined;
  prefs: TradePrefs;
  onTrade: (card: PerpCard, direction: "left" | "right") => void;
  onSelectTrader: (wallet: string) => void;
  onMirrorFade: (card: PerpCard, action: MirrorAction) => void;
}) {
  const [tf, setTf] = useState<Timeframe>("15m");
  const [mode, setMode] = useState<"candles" | "line">("candles");
  const [tab, setTab] = useState<Tab>("holders");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [activity, setActivity] = useState<MarketActivity | null>(null);
  const [activityError, setActivityError] = useState(false);
  const { publicKey } = useFlickWallet();
  const { isFollowing } = useFollowing();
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

  const loadActivity = useCallback(async () => {
    if (marketId === undefined) return;
    try {
      const res = await fetch(`/api/market?id=${marketId}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as MarketActivity;
      setActivity(body);
      setActivityError(false);
    } catch {
      setActivityError(true);
    }
  }, [marketId]);

  useEffect(() => {
    if (!open || marketId === undefined) return;
    setActivity(null);
    void loadActivity();
    const t = setInterval(() => void loadActivity(), ACTIVITY_POLL_MS);
    return () => {
      clearInterval(t);
    };
  }, [open, marketId, loadActivity]);

  const live = price && price.priceUsd > 0 ? price.priceUsd : null;
  const s = card?.stats;
  const changeUsd = card?.open24hUsd && live ? live - card.open24hUsd : null;
  const changePct = changeUsd !== null && card?.open24hUsd ? changeUsd / card.open24hUsd : null;
  const me = publicKey?.toBase58();
  const holders = activity?.holders ?? [];
  const takes = activity?.takes ?? [];
  const myHolder = me ? holders.find((h) => h.owner === me) : undefined;
  const pnl = (h: MarketActivity["holders"][number]) =>
    live && h.entryUsd > 0 ? (h.isLong ? 1 : -1) * h.sizeUsd * (live / h.entryUsd - 1) : null;

  const share = async () => {
    if (!card) return;
    const myPnl = myHolder ? pnl(myHolder) : null;
    const url = buildShareUrl(window.location.origin, {
      cardId: card.id,
      title: `${card.symbol} perp`,
      kind: "perp",
      side: myHolder ? (myHolder.isLong ? "long" : "short") : undefined,
      price: live ? formatUsd(live) : undefined,
      lev: myHolder?.leverage,
      entry: myHolder ? formatUsd(myHolder.entryUsd) : undefined,
      pnl: myPnl !== null ? signed(myPnl) : undefined,
      ref: me,
    });
    const text = myHolder
      ? `${myHolder.leverage}x ${myHolder.isLong ? "long" : "short"} ${card.symbol} at ${formatUsd(myHolder.entryUsd)} on flick`
      : `${card.symbol} ${live ? formatUsd(live) : ""} on flick`.trim();
    try {
      if (navigator.share) await navigator.share({ title: "flick", text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        toast.show({ tone: "neutral", text: "receipt link copied", autoDismissMs: 2000 });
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
            <Avatar logo={assetLogo(card.symbol)} text={card.symbol.slice(0, 1)} size={48} />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-0.5 text-title font-bold">
                {card.symbol}
                {s && <span className="rounded-full bg-accent/20 px-0.5 text-label font-semibold text-accent">{`${s.maxLeverage}x`}</span>}
              </p>
              <p className="text-body text-muted">{`${ASSETS[card.symbol].name} perp`}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Pressable aria-label="share" className="flex size-[34px] items-center justify-center rounded-full bg-fill text-text" onClick={() => void share()}>
                <Share size={16} strokeWidth={2} />
              </Pressable>
              <Pressable aria-label="close" className="flex size-[34px] items-center justify-center rounded-full bg-fill text-muted" onClick={onClose}>
                <X size={16} strokeWidth={2.2} />
              </Pressable>
            </div>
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

              <Tabs
                tabs={["holders", "feed", "takes", "about"] as const}
                value={tab}
                onChange={setTab}
                label={(k) =>
                  k === "holders" && activity
                    ? `holders (${holders.length})`
                    : k === "takes" && activity && takes.length > 0
                      ? `takes (${takes.length})`
                      : k
                }
              />

              <div role="tabpanel" className="px-2">
                {tab !== "about" && !activity && (
                  <p className="py-2 text-body text-muted">{activityError ? "couldn't read the market right now." : "loading…"}</p>
                )}

                {tab === "holders" && activity && (
                  <>
                    <div className="flex items-center justify-between pb-1 text-body text-muted">
                      <span>{`${holders.filter((h) => h.isLong).length} long · ${holders.filter((h) => !h.isLong).length} short`}</span>
                      <span>tap wallet to profile</span>
                    </div>
                    {holders.length === 0 && <p className="py-2 text-body text-muted">no open positions yet. be the first.</p>}
                    <ul className="flex flex-col">
                      {holders.map((h) => {
                        const p = pnl(h);
                        return (
                          <li key={h.owner}>
                            <button
                              type="button"
                              onClick={() => onSelectTrader(h.owner)}
                              className="flex w-full items-center gap-1 py-1 text-left"
                            >
                              <Avatar text={h.owner.slice(0, 2)} background={addressGradient(h.owner)} />
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-0.5 text-body font-medium">
                                  {h.owner === me ? "you" : short(h.owner)}
                                  <SideBadge up={h.isLong}>{`${h.leverage}x ${h.isLong ? "long" : "short"}`}</SideBadge>
                                  {isFollowing(h.owner) && (
                                    <span className="rounded-full bg-accent/20 px-0.5 text-label text-accent">following</span>
                                  )}
                                </span>
                                <span className="block text-label text-muted tabular-nums">{`avg. entry ${formatUsd(h.entryUsd)}`}</span>
                              </span>
                              <span className="text-right tabular-nums">
                                <span className="block text-body font-semibold">{usd(h.sizeUsd)}</span>
                                <span className={`block text-label ${p === null ? "text-muted" : p >= 0 ? "text-long" : "text-short"}`}>
                                  {p === null ? "—" : signed(p)}
                                </span>
                              </span>
                            </button>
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
                        <li key={t.signature} className="flex items-center gap-1 py-1">
                          <button
                            type="button"
                            onClick={() => t.trader && onSelectTrader(t.trader)}
                            className="flex min-w-0 flex-1 items-center gap-1 text-left"
                          >
                            <Avatar text={t.trader.slice(0, 2)} background={addressGradient(t.trader)} />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-0.5 text-body">
                                <span className="font-medium">{t.trader === me ? "you" : short(t.trader)}</span>
                                <span className="text-muted">{t.action}</span>
                                {t.isLong !== null && t.leverage !== null && <SideBadge up={t.isLong}>{`${t.leverage}x ${t.isLong ? "long" : "short"}`}</SideBadge>}
                              </span>
                              <span className="block text-label text-muted">{t.time ? ago(t.time) : "just now"}</span>
                            </span>
                          </button>
                          <a
                            href={explorer("tx", t.signature)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-right text-body font-semibold tabular-nums"
                          >
                            {t.sizeUsd !== null ? usd(t.sizeUsd) : "tx ↗"}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                {tab === "takes" && activity && (
                  <TakesTab
                    marketKey={getMarketPda(card.marketId)[0].toBase58()}
                    takes={takes}
                    myPositionLabel={
                      myHolder ? `${myHolder.leverage}x ${myHolder.isLong ? "long" : "short"} · ${usd(myHolder.sizeUsd)}` : null
                    }
                    onPosted={() => void loadActivity()}
                    onSelectTrader={onSelectTrader}
                    onMirrorFade={(action) => onMirrorFade(card, action)}
                  />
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
                        className="inset-group flex items-center justify-between px-2 py-1.5 text-[14px]"
                      >
                        <span>
                          <span className="block text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Phoenix · Solana Mainnet</span>
                          <span className="font-semibold text-text tabular-nums">{`${card.symbol} ${formatUsd(phoenixMark)}`}</span>
                        </span>
                        <span className="flex items-center gap-0.5 text-[13px] font-semibold text-accent">
                          Trade
                          <ExternalLink size={14} strokeWidth={2} />
                        </span>
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>
          </ScrollArea>

          <div className="pb-safe relative flex shrink-0 gap-1.25 border-t border-border px-2 pt-1.5 pb-1.5">
            <Pressable
              className="h-[50px] flex-1 rounded-full bg-short text-[15px] font-semibold text-white disabled:opacity-50"
              style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.22)" }}
              disabled={!price || price.isPaused}
              onClick={() => onTrade(card, "left")}
            >
              {`Short $${prefs.sizeUsd} · ${prefs.leverage}x`}
            </Pressable>
            <Pressable
              className="h-[50px] flex-1 rounded-full bg-long text-[15px] font-semibold text-white disabled:opacity-50"
              style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.22)" }}
              disabled={!price || price.isPaused}
              onClick={() => onTrade(card, "right")}
            >
              {`Long $${prefs.sizeUsd} · ${prefs.leverage}x`}
            </Pressable>
          </div>
        </>
      )}
    </Sheet>
  );
}
