"use client";

import { motion, type MotionValue } from "framer-motion";
import { Check, ExternalLink, Loader2, Share, ShieldCheck, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { SpotResponse } from "@/app/api/spot/route";
import { ASSETS, formatUsd, type AssetSymbol } from "@/lib/assets";
import {
  createUserCustomMarket,
  createUserPythMarket,
  MAX_QUESTION_BYTES,
  MIN_CUSTOM_CREATE_SOL,
  MIN_PYTH_CREATE_SOL,
  type CreatedMarketResult,
} from "@/lib/create-market-client";
import { devnetExplorerTxUrl } from "@/lib/flick";
import { buildShareUrl } from "@/lib/social";
import { usd } from "@/lib/trade-details";

import { useBalances } from "./balance-provider";
import { Pressable } from "./pressable";
import { ScrollArea } from "./scroll-area";
import { Sheet, SheetHeader } from "./sheet";
import { useToast } from "./toast";
import { useFlickWallet } from "./WalletProvider";

type CreateMode = "pyth" | "custom";

const QUICK_ASSETS: readonly AssetSymbol[] = ["SOL", "BTC", "ETH", "PYTH", "DOGE", "XRP", "HYPE"];
const STRIKE_OFFSETS = [
  { label: "−5%", mult: 0.95 },
  { label: "Spot", mult: 1.0 },
  { label: "+5%", mult: 1.05 },
  { label: "+10%", mult: 1.1 },
] as const;
const PYTH_DURATIONS = [
  { label: "1h", secs: 3600 },
  { label: "4h", secs: 4 * 3600 },
  { label: "24h", secs: 24 * 3600 },
  { label: "3d", secs: 3 * 86_400 },
] as const;
const CUSTOM_DURATIONS = [
  { label: "2h", secs: 2 * 3600 },
  { label: "12h", secs: 12 * 3600 },
  { label: "24h", secs: 24 * 3600 },
  { label: "3d", secs: 3 * 86_400 },
] as const;
const STARTING_ODDS = [
  { label: "25% Yes", value: 0.25 },
  { label: "50% Yes", value: 0.5 },
  { label: "75% Yes", value: 0.75 },
] as const;
const LIQUIDITY_PRESETS = [50, 100, 250] as const;
const MIN_LIQUIDITY_USD = 10;
const MAX_LIQUIDITY_USD = 10_000;

interface ProposedTerms {
  symbol: AssetSymbol;
  spotUsd: number;
  strikeUsd: number;
  sigma: number;
  openingProb: number;
  expiryTs: number;
  question: string;
}

function roundToStep(value: number, step: number): number {
  return Math.round(Math.round(value / step) * step * 1_000_000) / 1_000_000;
}

/**
 * Apple HIG Create Market sheet supporting both `$PREDICT` pm-AMM market creation paths:
 * - **Price Target (Mode A):** Trustless Pyth-settled market via `flick_resolver::create_pyth_market`
 *   with live Black-Scholes `Φ(d₂)` opening odds. Joins the public feed immediately.
 * - **Custom Question (Mode B):** Creator-owned `$PREDICT` pm-AMM market earning 1% of every trade
 *   natively (`creator_usdc`). Live immediately via direct Call Receipt link and queued for `/admin`
 *   eligibility review before joining the public feed.
 */
export function CreateMarketSheet({
  open,
  onClose,
  progress,
  spot,
  onNeedFunds,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
  spot: SpotResponse;
  onNeedFunds: () => void;
  onCreated: (marketPda: string) => void;
}) {
  const wallet = useFlickWallet();
  const balances = useBalances();
  const toast = useToast();

  const [mode, setMode] = useState<CreateMode>("pyth");
  // Mode A state
  const [symbol, setSymbol] = useState<AssetSymbol>("SOL");
  const [offsetMult, setOffsetMult] = useState<number | null>(1.0);
  const [customStrike, setCustomStrike] = useState("");
  const [pythDurationSecs, setPythDurationSecs] = useState(24 * 3600);
  const [pythPreview, setPythPreview] = useState<ProposedTerms | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Mode B state
  const [question, setQuestion] = useState("");
  const [openingProb, setOpeningProb] = useState(0.5);
  const [customDurationSecs, setCustomDurationSecs] = useState(24 * 3600);

  // Shared state
  const [liquidityUsd, setLiquidityUsd] = useState<number>(100);
  const [customLiquidity, setCustomLiquidity] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<import("@/lib/tx-error").TxDiagnosis | null>(null);
  const [created, setCreated] = useState<{ mode: CreateMode; result: CreatedMarketResult; openingProb: number } | null>(null);

  // Reset transient status when opening fresh
  useEffect(() => {
    if (!open) return;
    setError(null);
  }, [open]);

  const spotUsd = spot[symbol]?.priceUsd;
  const computedStrike = useMemo(() => {
    if (customStrike.trim() !== "") {
      const n = Number(customStrike);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    }
    if (!spotUsd || offsetMult === null) return undefined;
    if (offsetMult === 1.0) return undefined;
    return roundToStep(spotUsd * offsetMult, ASSETS[symbol].strikeStep);
  }, [customStrike, spotUsd, offsetMult, symbol]);

  // Fetch live Black-Scholes preview for Mode A whenever inputs change
  useEffect(() => {
    if (!open || mode !== "pyth" || created) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const now = Math.floor(Date.now() / 1000);
        // Round expiry up to the next 5-minute mark with a 2-minute buffer above min duration.
        const rawExpiry = now + pythDurationSecs + 120;
        const expiryTs = rawExpiry - (rawExpiry % 300) + 300;
        const q = new URLSearchParams({ symbol, expiryTs: String(expiryTs) });
        if (computedStrike !== undefined) q.set("strikeUsd", String(computedStrike));
        const res = await fetch(`/api/propose-terms?${q.toString()}`, { cache: "no-store" });
        const json = (await res.json()) as { ok?: boolean; terms?: ProposedTerms; error?: string };
        if (cancelled) return;
        if (!res.ok || !json.ok || !json.terms) {
          setPythPreview(null);
          setPreviewError(json.error ?? "couldn't price this strike");
        } else {
          setPythPreview(json.terms);
        }
      } catch {
        if (!cancelled) {
          setPythPreview(null);
          setPreviewError("network error loading preview");
        }
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, mode, symbol, computedStrike, pythDurationSecs, created]);

  const questionBytes = useMemo(() => new TextEncoder().encode(question.trim()).length, [question]);
  const parsedCustomLiq = customLiquidity.trim() !== "" ? Number(customLiquidity) : null;
  const effectiveLiquidityUsd = parsedCustomLiq !== null ? parsedCustomLiq : liquidityUsd;
  const liquidityValid =
    Number.isFinite(effectiveLiquidityUsd) &&
    effectiveLiquidityUsd >= MIN_LIQUIDITY_USD &&
    effectiveLiquidityUsd <= MAX_LIQUIDITY_USD;
  const minSol = mode === "pyth" ? MIN_PYTH_CREATE_SOL : MIN_CUSTOM_CREATE_SOL;
  const needsUsdc = balances.loaded && liquidityValid && balances.usdc < effectiveLiquidityUsd;
  const needsSol = balances.loaded && balances.sol < minSol;
  const insufficientFunds = needsUsdc || needsSol;

  const canSubmit =
    !submitting &&
    !insufficientFunds &&
    liquidityValid &&
    wallet.publicKey !== null &&
    (mode === "pyth"
      ? pythPreview !== null && !previewLoading
      : questionBytes >= 4 && questionBytes <= MAX_QUESTION_BYTES);

  const handleCreate = async () => {
    if (!canSubmit || !wallet.publicKey) return;
    setSubmitting(true);
    setError(null);
    try {
      if (mode === "pyth" && pythPreview) {
        const result = await createUserPythMarket({
          connection: wallet.connection,
          wallet,
          symbol: pythPreview.symbol,
          question: pythPreview.question,
          strikeUsd: pythPreview.strikeUsd,
          expiryTs: pythPreview.expiryTs,
          openingProb: pythPreview.openingProb,
          liquidityUsd: effectiveLiquidityUsd,
        });
        void balances.refresh();
        setCreated({ mode: "pyth", result, openingProb: pythPreview.openingProb });
      } else {
        const now = Math.floor(Date.now() / 1000);
        const expiryTs = now + customDurationSecs + 60;
        const result = await createUserCustomMarket({
          connection: wallet.connection,
          wallet,
          question: question.trim(),
          expiryTs,
          openingProb,
          liquidityUsd: effectiveLiquidityUsd,
        });
        void balances.refresh();
        setCreated({ mode: "custom", result, openingProb });
      }
    } catch (err) {
      const { diagnoseTxError } = await import("@/lib/tx-error");
      const diag = diagnoseTxError(err, {
        domain: mode === "pyth" ? "resolver" : "create",
        sizeUsd: effectiveLiquidityUsd,
        canReduceSize: false,
        solBalance: balances.loaded ? balances.sol : undefined,
        usdcBalance: balances.loaded ? balances.usdc : undefined,
        fallbackTitle: "Couldn't launch market",
      });
      setError(diag);
    } finally {
      setSubmitting(false);
    }
  };

  const handleErrorFix = async () => {
    if (!error) return;
    const fixKind = error.fixKind;
    setError(null);
    if (fixKind === "check_tx" || fixKind === "refresh_feed") {
      await balances.refresh();
      toast.show({ tone: "neutral", text: "refreshed wallet balances", autoDismissMs: 2200 });
      return;
    }
    if (fixKind === "fund_sol" || fixKind === "fund_usdc") {
      onNeedFunds();
      return;
    }
    if (fixKind === "refresh_oracle") {
      await fetch("/api/push-prices", { method: "POST" }).catch(() => undefined);
    }
    void handleCreate();
  };

  const shareCreated = async () => {
    if (!created) return;
    const url = buildShareUrl(window.location.origin, {
      cardId: `prediction-${created.result.marketPda}`,
      title: created.result.question,
      kind: "prediction",
      prob: created.openingProb,
      ref: wallet.publicKey?.toBase58(),
    });
    const text = `New market on flick: "${created.result.question}" (${Math.round(created.openingProb * 100)}% Yes)`;
    try {
      if (navigator.share) await navigator.share({ title: "flick", text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        toast.show({ tone: "neutral", text: "market link copied", autoDismissMs: 2200 });
      }
    } catch {
      // Dismissed
    }
  };

  const resetAndClose = () => {
    setCreated(null);
    setError(null);
    onClose();
  };

  return (
    <Sheet open={open} onClose={resetAndClose} heightFraction={0.86} progress={progress} label="create market">
      <SheetHeader
        title={created ? "Market Live" : "Create Market"}
        subtitle={created ? "$PREDICT pm-AMM on Solana devnet" : "Seed liquidity on $PREDICT pm-AMM"}
        onClose={resetAndClose}
      />

      <ScrollArea className="flex-1">
        {created ? (
          <div className="flex flex-col gap-2 px-2 pb-4">
            <div className="inset-group flex flex-col items-center gap-1.5 px-2.5 py-3 text-center">
              <span className="flex size-[44px] items-center justify-center rounded-full bg-long/18 text-long">
                <Check size={22} strokeWidth={2.5} />
              </span>
              <h3 className="text-[18px] leading-[23px] font-bold tracking-[-0.02em] text-balance text-text">
                {created.result.question}
              </h3>
              <p className="text-[13px] font-medium text-muted">
                {created.mode === "pyth"
                  ? `Trustless Pyth settlement · Live on the public feed now`
                  : `Live immediately via direct link · Queued in /admin for public feed review`}
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5 text-[12px] font-medium text-muted">
                <a
                  href={devnetExplorerTxUrl(created.result.createSig)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 underline"
                >
                  Create tx <ExternalLink size={12} />
                </a>
                <span>·</span>
                <a
                  href={devnetExplorerTxUrl(created.result.depositSig)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 underline"
                >
                  Seed tx <ExternalLink size={12} />
                </a>
              </div>
            </div>

            <div className="flex flex-col gap-1.25">
              <Pressable
                onClick={() => void shareCreated()}
                className="flex h-[50px] w-full items-center justify-center gap-1 rounded-full bg-accent text-[15px] font-semibold text-on-accent"
              >
                <Share size={16} strokeWidth={2.2} />
                <span>Share Market Link</span>
              </Pressable>
              <Pressable
                onClick={() => {
                  const pda = created.result.marketPda;
                  setCreated(null);
                  setQuestion("");
                  onCreated(pda);
                }}
                className="flex h-[48px] w-full items-center justify-center rounded-full bg-fill text-[15px] font-semibold text-text"
              >
                View on Feed
              </Pressable>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 px-2 pb-4">
            {/* Medium-style Horizontal Underline Mode Tabs */}
            <div className="flex items-center gap-2.5 border-b border-border" role="tablist" aria-label="market type">
              {(
                [
                  { id: "pyth", label: "Price Target" },
                  { id: "custom", label: "Custom Question" },
                ] as const
              ).map((t) => {
                const active = mode === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setMode(t.id);
                      setError(null);
                    }}
                    className={`relative pb-1.25 pt-0.5 text-[14px] tracking-[-0.01em] transition-colors ${
                      active ? "font-semibold text-text" : "font-medium text-muted hover:text-text"
                    }`}
                  >
                    {t.label}
                    {active && (
                      <motion.span
                        layoutId="create-market-mode"
                        transition={{ type: "spring", visualDuration: 0.22, bounce: 0.06 }}
                        className="absolute inset-x-0 bottom-[-1px] h-[1.5px] rounded-full bg-text"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {mode === "pyth" ? (
              <>
                {/* Asset Picker */}
                <div>
                  <p className="mb-1 px-0.5 text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Asset</p>
                  <div className="flex flex-wrap gap-1">
                    {QUICK_ASSETS.map((sym) => (
                      <Pressable
                        key={sym}
                        aria-pressed={symbol === sym}
                        onClick={() => {
                          setSymbol(sym);
                          setCustomStrike("");
                          setOffsetMult(1.0);
                        }}
                        className={`h-[34px] rounded-full px-1.75 text-[13px] font-semibold ${
                          symbol === sym ? "bg-text text-bg" : "bg-fill text-text"
                        }`}
                      >
                        {sym}
                      </Pressable>
                    ))}
                  </div>
                </div>

                {/* Strike Target */}
                <div>
                  <div className="mb-1 flex items-center justify-between px-0.5">
                    <span className="text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Target Price</span>
                    {spotUsd && (
                      <span className="text-[12px] font-medium text-muted tabular-nums">{`Spot ${formatUsd(spotUsd)}`}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {STRIKE_OFFSETS.map((o) => {
                      const active = customStrike.trim() === "" && offsetMult === o.mult;
                      return (
                        <Pressable
                          key={o.label}
                          aria-pressed={active}
                          onClick={() => {
                            setCustomStrike("");
                            setOffsetMult(o.mult);
                          }}
                          className={`h-[36px] rounded-full text-[13px] font-semibold tabular-nums ${
                            active ? "bg-text text-bg" : "bg-fill text-text"
                          }`}
                        >
                          {o.label}
                        </Pressable>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={customStrike}
                    onChange={(e) => {
                      setCustomStrike(e.target.value);
                      if (e.target.value.trim() !== "") setOffsetMult(null);
                    }}
                    placeholder={spotUsd ? `Or custom price (e.g. ${formatUsd(spotUsd * 1.05).replace("$", "")})` : "Or custom USD price"}
                    aria-label="custom strike price"
                    className="mt-1 h-[40px] w-full rounded-tile border border-border bg-fill px-1.5 text-[14px] text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
                  />
                </div>

                {/* Duration */}
                <div>
                  <p className="mb-1 px-0.5 text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Closes In</p>
                  <div className="grid grid-cols-4 gap-1">
                    {PYTH_DURATIONS.map((d) => (
                      <Pressable
                        key={d.label}
                        aria-pressed={pythDurationSecs === d.secs}
                        onClick={() => setPythDurationSecs(d.secs)}
                        className={`h-[36px] rounded-full text-[13px] font-semibold ${
                          pythDurationSecs === d.secs ? "bg-text text-bg" : "bg-fill text-text"
                        }`}
                      >
                        {d.label}
                      </Pressable>
                    ))}
                  </div>
                </div>

                {/* Seed Liquidity */}
                <div>
                  <div className="mb-1 flex items-center justify-between px-0.5">
                    <p className="text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Seed Liquidity (USDC)</p>
                    <span className="text-[11px] font-medium text-muted tabular-nums">
                      {balances.loaded ? `Bal ${usd(balances.usdc)}` : ""}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {LIQUIDITY_PRESETS.map((amt) => {
                      const active = customLiquidity.trim() === "" && liquidityUsd === amt;
                      return (
                        <Pressable
                          key={amt}
                          aria-pressed={active}
                          onClick={() => {
                            setLiquidityUsd(amt);
                            setCustomLiquidity("");
                          }}
                          className={`h-[36px] rounded-full text-[13px] font-semibold tabular-nums ${
                            active ? "bg-text text-bg" : "bg-fill text-text"
                          }`}
                        >
                          {`$${amt}`}
                        </Pressable>
                      );
                    })}
                  </div>
                  <div className="mt-1 flex items-center gap-1">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={MIN_LIQUIDITY_USD}
                      max={MAX_LIQUIDITY_USD}
                      step="any"
                      value={customLiquidity}
                      onChange={(e) => setCustomLiquidity(e.target.value)}
                      placeholder="Custom USDC (e.g. 500)"
                      aria-label="custom seed liquidity usdc"
                      className="h-[38px] min-w-0 flex-1 rounded-tile border border-border bg-fill px-1.5 text-[14px] text-text tabular-nums placeholder:text-muted/70 focus:border-accent focus:outline-none"
                    />
                    {balances.loaded && balances.usdc >= MIN_LIQUIDITY_USD && (
                      <Pressable
                        onClick={() => setCustomLiquidity(String(Math.min(MAX_LIQUIDITY_USD, Math.floor(balances.usdc))))}
                        className="h-[38px] shrink-0 rounded-tile border border-border bg-surface px-1.5 text-[12px] font-semibold text-text"
                      >
                        Max
                      </Pressable>
                    )}
                  </div>
                </div>

                {/* Live Black-Scholes Preview Card */}
                <div className="inset-group flex flex-col gap-1 p-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-0.75 text-[11px] font-semibold tracking-[0.04em] text-long uppercase">
                      <ShieldCheck size={13} strokeWidth={2.2} />
                      Trustless Pyth · Instant Live
                    </span>
                    {previewLoading && <Loader2 size={14} className="animate-spin text-muted" />}
                  </div>
                  {pythPreview ? (
                    <>
                      <p className="text-[15px] leading-[20px] font-bold text-text">{pythPreview.question}</p>
                      <p className="text-[12px] font-medium text-muted tabular-nums">
                        {`Opens at ${(pythPreview.openingProb * 100).toFixed(1)}% Yes (Φ(d₂)) · σ ${(pythPreview.sigma * 100).toFixed(0)}%`}
                      </p>
                    </>
                  ) : (
                    <p className="text-[13px] text-muted">
                      {previewError ?? "Calculating Black-Scholes opening odds…"}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <>
                {/* Custom Question Input */}
                <div>
                  <div className="mb-1 flex items-center justify-between px-0.5">
                    <span className="text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Yes / No Question</span>
                    <span
                      className={`text-[12px] font-medium tabular-nums ${
                        questionBytes > MAX_QUESTION_BYTES ? "text-short" : "text-muted"
                      }`}
                    >
                      {`${questionBytes}/${MAX_QUESTION_BYTES}`}
                    </span>
                  </div>
                  <input
                    type="text"
                    value={question}
                    maxLength={MAX_QUESTION_BYTES}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Will Arsenal score first?"
                    aria-label="custom market question"
                    className="h-[44px] w-full rounded-tile border border-border bg-fill px-1.5 text-[15px] font-medium text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
                  />
                </div>

                {/* Starting Odds */}
                <div>
                  <p className="mb-1 px-0.5 text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Starting Odds</p>
                  <div className="grid grid-cols-3 gap-1">
                    {STARTING_ODDS.map((o) => (
                      <Pressable
                        key={o.label}
                        aria-pressed={openingProb === o.value}
                        onClick={() => setOpeningProb(o.value)}
                        className={`h-[36px] rounded-full text-[13px] font-semibold tabular-nums ${
                          openingProb === o.value ? "bg-text text-bg" : "bg-fill text-text"
                        }`}
                      >
                        {o.label}
                      </Pressable>
                    ))}
                  </div>
                </div>

                {/* Duration */}
                <div>
                  <p className="mb-1 px-0.5 text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Closes In</p>
                  <div className="grid grid-cols-4 gap-1">
                    {CUSTOM_DURATIONS.map((d) => (
                      <Pressable
                        key={d.label}
                        aria-pressed={customDurationSecs === d.secs}
                        onClick={() => setCustomDurationSecs(d.secs)}
                        className={`h-[36px] rounded-full text-[13px] font-semibold ${
                          customDurationSecs === d.secs ? "bg-text text-bg" : "bg-fill text-text"
                        }`}
                      >
                        {d.label}
                      </Pressable>
                    ))}
                  </div>
                </div>

                {/* Seed Liquidity */}
                <div>
                  <div className="mb-1 flex items-center justify-between px-0.5">
                    <p className="text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Seed Liquidity (USDC)</p>
                    <span className="text-[11px] font-medium text-muted tabular-nums">
                      {balances.loaded ? `Bal ${usd(balances.usdc)}` : ""}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {LIQUIDITY_PRESETS.map((amt) => {
                      const active = customLiquidity.trim() === "" && liquidityUsd === amt;
                      return (
                        <Pressable
                          key={amt}
                          aria-pressed={active}
                          onClick={() => {
                            setLiquidityUsd(amt);
                            setCustomLiquidity("");
                          }}
                          className={`h-[36px] rounded-full text-[13px] font-semibold tabular-nums ${
                            active ? "bg-text text-bg" : "bg-fill text-text"
                          }`}
                        >
                          {`$${amt}`}
                        </Pressable>
                      );
                    })}
                  </div>
                  <div className="mt-1 flex items-center gap-1">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={MIN_LIQUIDITY_USD}
                      max={MAX_LIQUIDITY_USD}
                      step="any"
                      value={customLiquidity}
                      onChange={(e) => setCustomLiquidity(e.target.value)}
                      placeholder="Custom USDC (e.g. 500)"
                      aria-label="custom seed liquidity usdc"
                      className="h-[38px] min-w-0 flex-1 rounded-tile border border-border bg-fill px-1.5 text-[14px] text-text tabular-nums placeholder:text-muted/70 focus:border-accent focus:outline-none"
                    />
                    {balances.loaded && balances.usdc >= MIN_LIQUIDITY_USD && (
                      <Pressable
                        onClick={() => setCustomLiquidity(String(Math.min(MAX_LIQUIDITY_USD, Math.floor(balances.usdc))))}
                        className="h-[38px] shrink-0 rounded-tile border border-border bg-surface px-1.5 text-[12px] font-semibold text-text"
                      >
                        Max
                      </Pressable>
                    )}
                  </div>
                </div>

                {/* Creator Economics & Admin Review Info */}
                <div className="inset-group flex flex-col gap-0.75 p-2">
                  <span className="inline-flex items-center gap-0.75 text-[11px] font-semibold tracking-[0.04em] text-accent uppercase">
                    <Sparkles size={13} strokeWidth={2.2} />
                    Creator Fees · Admin Eligibility Check
                  </span>
                  <p className="text-[13px] leading-[18px] text-text">
                    You earn 1% of every swap natively on-chain and settle Yes/No after close.
                  </p>
                  <p className="text-[12px] leading-[17px] text-muted">
                    Tradable immediately via your share link. Reviewed in /admin for eligibility before joining the public feed.
                  </p>
                </div>
              </>
            )}

            {/* Seed Range or Funds Warning */}
            {!liquidityValid && (
              <p className="px-0.5 text-[13px] font-medium text-short">
                {`Seed liquidity must be between $${MIN_LIQUIDITY_USD} and $${MAX_LIQUIDITY_USD.toLocaleString()}.`}
              </p>
            )}
            {insufficientFunds && (
              <div className="inset-group flex items-center justify-between gap-1.5 border border-short/30 px-2 py-1.5">
                <p className="text-[13px] font-medium text-short">
                  {needsSol
                    ? `Needs ${minSol.toFixed(3)} SOL for rent (you have ${balances.sol.toFixed(3)}).`
                    : `Needs ${usd(effectiveLiquidityUsd)} USDC to seed (you have ${usd(balances.usdc)}).`}
                </p>
                <Pressable
                  onClick={onNeedFunds}
                  className="h-[32px] shrink-0 rounded-full bg-text px-1.5 text-[12px] font-semibold text-bg"
                >
                  Get Funds
                </Pressable>
              </div>
            )}

            {error && (
              <div className="inset-group flex items-center justify-between gap-1.5 border border-short/30 px-2 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-short">{error.title}</p>
                  {error.detail && <p className="mt-[2px] text-[12px] leading-[16px] text-muted">{error.detail}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {error.signature && (
                    <a
                      href={devnetExplorerTxUrl(error.signature)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-[32px] items-center rounded-full bg-fill px-1.5 text-[12px] font-semibold text-text"
                    >
                      Check Tx
                    </a>
                  )}
                  <Pressable
                    onClick={() => void handleErrorFix()}
                    className="h-[32px] shrink-0 rounded-full bg-text px-2 text-[12px] font-semibold text-bg"
                  >
                    {error.actionLabel}
                  </Pressable>
                </div>
              </div>
            )}
          </div>
        )}
      </ScrollArea>

      {!created && (
        <div className="pb-safe shrink-0 border-t border-border px-2 py-1.5">
          <Pressable
            disabled={!canSubmit}
            onClick={() => void handleCreate()}
            className="flex h-[50px] w-full items-center justify-center gap-1 rounded-full bg-accent text-[15px] font-semibold text-on-accent disabled:opacity-45"
          >
            {submitting ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Deploying to $PREDICT pm-AMM…</span>
              </>
            ) : (
              <span>{liquidityValid ? `Launch Market · $${effectiveLiquidityUsd}` : "Enter Seed Amount"}</span>
            )}
          </Pressable>
        </div>
      )}
    </Sheet>
  );
}
