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
import { ChevronDown, Settings as SettingsIcon, Share, Trophy, Wallet } from "lucide-react";
import { useEffect, useState } from "react";

import type { TradePrefs } from "@/hooks/use-trade-prefs";
import type { TriggerOrder } from "@/hooks/use-trigger-orders";
import { ASSET_COLORS, addressGradient } from "@/lib/colors";
import { assetLogo, marketLogo } from "@/lib/logos";
import type { FeedCard, MarketSymbol, PredictionCard } from "@/lib/feed-types";
import type { OpenPositionItem } from "@/lib/flick";
import type { PositionItem } from "@/lib/prediction-positions";
import { buildShareUrl } from "@/lib/social";
import { resolutionRule, utcDateTime, type DetailRow } from "@/lib/trade-details";

import { useBalances } from "./balance-provider";
import { Avatar, signedUsd } from "./market-bits";
import { Details } from "./details";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { SettingsView, settingsTitle, type SettingsPage } from "./settings-view";
import { Sheet, SheetHeader } from "./sheet";
import { useToast } from "./toast";
import { positionsValueUsd, WalletView } from "./wallet-view";
import { useFlickWallet } from "./WalletProvider";

const ICON = { size: 17, strokeWidth: 1.9 } as const;
type View = "positions" | "wallet" | "settings";

const HEIGHT_FRACTION = 0.8;
const to1e6 = (usdVal: number) => BigInt(Math.round(usdVal * USDC_PRECISION));

function isMarketSymbol(s: string): s is MarketSymbol {
  return s === "SOL" || s === "BTC" || s === "ETH";
}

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

function perpRows(p: OpenPositionItem, price: PythPriceSnapshot | undefined, card: FeedCard | undefined): DetailRow[] {
  const entry = p.entryPriceUsd ?? 0;
  const lev = p.leverage ?? 1;
  const isLong = p.side === "long";
  const mm = card?.kind === "perp" && card.stats ? card.stats.maintenanceMarginBps : DEFAULT_MAINTENANCE_MARGIN_BPS;
  const collateral = p.sizeUsd / lev;
  const pnl = livePnlUsd(p, price);
  const rows: DetailRow[] = [
    { label: "Entry", value: usd(entry) },
    { label: "Pyth Price", value: price ? usd(price.priceUsd) : "—" },
    { label: "Liquidation", value: usd(computeLiquidationPriceUsd(entry, lev, isLong, mm)) },
    { label: "Position Size", value: `${usd(p.sizeUsd)} · ${lev}x` },
    { label: "Collateral", value: usd(collateral) },
    {
      label: "Unrealized PnL",
      value: pnl === null ? "—" : `${pnl >= 0 ? "+" : ""}${usd(pnl)} (${((pnl / collateral) * 100).toFixed(1)}%)`,
    },
  ];
  if (card?.kind === "perp" && card.stats) {
    const f = card.stats.fundingPerHour;
    const pays = (f > 0) === isLong;
    rows.push({
      label: "Funding",
      value: Math.abs(f) < 1e-8 ? "None right now" : `You ${pays ? "pay" : "earn"} ${usd(Math.abs(f) * p.sizeUsd)}/h`,
    });
  }
  return rows;
}

function predictionRows(p: PositionItem, card: PredictionCard | undefined): DetailRow[] {
  const rows: DetailRow[] = [{ label: "Shares", value: `${p.sizeUsd.toFixed(2)} ${p.side.toUpperCase()}` }];
  if (p.resolved) {
    rows.push({ label: "Outcome", value: p.canClaim ? `Won · Claim ${usd(p.sizeUsd)}` : "Lost" });
    return rows;
  }
  rows.push({ label: "Pays if Right", value: usd(p.sizeUsd) });
  const probYes = card?.probYes ?? p.market?.probYes ?? null;
  if (probYes !== null) {
    const sidePrice = p.side === "yes" ? probYes : 1 - probYes;
    rows.push({ label: "Worth Now", value: `${Math.round(sidePrice * 100)}¢ · ${usd(p.sizeUsd * sidePrice)}` });
  }
  if (card) rows.push({ label: "Rule", value: resolutionRule(card) });
  const expiry = card?.expiryTs ?? p.market?.endTs;
  if (expiry !== undefined) {
    rows.push({
      label: "Resolves",
      value: expiry * 1000 <= Date.now() ? `${utcDateTime(expiry)} · awaiting` : utcDateTime(expiry),
    });
  }
  return rows;
}

function triggerPrice(entry: number, isLong: boolean, kind: "tp" | "sl", pct: number): number {
  const up = (kind === "tp") === isLong;
  return Math.round(entry * (1 + (up ? pct : -pct) / 100) * 100) / 100;
}

function matchStep(entry: number, isLong: boolean, kind: "tp" | "sl", price: number | null, steps: readonly number[]) {
  if (price === null) return 0;
  return steps.find((s) => Math.abs(triggerPrice(entry, isLong, kind, s) - price) <= entry * 0.005) ?? null;
}

function Chip({ selected, onPress, children }: { selected: boolean; onPress: () => void; children: string }) {
  return (
    <Pressable
      aria-pressed={selected}
      onClick={onPress}
      className={`h-[34px] flex-1 rounded-full text-[12px] font-semibold uppercase ${
        selected ? "bg-text text-bg" : "bg-fill text-text"
      }`}
    >
      {children}
    </Pressable>
  );
}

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
    <div className="flex flex-col gap-1 pt-1">
      <div className="flex gap-1">
        <Chip selected={false} onPress={() => onDecrease(25)}>Close 25%</Chip>
        <Chip selected={false} onPress={() => onDecrease(50)}>Close 50%</Chip>
      </div>
      <p className="mt-1 text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Take Profit</p>
      <div className="flex gap-1">
        <Chip selected={tpStep === 0} onPress={() => setTp(0)}>Off</Chip>
        {TP_STEPS.map((s) => (
          <Chip key={s} selected={tpStep === s} onPress={() => setTp(s)}>{`+${s}%`}</Chip>
        ))}
      </div>
      <p className="mt-1 text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Stop Loss</p>
      <div className="flex gap-1">
        <Chip selected={slStep === 0} onPress={() => setSl(0)}>Off</Chip>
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
  card: FeedCard | undefined;
  order: TriggerOrder | undefined;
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
  const isUp = p.side === "long" || p.side === "yes";
  const sideBadge = isUp ? "bg-long/16 text-long" : "bg-short/16 text-short";
  const btn = "h-[34px] shrink-0 rounded-full bg-fill px-1.75 text-[13px] font-semibold text-text disabled:text-muted";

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
      // Dismissed.
    }
  };

  const triggers = [
    order?.takeProfitUsd ? `TP ${usd(order.takeProfitUsd)}` : null,
    order?.stopLossUsd ? `SL ${usd(order.stopLossUsd)}` : null,
  ].filter(Boolean);

  return (
    <li>
      <div className="flex items-center gap-1.5 py-1.5">
        {/* The market's real logo (coin, team badge or source image); initials when it has none. */}
        <Avatar
          logo={(p.kind === "perp" ? assetLogo(p.title) : null) ?? marketLogo(card)}
          text={p.title.replace(/^will /i, "").slice(0, 1)}
          background={(p.kind === "perp" && ASSET_COLORS[p.title]) || addressGradient(p.title)}
          size={38}
        />
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <p className="truncate text-[15px] font-semibold text-text">{p.title}</p>
          <div className="mt-0.25 flex items-center gap-1 text-[12px] font-medium text-muted">
            <span className={`inline-flex items-center rounded-full px-1 py-[1px] text-[11px] font-semibold uppercase ${sideBadge}`}>
              {p.side}
            </span>
            <span className="tabular-nums">{size}</span>
            <ChevronDown
              size={13}
              strokeWidth={2}
              className={`text-muted transition-transform ${open ? "rotate-180" : ""}`}
              aria-hidden
            />
          </div>
          {triggers.length > 0 && <p className="mt-0.25 text-[12px] text-muted tabular-nums">{triggers.join(" · ")}</p>}
        </button>
        {isPerp && (
          <span className={`text-[14px] font-semibold tabular-nums ${pnl === null ? "text-muted" : pnl >= 0 ? "text-long" : "text-short"}`}>
            {pnl === null ? "—" : <NumberFlow value={pnl} format={PNL_FORMAT} locales="en-US" />}
          </span>
        )}
        {isPerp ? (
          <Pressable className={btn} disabled={!price || price.isPaused} onClick={onClose}>
            Close
          </Pressable>
        ) : p.canClaim ? (
          <Pressable className="h-[34px] shrink-0 rounded-full bg-long px-1.75 text-[13px] font-semibold text-white" onClick={onClaim}>
            Claim
          </Pressable>
        ) : !p.resolved && !(p.market && p.market.endTs * 1000 <= Date.now()) ? (
          // Before resolution a prediction is closed by selling its shares back to the pool.
          <Pressable className={btn} onClick={onClose}>
            Sell
          </Pressable>
        ) : (
          <span className="shrink-0 rounded-full bg-fill px-1.25 py-0.5 text-[12px] font-medium text-muted">
            {p.resolved ? "Lost" : "Resolving"}
          </span>
        )}
      </div>

      {open && (
        <div className="flex flex-col gap-1.5 pb-2">
          <Details rows={isPerp ? perpRows(p, price, card) : predictionRows(p, card?.kind === "prediction" ? card : undefined)} />
          {isPerp && upgraded && <PerpControls p={p} order={order} onDecrease={onDecrease} onSetTriggers={onSetTriggers} />}
          <Pressable
            className="flex h-[38px] w-full items-center justify-center gap-1 rounded-full bg-fill text-[13px] font-semibold text-text"
            onClick={() => void shareReceipt()}
          >
            <Share size={14} strokeWidth={2} />
            Share Call Receipt
          </Pressable>
        </div>
      )}
    </li>
  );
}

/**
 * Apple Portfolio / Wallet / Settings hub sheet with standardized SheetHeader, live Portfolio
 * Summary card, iOS inset grouped rows, and clean bottom utility bar.
 */
export function PositionsSheet({
  open,
  initialView = "positions",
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
  initialView?: View;
  onClose: () => void;
  progress: MotionValue<number>;
  positions: readonly PositionItem[];
  loaded: boolean;
  prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>;
  cards: readonly FeedCard[];
  onClosePosition: (p: OpenPositionItem) => void;
  onClaim: (p: OpenPositionItem) => void;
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
  const [view, setView] = useState<View>(initialView);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>("root");

  useEffect(() => {
    if (view !== "settings") setSettingsPage("root");
  }, [view]);

  useEffect(() => {
    if (open) setView(initialView);
  }, [open, initialView]);

  const cardFor = (p: OpenPositionItem) =>
    cards.find((c) => (p.kind === "perp" ? c.kind === "perp" && c.marketId === p.marketId : c.kind === "prediction" && c.marketPda === p.pmAmmMarketPda));

  const inPositions = positionsValueUsd(positions, prices, cards);
  const perpPnlTotal = positions.reduce((sum, p) => {
    if (p.kind !== "perp") return sum;
    const pnl = livePnlUsd(p, isMarketSymbol(p.title) ? prices[p.title] : undefined);
    return sum + (pnl ?? 0);
  }, 0);
  const hasPerps = positions.some((p) => p.kind === "perp");

  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label={view}>
      {view === "wallet" ? (
        <>
          <SheetHeader title="Wallet" onBack={() => setView("positions")} backLabel="back to positions" onClose={onClose} />
          <ScrollArea className="flex-1 px-2">
            <WalletView positions={positions} prices={prices} cards={cards} active={open && view === "wallet"} />
          </ScrollArea>
        </>
      ) : view === "settings" ? (
        <>
          <SheetHeader
            title={settingsTitle(settingsPage)}
            backLabel={settingsPage === "root" ? "back to positions" : "back to settings"}
            onBack={() => (settingsPage === "root" ? setView("positions") : setSettingsPage("root"))}
            onClose={onClose}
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
      ) : (
        <>
          <SheetHeader
            title="Positions"
            subtitle={loaded ? `${positions.length} active on Solana devnet` : undefined}
            onClose={onClose}
          />
          {loaded && positions.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-3 pb-4 text-center">
              <div className="inset-group flex w-full flex-col items-center gap-1.5 px-3 py-4">
                <p className="text-[16px] font-semibold text-text">No open positions yet</p>
                <p className="text-[14px] text-muted">Swipe right for Long / Yes, left for Short / No, or tap the dock buttons below any card.</p>
                <Pressable
                  className="mt-1 h-[44px] rounded-full bg-accent px-3 text-[14px] font-semibold text-on-accent"
                  onClick={onClose}
                >
                  Back to Feed
                </Pressable>
              </div>
            </div>
          ) : (
            <ScrollArea className="flex-1 px-2 pb-2">
              <div className="flex flex-col gap-2">
                {/* Apple Stocks Portfolio Summary Card */}
                <div className="inset-group flex items-center justify-between gap-2 px-2 py-1.75">
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Portfolio Value</p>
                    <p className="mt-0.25 text-[24px] leading-[28px] font-bold tracking-[-0.025em] text-text tabular-nums">
                      {balances.loaded ? usd(balances.usdc + inPositions) : "—"}
                    </p>
                  </div>
                  <div className="text-right tabular-nums">
                    {hasPerps ? (
                      <>
                        <p className="text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Open PnL</p>
                        <p className={`mt-0.25 text-[15px] font-bold ${perpPnlTotal >= 0 ? "text-long" : "text-short"}`}>
                          {signedUsd(perpPnlTotal)}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">In Positions</p>
                        <p className="mt-0.25 text-[15px] font-bold text-text">{usd(inPositions)}</p>
                      </>
                    )}
                  </div>
                </div>

                {/* Inset Grouped Position Rows */}
                <ul className="inset-group divide-y divide-border px-2">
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
              </div>
            </ScrollArea>
          )}
        </>
      )}

      {/* Clean Bottom Utility Bar */}
      <div className="pb-safe flex min-h-[60px] shrink-0 items-center justify-between border-t border-border px-2 py-1">
        <Pressable
          aria-label="wallet"
          aria-pressed={view === "wallet"}
          className={`flex h-[38px] items-center gap-1 rounded-full px-1.5 text-[14px] font-semibold tabular-nums ${
            view === "wallet" ? "bg-text text-bg" : "bg-fill text-text"
          }`}
          onClick={() => setView(view === "wallet" ? "positions" : "wallet")}
        >
          <Wallet {...ICON} />
          {balances.loaded ? balances.usdc.toLocaleString("en-US", { style: "currency", currency: "USD" }) : "—"}
        </Pressable>

        <div className="flex items-center gap-1">
          <Pressable
            aria-label="settings"
            aria-pressed={view === "settings"}
            className={`flex size-[38px] items-center justify-center rounded-full ${
              view === "settings" ? "bg-text text-bg" : "bg-fill text-text"
            }`}
            onClick={() => setView(view === "settings" ? "positions" : "settings")}
          >
            <SettingsIcon {...ICON} />
          </Pressable>
          <Pressable
            aria-label="leaderboard"
            className="flex h-[38px] items-center gap-0.75 rounded-full bg-fill px-1.5 text-[13px] font-semibold text-text"
            onClick={onOpenLeaderboard}
          >
            <Trophy {...ICON} />
            <span>Leaders</span>
          </Pressable>
        </div>
      </div>
    </Sheet>
  );
}
