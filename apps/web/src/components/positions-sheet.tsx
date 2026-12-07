"use client";

import {
  computeLiquidationPriceUsd,
  computeUnrealizedPnl1e6,
  DEFAULT_MAINTENANCE_MARGIN_BPS,
  USDC_PRECISION,
  type PythPriceSnapshot,
} from "@flick/sdk";
import NumberFlow from "@number-flow/react";
import type { MotionValue } from "framer-motion";
import { ChevronLeft, Settings as SettingsIcon, Share, Trophy, Wallet } from "lucide-react";
import { useEffect, useState } from "react";

import type { TradePrefs } from "@/hooks/use-trade-prefs";
import type { TriggerOrder } from "@/hooks/use-trigger-orders";
import type { FeedCard, MarketSymbol, PredictionCard } from "@/lib/feed-types";
import type { OpenPositionItem } from "@/lib/flick";
import type { PositionItem } from "@/lib/prediction-positions";
import { buildShareUrl } from "@/lib/social";
import { resolutionRule, utcDateTime, type DetailRow } from "@/lib/trade-details";
import { ASSET_COLORS, addressGradient } from "@/lib/colors";

import { Details } from "./details";
import { signedUsd } from "./market-bits";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { SettingsView, settingsTitle, type SettingsPage } from "./settings-view";
import { Sheet } from "./sheet";
import { useToast } from "./toast";
import { WalletView } from "./wallet-view";
import { useBalances } from "./balance-provider";
import { useFlickWallet } from "./WalletProvider";

const ICON = { size: 20, strokeWidth: 1.5 } as const;
type View = "positions" | "wallet" | "settings";

const HEIGHT_FRACTION = 0.7;
const to1e6 = (usd: number) => BigInt(Math.round(usd * USDC_PRECISION));

/** Perp rows carry their market symbol as the title. */
function isMarketSymbol(s: string): s is MarketSymbol {
  return s === "SOL" || s === "BTC" || s === "ETH";
}

/** Live perp PnL in USD from the SDK's on-chain-matching math, or null without a usable price. */
function livePnlUsd(p: OpenPositionItem, price: PythPriceSnapshot | undefined): number | null {
  if (p.entryPriceUsd === undefined || !price || price.priceUsd <= 0) return null;
  const pnl = computeUnrealizedPnl1e6(to1e6(p.sizeUsd), to1e6(p.entryPriceUsd), to1e6(price.priceUsd), p.side === "long");
  return Number(pnl) / USDC_PRECISION;
}

const PNL_FORMAT = { style: "currency", currency: "USD", signDisplay: "always", minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

const TP_STEPS = [5, 10, 25] as const;
const SL_STEPS = [5, 10, 25] as const;
const usd = (v: number) =>
  v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: v >= 10_000 ? 0 : 2 });

/** The numbers behind an open perp, recomputed from the live price. */
function perpRows(p: OpenPositionItem, price: PythPriceSnapshot | undefined, card: FeedCard | undefined): DetailRow[] {
  const entry = p.entryPriceUsd ?? 0;
  const lev = p.leverage ?? 1;
  const isLong = p.side === "long";
  const mm = card?.kind === "perp" && card.stats ? card.stats.maintenanceMarginBps : DEFAULT_MAINTENANCE_MARGIN_BPS;
  const collateral = p.sizeUsd / lev;
  const pnl = livePnlUsd(p, price);
  const rows: DetailRow[] = [
    { label: "entry", value: usd(entry) },
    { label: "pyth price", value: price ? usd(price.priceUsd) : "—" },
    { label: "liquidation", value: usd(computeLiquidationPriceUsd(entry, lev, isLong, mm)) },
    { label: "position size", value: `${usd(p.sizeUsd)} · ${lev}x` },
    { label: "collateral", value: usd(collateral) },
    {
      label: "pnl",
      value: pnl === null ? "—" : `${pnl >= 0 ? "+" : ""}${usd(pnl)} (${((pnl / collateral) * 100).toFixed(1)}%)`,
    },
  ];
  if (card?.kind === "perp" && card.stats) {
    const f = card.stats.fundingPerHour;
    const pays = (f > 0) === isLong;
    rows.push({
      label: "funding",
      value: Math.abs(f) < 1e-8 ? "none right now" : `you ${pays ? "pay" : "earn"} ${usd(Math.abs(f) * p.sizeUsd)}/h`,
    });
  }
  return rows;
}

/** The numbers behind a prediction holding: from its feed card when listed, else from the market itself. */
function predictionRows(p: PositionItem, card: PredictionCard | undefined): DetailRow[] {
  const rows: DetailRow[] = [{ label: "shares", value: `${p.sizeUsd.toFixed(2)} ${p.side}` }];
  if (p.resolved) {
    rows.push({ label: "outcome", value: p.canClaim ? `won · claim ${usd(p.sizeUsd)}` : "lost" });
    return rows;
  }
  rows.push({ label: "pays if right", value: usd(p.sizeUsd) });
  const probYes = card?.probYes ?? p.market?.probYes ?? null;
  if (probYes !== null) {
    const sidePrice = p.side === "yes" ? probYes : 1 - probYes;
    rows.push({ label: "price now", value: `${Math.round(sidePrice * 100)}¢ · worth ${usd(p.sizeUsd * sidePrice)}` });
  }
  if (card) rows.push({ label: "rule", value: resolutionRule(card) });
  const expiry = card?.expiryTs ?? p.market?.endTs;
  if (expiry !== undefined) {
    rows.push({
      label: "resolves",
      value: expiry * 1000 <= Date.now() ? `${utcDateTime(expiry)} · awaiting resolution` : utcDateTime(expiry),
    });
  }
  return rows;
}

/** Trigger price `pct` away from entry in the profitable (`tp`) or losing (`sl`) direction. */
function triggerPrice(entry: number, isLong: boolean, kind: "tp" | "sl", pct: number): number {
  const up = (kind === "tp") === isLong;
  return Math.round(entry * (1 + (up ? pct : -pct) / 100) * 100) / 100;
}

/** Which chip a stored price corresponds to (within 0.5% of entry), or null for "custom". */
function matchStep(entry: number, isLong: boolean, kind: "tp" | "sl", price: number | null, steps: readonly number[]) {
  if (price === null) return 0;
  return steps.find((s) => Math.abs(triggerPrice(entry, isLong, kind, s) - price) <= entry * 0.005) ?? null;
}

function Chip({ selected, onPress, children }: { selected: boolean; onPress: () => void; children: string }) {
  return (
    <Pressable
      aria-pressed={selected}
      onClick={onPress}
      className={`h-4 flex-1 rounded-full text-label font-medium uppercase ${
        selected ? "bg-text text-bg" : "border border-border text-text"
      }`}
    >
      {children}
    </Pressable>
  );
}

/**
 * Partial close and TP/SL for one perp. One tap sends: chips, no inputs, like the size sheet.
 * Percentages are from entry and flip direction for shorts.
 */
function PerpControls({
  p,
  order,
  onDecrease,
  onSetTriggers,
}: {
  p: OpenPositionItem;
  order: TriggerOrder | undefined;
  onDecrease: (pct: number) => void;
  onSetTriggers: (tpUsd: number, slUsd: number) => void;
}) {
  const entry = p.entryPriceUsd ?? 0;
  const isLong = p.side === "long";
  const tp = order?.takeProfitUsd ?? null;
  const sl = order?.stopLossUsd ?? null;
  const tpStep = matchStep(entry, isLong, "tp", tp, TP_STEPS);
  const slStep = matchStep(entry, isLong, "sl", sl, SL_STEPS);
  const setTp = (pct: number) => onSetTriggers(pct === 0 ? 0 : triggerPrice(entry, isLong, "tp", pct), sl ?? 0);
  const setSl = (pct: number) => onSetTriggers(tp ?? 0, pct === 0 ? 0 : triggerPrice(entry, isLong, "sl", pct));
  return (
    <div className="flex flex-col gap-1 pb-2">
      <div className="flex gap-1">
        <Chip selected={false} onPress={() => onDecrease(25)}>close 25%</Chip>
        <Chip selected={false} onPress={() => onDecrease(50)}>close 50%</Chip>
      </div>
      <p className="mt-1 text-label font-medium text-muted uppercase">take profit</p>
      <div className="flex gap-1">
        <Chip selected={tpStep === 0} onPress={() => setTp(0)}>off</Chip>
        {TP_STEPS.map((s) => (
          <Chip key={s} selected={tpStep === s} onPress={() => setTp(s)}>{`+${s}%`}</Chip>
        ))}
      </div>
      <p className="mt-1 text-label font-medium text-muted uppercase">stop loss</p>
      <div className="flex gap-1">
        <Chip selected={slStep === 0} onPress={() => setSl(0)}>off</Chip>
        {SL_STEPS.map((s) => (
          <Chip key={s} selected={slStep === s} onPress={() => setSl(s)}>{`−${s}%`}</Chip>
        ))}
      </div>
    </div>
  );
}

function Row({
  p,
  price,
  card,
  order,
  upgraded,
  onClose,
  onClaim,
  onDecrease,
  onSetTriggers,
}: {
  p: PositionItem;
  price: PythPriceSnapshot | undefined;
  /** The feed card for this market, when it is still listed. */
  card: FeedCard | undefined;
  order: TriggerOrder | undefined;
  /** The upgraded program (partial close, TP/SL) is live. */
  upgraded: boolean;
  onClose: () => void;
  onClaim: () => void;
  onDecrease: (pct: number) => void;
  onSetTriggers: (tpUsd: number, slUsd: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const { publicKey } = useFlickWallet();
  const toast = useToast();
  const isPerp = p.kind === "perp";
  const pnl = isPerp ? livePnlUsd(p, price) : null;
  const size =
    isPerp && p.leverage ? `$${(p.sizeUsd / p.leverage).toFixed(2)} · ${p.leverage}x` : `${p.sizeUsd.toFixed(2)} shares`;
  const sideColor = p.side === "long" || p.side === "yes" ? "text-long border-long" : "text-short border-short";
  const btn = "h-5 shrink-0 rounded-full border border-border px-2 text-body font-medium disabled:text-muted";

  const shareReceipt = async () => {
    const prob = !isPerp ? (card?.kind === "prediction" ? card.probYes : p.market?.probYes ?? undefined) : undefined;
    const url = buildShareUrl(window.location.origin, {
      cardId: card?.id ?? (isPerp ? `perp:${p.title}` : p.pmAmmMarketPda ?? p.id),
      title: isPerp ? `${p.title} perp` : p.title,
      kind: isPerp ? "perp" : "prediction",
      side: p.side,
      price: isPerp && price ? usd(price.priceUsd) : undefined,
      prob,
      lev: isPerp ? p.leverage : undefined,
      entry: isPerp && p.entryPriceUsd ? usd(p.entryPriceUsd) : undefined,
      pnl: pnl !== null ? signedUsd(pnl) : undefined,
      ref: publicKey?.toBase58(),
    });
    const text = isPerp
      ? `${p.leverage ?? 1}x ${p.side} ${p.title}${p.entryPriceUsd ? ` at ${usd(p.entryPriceUsd)}` : ""}${pnl !== null ? ` (${signedUsd(pnl)})` : ""} on flick`
      : `${p.side.toUpperCase()} on "${p.title}" on flick`;
    try {
      if (navigator.share) await navigator.share({ title: "flick call receipt", text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        toast.show({ tone: "neutral", text: "call receipt link copied", autoDismissMs: 2000 });
      }
    } catch {
      // Share sheet dismissed.
    }
  };

  const triggers = [
    order?.takeProfitUsd ? `tp ${usd(order.takeProfitUsd)}` : null,
    order?.stopLossUsd ? `sl ${usd(order.stopLossUsd)}` : null,
  ].filter(Boolean);
  return (
    <li>
    <div className="flex items-center gap-2 py-1.5">
      <span
        aria-hidden
        className="flex size-5 shrink-0 items-center justify-center rounded-full text-label font-bold text-white uppercase"
        style={{ background: (p.kind === "perp" && ASSET_COLORS[p.title]) || addressGradient(p.title), textShadow: "0 1px 2px rgb(0 0 0 / 0.35)" }}
      >
        {p.title.replace(/^will /i, "").slice(0, 1)}
      </span>
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <p className="truncate text-body font-semibold">{p.title}</p>
        <div className="mt-0.5 flex items-center gap-1 text-body text-muted">
          <span className={`inline-flex h-2.5 items-center rounded-full border px-1 text-label font-medium uppercase ${sideColor}`}>
            {p.side}
          </span>
          <span>{size}</span>
        </div>
        {triggers.length > 0 && <p className="mt-0.5 text-body text-muted">{triggers.join(" · ")}</p>}
      </button>
      {isPerp && (
        <span className={`text-body font-semibold ${pnl === null ? "text-muted" : pnl >= 0 ? "text-long" : "text-short"}`}>
          {pnl === null ? "—" : <NumberFlow value={pnl} format={PNL_FORMAT} locales="en-US" />}
        </span>
      )}
      {isPerp ? (
        <Pressable className={btn} disabled={!price || price.isPaused} onClick={onClose}>
          close
        </Pressable>
      ) : p.canClaim ? (
        <Pressable className={btn} onClick={onClaim}>
          claim
        </Pressable>
      ) : (
        <span className="shrink-0 px-2 text-body text-muted">
          {p.resolved ? "lost" : p.market && p.market.endTs * 1000 <= Date.now() ? "resolving" : "open"}
        </span>
      )}
    </div>
    {open && (
      <div className="pb-2">
        <Details
          rows={
            isPerp ? perpRows(p, price, card) : predictionRows(p, card?.kind === "prediction" ? card : undefined)
          }
        />
        {isPerp && upgraded && (
          <div className="mt-2">
            <PerpControls p={p} order={order} onDecrease={onDecrease} onSetTriggers={onSetTriggers} />
          </div>
        )}
        <Pressable
          className="mt-1 flex h-4 w-full items-center justify-center gap-1 rounded-full border border-border text-label font-medium text-text uppercase"
          onClick={() => void shareReceipt()}
        >
          <Share size={14} strokeWidth={1.75} />
          share call receipt
        </Pressable>
      </div>
    )}
    </li>
  );
}

function SubHeader({ title, onBack, backLabel = "back to positions" }: { title: string; onBack: () => void; backLabel?: string }) {
  return (
    <div className="flex h-5 shrink-0 items-center gap-1 px-1">
      <Pressable aria-label={backLabel} className="flex size-5 items-center justify-center" onClick={onBack}>
        <ChevronLeft {...ICON} />
      </Pressable>
      <p className="text-body font-semibold">{title}</p>
    </div>
  );
}

/**
 * Positions sheet (docs/ui.md d): one list of on-chain positions. Tapping a row opens its
 * numbers (entry, live price, liquidation, collateral, PnL, funding; or shares, value, the
 * resolution rule) and, for perps on the upgraded program, partial close and TP/SL. Perp PnL
 * recomputes from the live price every tick; close is disabled while that market's price is
 * paused because the program would reject it. A bar fixed at the bottom shows the USDC balance
 * (tap for the wallet) on the left and settings on the right; both open inside the sheet.
 */
export function PositionsSheet({
  open,
  onClose,
  progress,
  positions,
  loaded,
  prices,
  cards,
  onClosePosition,
  onClaim,
  orders,
  upgraded,
  onDecrease,
  onSetTriggers,
  prefs,
  onPrefs,
  onReplayTutorial,
  onOpenLeaderboard,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  positions: readonly PositionItem[];
  loaded: boolean;
  prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>;
  /** Feed cards, for market terms behind each row. */
  cards: readonly FeedCard[];
  onClosePosition: (p: OpenPositionItem) => void;
  onClaim: (p: OpenPositionItem) => void;
  /** TP/SL orders by perp market id. */
  orders: Partial<Record<number, TriggerOrder>>;
  upgraded: boolean;
  onDecrease: (p: OpenPositionItem, pct: number) => void;
  onSetTriggers: (p: OpenPositionItem, tpUsd: number, slUsd: number) => void;
  prefs: TradePrefs;
  onPrefs: (next: TradePrefs) => void;
  onReplayTutorial: () => void;
  onOpenLeaderboard: () => void;
}) {
  const balances = useBalances();
  const [view, setView] = useState<View>("positions");
  // Every open of settings starts at its grouped list.
  const [settingsPage, setSettingsPage] = useState<SettingsPage>("root");
  useEffect(() => {
    if (view !== "settings") setSettingsPage("root");
  }, [view]);
  // Every open starts on the list.
  useEffect(() => {
    if (open) setView("positions");
  }, [open]);

  const cardFor = (p: OpenPositionItem) =>
    cards.find((c) => (p.kind === "perp" ? c.kind === "perp" && c.marketId === p.marketId : c.kind === "prediction" && c.marketPda === p.pmAmmMarketPda));

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label={view}>
      {view === "wallet" ? (
        <>
          <SubHeader title="wallet" onBack={() => setView("positions")} />
          <ScrollArea className="flex-1 px-2">
            <WalletView positions={positions} prices={prices} cards={cards} active={open && view === "wallet"} />
          </ScrollArea>
        </>
      ) : view === "settings" ? (
        <>
          <SubHeader
            title={settingsTitle(settingsPage)}
            backLabel={settingsPage === "root" ? "back to positions" : "back to settings"}
            onBack={() => (settingsPage === "root" ? setView("positions") : setSettingsPage("root"))}
          />
          <ScrollArea className="flex-1 px-2">
            <SettingsView
              prefs={prefs}
              onPrefs={onPrefs}
              prices={prices}
              active={open && view === "settings"}
              page={settingsPage}
              onPage={setSettingsPage}
              onReplayTutorial={() => {
                onReplayTutorial();
                onClose();
              }}
            />
          </ScrollArea>
        </>
      ) : loaded && positions.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-2 pb-6">
          <p className="text-body text-muted">no positions. go flick something.</p>
          <Pressable className="h-6 rounded-full bg-accent px-4 text-body font-semibold text-on-accent" onClick={onClose}>
            back to feed
          </Pressable>
        </div>
      ) : (
        <ScrollArea className="flex-1 px-2 pb-2">
          <ul>
            {positions.map((p) => (
              <Row
                key={p.id}
                p={p}
                price={isMarketSymbol(p.title) ? prices[p.title] : undefined}
                card={cardFor(p)}
                order={p.marketId === undefined ? undefined : orders[p.marketId]}
                upgraded={upgraded}
                onClose={() => onClosePosition(p)}
                onClaim={() => onClaim(p)}
                onDecrease={(pct) => onDecrease(p, pct)}
                onSetTriggers={(tp, sl) => onSetTriggers(p, tp, sl)}
              />
            ))}
          </ul>
        </ScrollArea>
      )}
      <div className="pb-safe flex h-7 shrink-0 items-center justify-between border-t border-border px-2">
        <Pressable
          aria-label="wallet"
          aria-pressed={view === "wallet"}
          className="-ml-1 flex h-5 items-center gap-1 rounded-full px-1 text-body font-semibold tabular-nums"
          onClick={() => setView(view === "wallet" ? "positions" : "wallet")}
        >
          <Wallet {...ICON} />
          {balances.loaded
            ? balances.usdc.toLocaleString("en-US", { style: "currency", currency: "USD" })
            : "—"}
        </Pressable>
        <div className="-mr-1 flex items-center gap-1">
          <Pressable
            aria-label="leaderboard"
            className="flex size-5 items-center justify-center"
            onClick={onOpenLeaderboard}
          >
            <Trophy {...ICON} />
          </Pressable>
          <Pressable
            aria-label="settings"
            aria-pressed={view === "settings"}
            className="flex size-5 items-center justify-center"
            onClick={() => setView(view === "settings" ? "positions" : "settings")}
          >
            <SettingsIcon {...ICON} />
          </Pressable>
        </div>
      </div>
    </Sheet>
  );
}
