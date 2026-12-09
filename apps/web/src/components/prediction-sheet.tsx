"use client";

import type { MotionValue } from "framer-motion";
import { Check, ExternalLink, Share, X } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useState } from "react";

import { TIMEFRAMES, type Candle, type Timeframe } from "@/app/api/candles/route";
import type { HistoryPoint } from "@/app/api/history/route";
import type { PredictionActivity } from "@/app/api/market/route";
import { useFollowing } from "@/hooks/use-following";
import type { TradePrefs } from "@/hooks/use-trade-prefs";
import { formatUsd } from "@/lib/assets";
import { addressGradient } from "@/lib/colors";
import { resolveCreatorMarket } from "@/lib/create-market-client";
import type { PredictionCard } from "@/lib/feed-types";
import { devnetExplorerTxUrl } from "@/lib/flick";
import { assetLogo, VENUE_LOGOS } from "@/lib/logos";
import { buildShareUrl } from "@/lib/social";
import { ago, predictionOrderDetails, usd, utcDateTime } from "@/lib/trade-details";

import { CandleChart } from "./candle-chart";
import { Details } from "./details";
import { useHandles } from "./handles-provider";
import { Avatar, explorer, SideBadge, Tabs } from "./market-bits";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { useSettings } from "./settings-provider";
import { Sheet } from "./sheet";
import { TakesTab, type MirrorAction } from "./takes-tab";
import { useToast } from "./toast";
import { useFlickWallet } from "./WalletProvider";

const HEIGHT_FRACTION = 0.9;
const ACTIVITY_POLL_MS = 12_000;
type Tab = "overview" | "takes" | "holders";

const pct = (v: number) => (v > 0 && v < 0.005 ? "<1%" : `${Math.round(v * 100)}%`);

function VenueBars({ card }: { card: PredictionCard }) {
  const rows = [
    { name: "flick", yes: card.probYes, logo: null as string | null, url: null as string | null },
    ...card.venues.map((v) => ({ name: v.venue, yes: v.yes, logo: VENUE_LOGOS[v.venue], url: v.url })),
  ];
  return (
    <div className="px-2">
      <div className="inset-group flex flex-col gap-1.5 p-2">
        <p className="text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Market Comparison (Yes)</p>
        {rows.map((r) => (
          <div key={r.name} className="flex items-center gap-1.25">
            <span className="flex w-[86px] shrink-0 items-center gap-0.75 text-[13px] font-semibold text-text">
              {r.logo && <Image src={r.logo} alt="" width={16} height={16} className="size-[16px] rounded-full" />}
              {r.url ? (
                <a href={r.url} target="_blank" rel="noreferrer" className="truncate underline">
                  {r.name}
                </a>
              ) : (
                <span className="truncate">{r.name}</span>
              )}
            </span>
            <div className="h-[6px] flex-1 overflow-hidden rounded-full bg-fill">
              <div
                className={`h-full rounded-full ${r.name === "flick" ? "bg-accent" : "bg-muted/60"}`}
                style={{ width: `${Math.max(2, Math.round(r.yes * 100))}%` }}
              />
            </div>
            <span className="w-[38px] shrink-0 text-right text-[13px] font-semibold text-text tabular-nums">{pct(r.yes)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function marketLogo(card: PredictionCard): string | null {
  return card.event?.homeBadge ?? card.external?.image ?? assetLogo(card.symbol);
}

/**
 * Apple Stocks / Apple News-inspired Prediction Detail sheet:
 * - Clean header with Share & Close circular buttons
 * - Smooth area line chart (never cluttered default candlesticks) or clean Venue Comparison card
 * - 3 calm sections: Overview (2x2 key metrics + resolution terms), Takes (SPL Memo), Holders (+ recent swaps)
 * - Cohesive tinted Apple Yes / No execution bar
 */
export function PredictionSheet({
  open,
  onClose,
  progress,
  card,
  spotUsd,
  prefs,
  onTrade,
  onSelectTrader,
  onMirrorFade,
  onResolved,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  card: PredictionCard | null;
  spotUsd: number | undefined;
  prefs: TradePrefs;
  onTrade: (card: PredictionCard, direction: "left" | "right") => void;
  onSelectTrader: (wallet: string) => void;
  onMirrorFade: (card: PredictionCard, action: MirrorAction) => void;
  onResolved?: () => void;
}) {
  const [tab, setTab] = useState<Tab>("overview");
  const [tf, setTf] = useState<Timeframe>("1h");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [activity, setActivity] = useState<PredictionActivity | null>(null);
  const [activityError, setActivityError] = useState(false);
  const [resolving, setResolving] = useState<"yes" | "no" | null>(null);
  const wallet = useFlickWallet();
  const { publicKey } = wallet;
  const { isFollowing } = useFollowing();
  const { labelOf, avatarText } = useHandles();
  const { slippageBps } = useSettings().settings;
  const toast = useToast();
  const me = publicKey?.toBase58();
  const symbol = card?.strikeUsd !== null ? card?.symbol : null;
  const token = card?.external?.historyToken ?? null;
  const pda = card?.marketPda;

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
    const t = setInterval(() => void load(), 15_000);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [open, symbol, tf]);

  useEffect(() => {
    if (!open || !token) return;
    let stopped = false;
    setHistory([]);
    fetch(`/api/history?token=${token}`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<HistoryPoint[]>) : []))
      .then((h) => !stopped && setHistory(h))
      .catch(() => undefined);
    return () => {
      stopped = true;
    };
  }, [open, token]);

  const loadActivity = useCallback(async () => {
    if (!pda) return;
    try {
      const res = await fetch(`/api/market?pm=${pda}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as PredictionActivity;
      setActivity(body);
      setActivityError(false);
    } catch {
      setActivityError(true);
    }
  }, [pda]);

  useEffect(() => {
    if (!open || !pda) return;
    setActivity(null);
    setTab("overview");
    void loadActivity();
    const t = setInterval(() => void loadActivity(), ACTIVITY_POLL_MS);
    return () => clearInterval(t);
  }, [open, pda, loadActivity]);

  const historyCandles = useMemo<Candle[]>(() => history.map(([t, p]) => [t, p, p, p, p, 0]), [history]);

  if (!card) {
    return <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="market">{null}</Sheet>;
  }

  const yes = card.probYes;
  const holders = activity?.holders ?? [];
  const takes = activity?.takes ?? [];
  const myHolder = me ? holders.find((h) => h.owner === me) : undefined;

  const share = async () => {
    const url = buildShareUrl(window.location.origin, {
      cardId: card.id,
      title: card.question,
      kind: "prediction",
      side: myHolder?.side,
      prob: yes,
      ref: me,
    });
    const text = myHolder
      ? `${myHolder.side.toUpperCase()} on "${card.question}" (${pct(yes)} yes) on flick`
      : `${card.question} (${pct(yes)} yes) on flick`;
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

  const isCreator = Boolean(me && card.creator && card.creator === me);
  const canCreatorResolve = isCreator && Date.now() / 1000 >= card.expiryTs;

  const handleCreatorResolve = async (side: "yes" | "no") => {
    if (!canCreatorResolve || resolving) return;
    setResolving(side);
    const pending = toast.show({ tone: "neutral", text: `resolving ${side.toUpperCase()}…`, spinner: true });
    try {
      const sig = await resolveCreatorMarket({
        connection: wallet.connection,
        wallet,
        marketPda: card.marketPda,
        side,
      });
      toast.hide(pending);
      toast.show({
        tone: "long",
        text: `resolved ${side.toUpperCase()}`,
        link: { label: "view tx", href: devnetExplorerTxUrl(sig) },
        autoDismissMs: 3500,
      });
      onResolved?.();
      onClose();
    } catch (err) {
      toast.hide(pending);
      const { diagnoseTxError } = await import("@/lib/tx-error");
      const diag = diagnoseTxError(err, {
        domain: "prediction",
        fallbackTitle: "Couldn't resolve market",
      });
      const runFix = async () => {
        if (diag.fixKind === "fund_sol" || diag.fixKind === "fund_usdc") {
          const funding = toast.show({ tone: "neutral", text: "claiming devnet SOL…", spinner: true });
          try {
            await wallet.fundWallet();
            toast.hide(funding);
            void handleCreatorResolve(side);
          } catch {
            toast.hide(funding);
            toast.show({
              tone: "short",
              text: "Devnet faucet is busy",
              detail: "Tap to try again.",
              action: { label: "Retry", onPress: () => void runFix() },
            });
          }
          return;
        }
        if (diag.fixKind === "refresh_feed" || diag.fixKind === "check_tx") {
          onResolved?.();
          toast.show({ tone: "neutral", text: "refreshed market status", autoDismissMs: 2200 });
          return;
        }
        void handleCreatorResolve(side);
      };
      toast.show({
        tone: "short",
        text: diag.title,
        detail: diag.detail,
        link: diag.signature ? { label: "check tx", href: devnetExplorerTxUrl(diag.signature) } : undefined,
        action: { label: diag.actionLabel, onPress: () => void runFix() },
      });
    } finally {
      setResolving(null);
    }
  };

  const category = card.event
    ? card.event.sport
    : card.external
      ? card.external.category
      : card.community
        ? "Community"
        : card.symbol
          ? `${card.symbol} Price`
          : "Prediction";

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="market">
      {/* Clean Apple Header */}
      <div className="flex shrink-0 items-start gap-1.5 px-2 pt-0.5 pb-1.5">
        <Avatar logo={marketLogo(card)} text={(card.symbol ?? card.question).slice(0, 1)} size={40} />
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] leading-[21px] font-bold tracking-[-0.02em] text-balance text-text">{card.question}</h2>
          <p className="mt-0.25 truncate text-[12px] font-medium text-muted">
            {`${category} · ${card.expiryTs * 1000 > Date.now() ? `Ends ${utcDateTime(card.expiryTs)}` : "Resolving"}`}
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
          {/* Hero Probability */}
          <div className="px-2">
            <div className="flex items-baseline gap-1.5">
              <p className="text-[40px] leading-[44px] font-bold tracking-[-0.035em] text-text tabular-nums">{pct(yes)}</p>
              <span className="text-[15px] font-medium text-muted">chance of Yes</span>
            </div>
            <p className="mt-0.5 text-[14px] font-medium text-muted tabular-nums">
              <span className="text-long">{`Yes ${Math.round(yes * 100)}¢`}</span>
              {" · "}
              <span className="text-short">{`No ${Math.round((1 - yes) * 100)}¢`}</span>
              {" · Pays $1 if right"}
            </p>
          </div>

          {/* Smooth Line Chart or Venue Comparison */}
          {symbol && card.strikeUsd !== null ? (
            <div className="px-2">
              <div className="inset-group py-1.5">
                <CandleChart
                  candles={candles}
                  live={spotUsd ?? null}
                  tf={tf}
                  mode="line"
                  reference={{ value: card.strikeUsd, label: `Strike ${formatUsd(card.strikeUsd)}` }}
                />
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
                </div>
              </div>
            </div>
          ) : token && historyCandles.length > 1 ? (
            <div className="px-2">
              <div className="inset-group py-1.5">
                <CandleChart candles={historyCandles} live={yes} tf="6h" mode="line" format={pct} />
                <p className="mt-1 px-2 text-[11px] font-medium text-muted">Polymarket 7-day Yes probability</p>
              </div>
            </div>
          ) : (
            <VenueBars card={card} />
          )}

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
                {card.pendingReview && (
                  <div className="inset-group px-2 py-1.5 text-[13px] font-medium text-muted">
                    Direct share link · Pending admin eligibility check before joining the public feed.
                  </div>
                )}

                {canCreatorResolve && (
                  <div className="inset-group flex flex-col gap-1.5 p-2">
                    <p className="text-[12px] font-semibold tracking-[0.03em] text-accent uppercase">Creator Settlement</p>
                    <p className="text-[13px] text-muted">This market has closed. Settle the final outcome on-chain:</p>
                    <div className="flex gap-1">
                      <Pressable
                        disabled={resolving !== null}
                        onClick={() => void handleCreatorResolve("yes")}
                        className="flex h-[40px] flex-1 items-center justify-center rounded-full bg-long text-[14px] font-semibold text-on-long disabled:opacity-50"
                      >
                        {resolving === "yes" ? "Resolving…" : "Resolve YES"}
                      </Pressable>
                      <Pressable
                        disabled={resolving !== null}
                        onClick={() => void handleCreatorResolve("no")}
                        className="flex h-[40px] flex-1 items-center justify-center rounded-full bg-short text-[14px] font-semibold text-white disabled:opacity-50"
                      >
                        {resolving === "no" ? "Resolving…" : "Resolve NO"}
                      </Pressable>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1">
                  <div className="inset-group rounded-tile p-1.5">
                    <p className="text-[11px] font-semibold tracking-[0.03em] text-muted uppercase">Pool Liquidity</p>
                    <p className="mt-0.5 text-[16px] font-bold text-text tabular-nums">
                      {card.liquidityUsd !== null ? usd(card.liquidityUsd) : "—"}
                    </p>
                    <p className="text-[11px] text-muted">$PREDICT pm-AMM</p>
                  </div>
                  <div className="inset-group rounded-tile p-1.5">
                    <p className="text-[11px] font-semibold tracking-[0.03em] text-muted uppercase">Settlement</p>
                    {card.creator ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onSelectTrader(card.creator!)}
                          className="mt-0.5 block truncate text-left text-[15px] font-bold text-text underline decoration-border"
                        >
                          {isCreator ? `${labelOf(card.creator, me)} (Creator)` : labelOf(card.creator, me)}
                        </button>
                        <p className="text-[11px] text-muted">1% creator fee</p>
                      </>
                    ) : (
                      <>
                        <p className="mt-0.5 text-[15px] font-bold text-text">
                          {card.resolverBacked ? "Trustless Pyth" : "Flick Keeper"}
                        </p>
                        <p className="text-[11px] text-muted">{card.resolverBacked ? "Zero admin key" : "Official result"}</p>
                      </>
                    )}
                  </div>
                </div>

                <Details rows={predictionOrderDetails(card, prefs.sizeUsd, slippageBps)} />

                {card.external && (
                  <a
                    href={card.external.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inset-group flex items-center justify-between px-2 py-1.5 text-[14px]"
                  >
                    <span className="flex items-center gap-1">
                      <Avatar logo={VENUE_LOGOS[card.external.source]} text={card.external.source.slice(0, 1)} size={28} />
                      <span className="font-semibold text-text">
                        {card.external.source === "panta" ? "Powered by Panta" : `View on ${card.external.source}`}
                      </span>
                    </span>
                    <ExternalLink size={15} strokeWidth={2} className="text-accent" />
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
                  marketKey={card.marketPda}
                  takes={takes}
                  myPositionLabel={myHolder ? `${myHolder.shares.toFixed(1)} ${myHolder.side}` : null}
                  onPosted={() => void loadActivity()}
                  onSelectTrader={onSelectTrader}
                  onMirrorFade={(action) => onMirrorFade(card, action)}
                />
              )
            )}

            {tab === "holders" && (
              !activity ? (
                <div className="inset-group px-2 py-2 text-[14px] text-muted">
                  {activityError ? "Couldn't load holders right now." : "Loading on-chain holders…"}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <div>
                    <p className="mb-1 px-0.5 text-[12px] font-semibold tracking-[0.03em] text-muted uppercase">
                      {`Holders · ${holders.filter((h) => h.side === "yes").length} Yes · ${holders.filter((h) => h.side === "no").length} No`}
                    </p>
                    {holders.length === 0 ? (
                      <div className="inset-group px-2 py-2 text-[14px] text-muted">No holders yet.</div>
                    ) : (
                      <ul className="inset-group divide-y divide-border px-2">
                        {holders.map((h) => (
                          <li key={`${h.owner}-${h.side}`}>
                            <button
                              type="button"
                              onClick={() => onSelectTrader(h.owner)}
                              className="flex w-full items-center gap-1.25 py-1.25 text-left"
                            >
                              <Avatar text={avatarText(h.owner)} background={addressGradient(h.owner)} size={34} />
                              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-0.75 text-[14px] font-semibold text-text">
                                {labelOf(h.owner, me)}
                                <SideBadge up={h.side === "yes"}>{h.side}</SideBadge>
                                {isFollowing(h.owner) && (
                                  <span className="rounded-full bg-accent/18 px-1 py-[1px] text-[11px] font-semibold text-accent">Following</span>
                                )}
                              </span>
                              <span className="text-right tabular-nums">
                                <span className="block text-[14px] font-semibold text-text">{h.shares.toFixed(1)}</span>
                                <span className="block text-[12px] text-muted">{usd(h.shares * (h.side === "yes" ? yes : 1 - yes))}</span>
                              </span>
                            </button>
                          </li>
                        ))}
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
                              onClick={() => onSelectTrader(t.trader)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <span className="flex flex-wrap items-center gap-0.75 text-[13px]">
                                <span className="font-semibold text-text">{labelOf(t.trader, me)}</span>
                                <span className="text-muted">{t.action}</span>
                                <SideBadge up={t.side === "yes"}>{`${t.shares.toFixed(1)} ${t.side}`}</SideBadge>
                              </span>
                              <span className="block text-[11px] text-muted">{t.time ? ago(t.time) : "Just now"}</span>
                            </button>
                            <a
                              href={explorer("tx", t.signature)}
                              target="_blank"
                              rel="noreferrer"
                              className="shrink-0 text-[13px] font-semibold text-text tabular-nums"
                            >
                              {t.usd !== null ? usd(t.usd) : "Tx ↗"}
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
          className="flex h-[50px] flex-1 items-center justify-center gap-0.75 rounded-full border border-short/30 bg-short/16 text-[15px] font-semibold text-short"
          onClick={() => onTrade(card, "left")}
        >
          <X size={16} strokeWidth={2.4} aria-hidden />
          <span>{`No ${Math.round((1 - yes) * 100)}¢ · $${prefs.sizeUsd}`}</span>
        </Pressable>
        <Pressable
          className="flex h-[50px] flex-1 items-center justify-center gap-0.75 rounded-full border border-long/30 bg-long/16 text-[15px] font-semibold text-long"
          onClick={() => onTrade(card, "right")}
        >
          <Check size={16} strokeWidth={2.5} aria-hidden />
          <span>{`Yes ${Math.round(yes * 100)}¢ · $${prefs.sizeUsd}`}</span>
        </Pressable>
      </div>
    </Sheet>
  );
}
