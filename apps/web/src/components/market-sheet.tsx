"use client";

import { getMarketPda, type PythPriceSnapshot } from "@flick/sdk";
import NumberFlow from "@number-flow/react";
import type { MotionValue } from "framer-motion";
import { ArrowDownLeft, ArrowUpRight, CandlestickChart, ExternalLink, LineChart, Share, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { TIMEFRAMES, type Candle, type Timeframe } from "@/app/api/candles/route";
import type { MarketActivity } from "@/app/api/market/route";
import { useFollowing } from "@/hooks/use-following";
import type { TradePrefs } from "@/hooks/use-trade-prefs";
import { ASSETS, formatUsd } from "@/lib/assets";
import { addressGradient } from "@/lib/colors";
import type { PerpCard } from "@/lib/feed-types";
import { priceFormat } from "@/lib/format";
import { assetLogo } from "@/lib/logos";
import { buildShareUrl } from "@/lib/social";
import { ago, fundingLabel, usd, usdCompact } from "@/lib/trade-details";

import { CandleChart } from "./candle-chart";
import { Details } from "./details";
import { useHandles } from "./handles-provider";
import { Avatar, explorer, SideBadge, signedUsd as signed, Tabs } from "./market-bits";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { Sheet } from "./sheet";
import { TakesTab, type MirrorAction } from "./takes-tab";
import { useToast } from "./toast";
import { useFlickWallet } from "./WalletProvider";

const HEIGHT_FRACTION = 0.9;
const CANDLE_POLL_MS = 15_000;
const ACTIVITY_POLL_MS = 12_000;
type Tab = "overview" | "takes" | "holders";

/**
 * Apple Stocks-inspired Perp Detail sheet:
 * - Clean elevated header (no smeared radial glow) with circular Share & Close buttons
 * - Smooth area line chart by default (with optional Candlesticks toggle) inside an inset card
 * - 3 calm sections: Overview (2x2 key metrics + terms + Phoenix), Takes (SPL Memo), Holders (+ recent trades)
 * - Cohesive tinted Apple execution dock matching the main feed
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
  const [tf, setTf] = useState<Timeframe>("1h");
  const [mode, setMode] = useState<"candles" | "line">("line");
  const [tab, setTab] = useState<Tab>("overview");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [activity, setActivity] = useState<MarketActivity | null>(null);
  const [activityError, setActivityError] = useState(false);
  const { publicKey } = useFlickWallet();
  const { isFollowing } = useFollowing();
  const { labelOf, avatarText } = useHandles();
  const toast = useToast();
  const me = publicKey?.toBase58();

  const symbol = card?.symbol;
  const marketId = card?.marketId;

  useEffect(() => {
    if (!open || !symbol) return;
    let stopped = false;
    const load = () =>
      fetch(`/api/candles?symbol=${symbol}&tf=${tf}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<Candle[]>) : null))
        .then((c) => c && !stopped && setCandles(c))
        .catch(() => undefined);
    setCandles([]);
    void load();
    const t = setInterval(() => void load(), CANDLE_POLL_MS);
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
    setTab("overview");
    void loadActivity();
    const t = setInterval(() => void loadActivity(), ACTIVITY_POLL_MS);
    return () => clearInterval(t);
  }, [open, marketId, loadActivity]);

  const live = price && !price.isPaused ? price.priceUsd : null;
  const open24h = card?.open24hUsd ?? null;
  const changeUsd = live && open24h ? live - open24h : null;
  const changePct = changeUsd !== null && open24h ? changeUsd / open24h : null;
  const s = card?.stats ?? null;
  const holders = activity?.holders ?? [];
  const takes = activity?.takes ?? [];
  const myHolder = me ? holders.find((h) => h.owner === me) : undefined;

  const pnl = (h: MarketActivity["holders"][number]) =>
    live && h.entryUsd > 0 ? h.sizeUsd * ((live - h.entryUsd) / h.entryUsd) * (h.isLong ? 1 : -1) : null;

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
      // Dismissed.
    }
  };

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="market">
      {card && (
        <>
          {/* Clean Apple Header */}
          <div className="flex shrink-0 items-center gap-1.5 px-2 pt-0.5 pb-1.5">
            <Avatar logo={assetLogo(card.symbol)} text={card.symbol.slice(0, 1)} size={40} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[18px] leading-[22px] font-bold tracking-[-0.02em] text-text">
                {card.symbol}
              </h2>
              <p className="truncate text-[12px] font-medium text-muted">
                {`${ASSETS[card.symbol].name} Perpetual${s ? ` · up to ${s.maxLeverage}x` : ""}`}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Pressable aria-label="share" className="flex size-[32px] items-center justify-center rounded-full bg-fill text-text" onClick={() => void share()}>
                <Share size={15} strokeWidth={2} />
              </Pressable>
              <Pressable aria-label="close" className="flex size-[32px] items-center justify-center rounded-full bg-fill text-muted" onClick={onClose}>
                <X size={16} strokeWidth={2.2} />
              </Pressable>
            </div>
          </div>

          <ScrollArea className="flex-1">
            <div className="flex flex-col gap-2 pb-4">
              {/* Hero Price + Clean Apple Stocks Chart Card */}
              <div className="px-2">
                <p className="text-[40px] leading-[44px] font-bold tracking-[-0.035em] text-text tabular-nums">
                  {live ? <NumberFlow value={live} format={priceFormat(card.open24hUsd ?? live)} locales="en-US" /> : "—"}
                </p>
                <p className={`mt-0.5 text-[14px] font-medium tabular-nums ${changeUsd === null ? "text-muted" : changeUsd >= 0 ? "text-long" : "text-short"}`}>
                  {changeUsd === null || changePct === null
                    ? "24h change unavailable"
                    : `${changeUsd >= 0 ? "+" : "−"}${formatUsd(Math.abs(changeUsd))} (${changePct >= 0 ? "+" : ""}${(changePct * 100).toFixed(2)}%)`}
                  {changeUsd !== null && <span className="text-muted"> past 24h</span>}
                </p>
              </div>

              <div className="px-2">
                <div className="inset-group py-1.5">
                  <CandleChart candles={candles} live={live} tf={tf} mode={mode} />
                  <div className="mt-1.5 flex items-center gap-0.5 px-1.5">
                    {(Object.keys(TIMEFRAMES) as Timeframe[]).map((k) => (
                      <Pressable
                        key={k}
                        aria-pressed={tf === k}
                        onClick={() => setTf(k)}
                        className={`h-[30px] flex-1 rounded-full text-[12px] font-semibold uppercase ${
                          tf === k ? "bg-surface text-text" : "text-muted"
                        }`}
                      >
                        {k}
                      </Pressable>
                    ))}
                    <Pressable
                      aria-label={mode === "candles" ? "show line chart" : "show candles"}
                      className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-fill text-muted"
                      onClick={() => setMode(mode === "candles" ? "line" : "candles")}
                    >
                      {mode === "candles" ? <LineChart size={15} strokeWidth={2} /> : <CandlestickChart size={15} strokeWidth={2} />}
                    </Pressable>
                  </div>
                </div>
              </div>

              {/* 3 Clean Apple Sections */}
              <Tabs
                tabs={["overview", "takes", "holders"] as const}
                value={tab}
                onChange={setTab}
                label={(k) =>
                  k === "overview"
                    ? "Overview"
                    : k === "takes"
                      ? takes.length > 0
                        ? `Takes (${takes.length})`
                        : "Takes"
                      : activity
                        ? `Holders (${holders.length})`
                        : "Holders"
                }
              />

              <div role="tabpanel" className="px-2">
                {tab === "overview" && (
                  <div className="flex flex-col gap-2">
                    {s && (
                      <div className="grid grid-cols-2 gap-1">
                        <div className="inset-group rounded-tile p-1.5">
                          <p className="text-[11px] font-semibold tracking-[0.03em] text-muted uppercase">Open Interest</p>
                          <p className="mt-0.5 text-[16px] font-bold text-text tabular-nums">{usdCompact(s.longOiUsd + s.shortOiUsd)}</p>
                          <p className="text-[11px] text-muted tabular-nums">{`${usdCompact(s.longOiUsd)} L · ${usdCompact(s.shortOiUsd)} S`}</p>
                        </div>
                        <div className="inset-group rounded-tile p-1.5">
                          <p className="text-[11px] font-semibold tracking-[0.03em] text-muted uppercase">Funding</p>
                          <p className="mt-0.5 truncate text-[15px] font-bold text-text tabular-nums">{fundingLabel(s.fundingPerHour)}</p>
                          <p className="text-[11px] text-muted">Accrues continuously</p>
                        </div>
                      </div>
                    )}

                    <Details
                      rows={[
                        { label: "Pyth Oracle", value: price ? `${formatUsd(price.priceUsd)} · ${price.isPaused ? "paused" : ago(price.publishTime)}` : "—" },
                        ...(s
                          ? [
                              { label: "Pool Liquidity", value: `${usdCompact(s.poolTvlUsd)} · cap ${usdCompact(s.oiCapUsd)}/side` },
                              { label: "Fees", value: `${(s.feeBps / 100).toFixed(2)}% open / close` },
                              { label: "Limits", value: `Up to ${s.maxLeverage}x · min ${usd(s.minCollateralUsd)}` },
                            ]
                          : []),
                        { label: "Execution", value: "flick_perps on Solana · Pyth ± conf" },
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
                          <span className="block text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Phoenix Mainnet Mark</span>
                          <span className="font-semibold text-text tabular-nums">{`${card.symbol} ${formatUsd(phoenixMark)}`}</span>
                        </span>
                        <span className="flex items-center gap-0.5 text-[13px] font-semibold text-accent">
                          View
                          <ExternalLink size={14} strokeWidth={2} />
                        </span>
                      </a>
                    )}
                  </div>
                )}

                {tab === "takes" && (
                  !activity ? (
                    <div className="inset-group px-2 py-2 text-[14px] text-muted">
                      {activityError ? "Couldn't load takes right now." : "Loading on-chain takes…"}
                    </div>
                  ) : (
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
                  )
                )}

                {tab === "holders" && (
                  !activity ? (
                    <div className="inset-group px-2 py-2 text-[14px] text-muted">
                      {activityError ? "Couldn't load holders right now." : "Loading on-chain positions…"}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      <div>
                        <p className="mb-1 px-0.5 text-[12px] font-semibold tracking-[0.03em] text-muted uppercase">
                          {`Open Positions · ${holders.filter((h) => h.isLong).length} Long · ${holders.filter((h) => !h.isLong).length} Short`}
                        </p>
                        {holders.length === 0 ? (
                          <div className="inset-group px-2 py-2 text-[14px] text-muted">No open positions yet.</div>
                        ) : (
                          <ul className="inset-group divide-y divide-border px-2">
                            {holders.map((h) => {
                              const p = pnl(h);
                              return (
                                <li key={h.owner}>
                                  <button
                                    type="button"
                                    onClick={() => onSelectTrader(h.owner)}
                                    className="flex w-full items-center gap-1.25 py-1.25 text-left"
                                  >
                                    <Avatar text={avatarText(h.owner)} background={addressGradient(h.owner)} size={34} />
                                    <span className="min-w-0 flex-1">
                                      <span className="flex flex-wrap items-center gap-0.75 text-[14px] font-semibold text-text">
                                        {labelOf(h.owner, me)}
                                        <SideBadge up={h.isLong}>{`${h.leverage}x ${h.isLong ? "long" : "short"}`}</SideBadge>
                                        {isFollowing(h.owner) && (
                                          <span className="rounded-full bg-accent/18 px-1 py-[1px] text-[11px] font-semibold text-accent">Following</span>
                                        )}
                                      </span>
                                      <span className="block text-[12px] text-muted tabular-nums">{`Entry ${formatUsd(h.entryUsd)}`}</span>
                                    </span>
                                    <span className="text-right tabular-nums">
                                      <span className="block text-[14px] font-semibold text-text">{usd(h.sizeUsd)}</span>
                                      <span className={`block text-[12px] font-medium ${p === null ? "text-muted" : p >= 0 ? "text-long" : "text-short"}`}>
                                        {p === null ? "—" : signed(p)}
                                      </span>
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>

                      {activity.trades.length > 0 && (
                        <div>
                          <p className="mb-1 px-0.5 text-[12px] font-semibold tracking-[0.03em] text-muted uppercase">Recent Activity</p>
                          <ul className="inset-group divide-y divide-border px-2">
                            {activity.trades.slice(0, 6).map((t) => (
                              <li key={t.signature} className="flex items-center justify-between gap-1.5 py-1.25">
                                <button
                                  type="button"
                                  onClick={() => t.trader && onSelectTrader(t.trader)}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <span className="flex flex-wrap items-center gap-0.75 text-[13px]">
                                    <span className="font-semibold text-text">{labelOf(t.trader, me)}</span>
                                    <span className="text-muted">{t.action}</span>
                                    {t.isLong !== null && t.leverage !== null && (
                                      <SideBadge up={t.isLong}>{`${t.leverage}x ${t.isLong ? "long" : "short"}`}</SideBadge>
                                    )}
                                  </span>
                                  <span className="block text-[11px] text-muted">{t.time ? ago(t.time) : "Just now"}</span>
                                </button>
                                <a
                                  href={explorer("tx", t.signature)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="shrink-0 text-[13px] font-semibold text-text tabular-nums"
                                >
                                  {t.sizeUsd !== null ? usd(t.sizeUsd) : "Tx ↗"}
                                </a>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )
                )}
              </div>
            </div>
          </ScrollArea>

          {/* Calm Tinted Apple Execution Bar */}
          <div className="pb-safe flex shrink-0 gap-1.25 border-t border-border px-2 py-1.5">
            <Pressable
              className="flex h-[50px] flex-1 items-center justify-center gap-0.75 rounded-full border border-short/30 bg-short/16 text-[15px] font-semibold text-short disabled:opacity-40"
              disabled={!price || price.isPaused}
              onClick={() => onTrade(card, "left")}
            >
              <ArrowDownLeft size={16} strokeWidth={2.3} aria-hidden />
              <span>{`Short $${prefs.sizeUsd} · ${prefs.leverage}x`}</span>
            </Pressable>
            <Pressable
              className="flex h-[50px] flex-1 items-center justify-center gap-0.75 rounded-full border border-long/30 bg-long/16 text-[15px] font-semibold text-long disabled:opacity-40"
              disabled={!price || price.isPaused}
              onClick={() => onTrade(card, "right")}
            >
              <ArrowUpRight size={16} strokeWidth={2.3} aria-hidden />
              <span>{`Long $${prefs.sizeUsd} · ${prefs.leverage}x`}</span>
            </Pressable>
          </div>
        </>
      )}
    </Sheet>
  );
}
