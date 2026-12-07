"use client";

import type { MotionValue } from "framer-motion";
import { ExternalLink, Share, X } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useState } from "react";

import { TIMEFRAMES, type Candle, type Timeframe } from "@/app/api/candles/route";
import type { HistoryPoint } from "@/app/api/history/route";
import type { PredictionActivity } from "@/app/api/market/route";
import { useFollowing } from "@/hooks/use-following";
import type { TradePrefs } from "@/hooks/use-trade-prefs";
import { formatUsd } from "@/lib/assets";
import { addressGradient } from "@/lib/colors";
import type { PredictionCard } from "@/lib/feed-types";
import { assetLogo, VENUE_LOGOS } from "@/lib/logos";
import { buildShareUrl } from "@/lib/social";
import { ago, predictionOrderDetails, usd, utcDateTime } from "@/lib/trade-details";

import { CandleChart } from "./candle-chart";
import { Details } from "./details";
import { Avatar, explorer, shortAddress, SideBadge, Tabs } from "./market-bits";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { Sheet } from "./sheet";
import { useSettings } from "./settings-provider";
import { TakesTab, type MirrorAction } from "./takes-tab";
import { useToast } from "./toast";
import { useFlickWallet } from "./WalletProvider";

const HEIGHT_FRACTION = 0.92;
const ACTIVITY_POLL_MS = 10_000;
type Tab = "holders" | "feed" | "takes" | "about";
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** The picture that names the market: team badge, the source's image, or the asset's logo. */
function marketLogo(card: PredictionCard): string | null {
  return card.event?.homeBadge ? `${card.event.homeBadge}/small` : (card.external?.image ?? assetLogo(card.symbol));
}

/** flick's price next to every other venue's for the same question, as bars on one 0–100% scale. */
function VenueBars({ card }: { card: PredictionCard }) {
  const rows = [{ venue: "flick", yes: card.probYes, url: "" }, ...card.venues];
  return (
    <div className="flex flex-col gap-1 px-2">
      {rows.map((v) => (
        <div key={v.venue} className="flex items-center gap-1 text-body">
          <span className="flex w-12 items-center gap-0.5 font-medium">
            {VENUE_LOGOS[v.venue] && (
              <Image src={VENUE_LOGOS[v.venue]!} alt="" width={16} height={16} className="size-2 rounded-[4px] bg-white/90 object-contain" />
            )}
            {v.venue}
          </span>
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-border">
            <div className={`h-full rounded-full ${v.venue === "flick" ? "bg-accent" : "bg-text"}`} style={{ width: `${v.yes * 100}%` }} />
          </div>
          <span className="w-5 text-right tabular-nums">{pct(v.yes)}</span>
        </div>
      ))}
      <p className="text-label text-muted">
        {card.venues.length > 0 ? "chance of yes on each venue now" : "no other venue lists this question yet"}
      </p>
    </div>
  );
}

/**
 * The trading view behind a prediction card (tap the middle of the card), with Holders, Feed,
 * skin-in-the-game on-chain Memo Takes, and About tabs.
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
}) {
  const [tab, setTab] = useState<Tab>("holders");
  const [tf, setTf] = useState<Timeframe>("1h");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [activity, setActivity] = useState<PredictionActivity | null>(null);
  const [activityError, setActivityError] = useState(false);
  const { publicKey } = useFlickWallet();
  const { isFollowing } = useFollowing();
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
    setTab("holders");
    void loadActivity();
    const t = setInterval(() => void loadActivity(), ACTIVITY_POLL_MS);
    return () => {
      clearInterval(t);
    };
  }, [open, pda, loadActivity]);

  // Polymarket's history as one-point "candles" so the shared chart draws it as a line.
  const historyCandles = useMemo<Candle[]>(() => history.map(([t, p]) => [t, p, p, p, p, 0]), [history]);

  if (!card) {
    return (
      <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="market">
        {null}
      </Sheet>
    );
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
      : `${card.question} · yes ${pct(yes)} on flick`;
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
  const category = card.event ? card.event.sport : card.external ? card.external.category : card.symbol ? `${card.symbol} price` : "prediction";

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="market">
      <div className="relative flex shrink-0 items-start gap-1 px-2 pb-1">
        <Avatar logo={marketLogo(card)} text={(card.symbol ?? card.question).slice(0, 1)} size={48} />
        <div className="min-w-0 flex-1">
          <p className="text-body font-semibold text-balance">{card.question}</p>
          <p className="mt-0.5 flex items-center gap-0.5 text-label whitespace-nowrap text-muted">
            <span className="rounded-full bg-accent/20 px-0.5 font-semibold text-accent">{category}</span>
            <span className="truncate">{card.expiryTs * 1000 > Date.now() ? `ends ${utcDateTime(card.expiryTs)}` : "resolving"}</span>
          </p>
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
              <p className="text-price font-bold tracking-tight tabular-nums">{pct(yes)}</p>
              <p className="text-body text-muted">
                <span className="text-long">{`yes ${Math.round(yes * 100)}¢`}</span>
                {" · "}
                <span className="text-short">{`no ${Math.round((1 - yes) * 100)}¢`}</span>
                {" · pays $1"}
              </p>
            </div>
            <div className="pt-1 text-right">
              <p className="text-title font-bold tabular-nums">{card.liquidityUsd !== null ? usd(card.liquidityUsd) : "—"}</p>
              <p className="text-body text-muted">liquidity</p>
            </div>
          </div>

          {symbol && card.strikeUsd !== null ? (
            <>
              <CandleChart
                candles={candles}
                live={spotUsd ?? null}
                tf={tf}
                mode="candles"
                reference={{ value: card.strikeUsd, label: `strike ${formatUsd(card.strikeUsd)}` }}
              />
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
              </div>
            </>
          ) : token && historyCandles.length > 1 ? (
            <>
              <CandleChart candles={historyCandles} live={yes} tf="6h" mode="line" format={pct} />
              <p className="px-2 text-label text-muted">{`line: polymarket's yes price, last week · tag: flick now`}</p>
            </>
          ) : (
            <VenueBars card={card} />
          )}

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
                  <span>{`${holders.filter((h) => h.side === "yes").length} yes · ${holders.filter((h) => h.side === "no").length} no`}</span>
                  <span>tap wallet to profile</span>
                </div>
                {holders.length === 0 && <p className="py-2 text-body text-muted">no one holds this yet. be the first.</p>}
                <ul className="flex flex-col">
                  {holders.map((h) => (
                    <li key={`${h.owner}-${h.side}`}>
                      <button
                        type="button"
                        onClick={() => onSelectTrader(h.owner)}
                        className="flex w-full items-center gap-1 py-1 text-left"
                      >
                        <Avatar text={h.owner.slice(0, 2)} background={addressGradient(h.owner)} />
                        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 text-body font-medium">
                          {h.owner === me ? "you" : shortAddress(h.owner)}
                          <SideBadge up={h.side === "yes"}>{h.side}</SideBadge>
                          {isFollowing(h.owner) && (
                            <span className="rounded-full bg-accent/20 px-0.5 text-label text-accent">following</span>
                          )}
                        </span>
                        <span className="text-right tabular-nums">
                          <span className="block text-body font-semibold">{h.shares.toFixed(2)}</span>
                          <span className="block text-label text-muted">{usd(h.shares * (h.side === "yes" ? yes : 1 - yes))}</span>
                        </span>
                      </button>
                    </li>
                  ))}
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
                        onClick={() => onSelectTrader(t.trader)}
                        className="flex min-w-0 flex-1 items-center gap-1 text-left"
                      >
                        <Avatar text={t.trader.slice(0, 2)} background={addressGradient(t.trader)} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-0.5 text-body">
                            <span className="font-medium">{t.trader === me ? "you" : shortAddress(t.trader)}</span>
                            <span className="text-muted">{t.action}</span>
                            <SideBadge up={t.side === "yes"}>{`${t.shares.toFixed(2)} ${t.side}`}</SideBadge>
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
                        {t.usd !== null ? usd(t.usd) : "tx ↗"}
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {tab === "takes" && activity && (
              <TakesTab
                marketKey={card.marketPda}
                takes={takes}
                myPositionLabel={myHolder ? `${myHolder.shares.toFixed(1)} ${myHolder.side}` : null}
                onPosted={() => void loadActivity()}
                onSelectTrader={onSelectTrader}
                onMirrorFade={(action) => onMirrorFade(card, action)}
              />
            )}

            {tab === "about" && (
              <div className="flex flex-col gap-2">
                <Details rows={predictionOrderDetails(card, prefs.sizeUsd, slippageBps)} />
                {card.external && (
                  <a
                    href={card.external.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between rounded-card border border-border px-2 py-1.5 text-body"
                  >
                    <span className="flex items-center gap-1">
                      <Avatar logo={VENUE_LOGOS[card.external.source]} text={card.external.source.slice(0, 1)} size={32} />
                      {card.external.source === "panta" ? "Powered by Panta" : `on ${card.external.source}`}
                    </span>
                    <span className="flex items-center gap-0.5 font-medium">
                      open
                      <ExternalLink size={16} strokeWidth={1.5} />
                    </span>
                  </a>
                )}
                {card.symbol && card.strikeUsd !== null && (
                  <p className="text-label text-muted">{`chart: coinbase spot candles for ${card.symbol}; the market settles on pyth's price.`}</p>
                )}
                {activity && <p className="text-label text-muted">{`updated ${ago(activity.updatedAt / 1000)}`}</p>}
              </div>
            )}
          </div>
        </div>
      </ScrollArea>

      <div className="pb-safe relative flex shrink-0 gap-1.25 border-t border-border px-2 pt-1.5 pb-1.5">
        <Pressable
          className="h-[50px] flex-1 rounded-full bg-short text-[15px] font-semibold text-white"
          style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.22)" }}
          onClick={() => onTrade(card, "left")}
        >
          {`No ${Math.round((1 - yes) * 100)}¢ · $${prefs.sizeUsd}`}
        </Pressable>
        <Pressable
          className="h-[50px] flex-1 rounded-full bg-long text-[15px] font-semibold text-white"
          style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.22)" }}
          onClick={() => onTrade(card, "right")}
        >
          {`Yes ${Math.round(yes * 100)}¢ · $${prefs.sizeUsd}`}
        </Pressable>
      </div>
    </Sheet>
  );
}
