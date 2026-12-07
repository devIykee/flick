"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ExternalLink,
  Loader2,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Sun,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { AdminAction, AdminMarketKind, AdminStatus } from "@/lib/admin-types";
import { ASSET_SYMBOLS, type AssetSymbol } from "@/lib/assets";
import { fundingLabel, usd, usdCompact, utcDateTime } from "@/lib/trade-details";

import { useHandles } from "./handles-provider";

const SECRET_KEY = "flick_admin_secret";
const MODE_KEY = "flick_admin_theme";
const REFRESH_MS = 15_000;
const explorer = (kind: "tx" | "address", id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
const SIGNATURE = /\b[1-9A-HJ-NP-Za-km-z]{86,88}\b/g;

type AdminTab = "overview" | "review" | "markets" | "create" | "activity";
type MarketFilter = "all" | "awaiting" | AdminMarketKind;
type ReviewFilter = "pending" | "approved" | "hidden" | "all";

interface LogEntry {
  at: number;
  action: string;
  ok: boolean;
  text: string;
}

const SERIF = "font-[Georgia,Charter,'Iowan_Old_Style','Times_New_Roman',serif]";

function toInputUtc(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 16);
}

function shortAddr(addr: string): string {
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

const KIND_LABELS: Record<AdminMarketKind, string> = {
  pyth: "Pyth",
  sports: "Sports",
  world: "World",
  polymarket: "Polymarket",
  panta: "Panta",
  community: "Community",
  other: "Other",
};

/**
 * Medium-inspired editorial operator studio for `flick`.
 * Unlocks with `ADMIN_SECRET` (session storage only) and provides:
 * - Revenue & fee breakdown (keeper 1% pm-AMM creator fees, resolver PDA accrual, perps pool fees)
 * - Community Markets eligibility review queue (on-chain SPL Memo v2 Approve / Hide)
 * - Unified searchable directory of every Flick pm-AMM market with Resolve / Settle / +$100 actions
 * - Operator Pyth market composer and chronological on-chain activity log.
 */
export function AdminPanel() {
  const { handleOf } = useHandles();
  const [secret, setSecret] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [tab, setTab] = useState<AdminTab>("overview");
  const [dark, setDark] = useState(false);

  // Filters
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("pending");
  const [marketFilter, setMarketFilter] = useState<MarketFilter>("all");
  const [marketQuery, setMarketQuery] = useState("");

  // Create market composer
  const now = Math.floor(Date.now() / 1000);
  const [symbol, setSymbol] = useState<AssetSymbol>("SOL");
  const [expiry, setExpiry] = useState(() => toInputUtc(now - (now % 3600) + 24 * 3600));
  const [strike, setStrike] = useState("");
  const [liquidity, setLiquidity] = useState("100");
  const [preview, setPreview] = useState<{ question: string; openingProb: number; sigma: number; spotUsd: number } | null>(null);

  useEffect(() => {
    try {
      setSecret(window.sessionStorage.getItem(SECRET_KEY));
      const savedTheme = window.localStorage.getItem(MODE_KEY);
      if (savedTheme === "dark") setDark(true);
    } catch {
      // Storage blocked.
    }
  }, []);

  const toggleDark = () => {
    setDark((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MODE_KEY, next ? "dark" : "light");
      } catch {
        // Ignore.
      }
      return next;
    });
  };

  const load = useCallback(async () => {
    if (!secret) return;
    try {
      const res = await fetch("/api/admin/status", { headers: { Authorization: `Bearer ${secret}` }, cache: "no-store" });
      if (res.status === 401) {
        setSecret(null);
        setLoadError("Invalid admin secret.");
        return;
      }
      if (!res.ok) throw new Error(`Status ${res.status}`);
      setStatus((await res.json()) as AdminStatus);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load status");
    }
  }, [secret]);

  useEffect(() => {
    if (!secret) return;
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [secret, load]);

  const act = useCallback(
    async (body: AdminAction, label: string): Promise<Record<string, unknown> | null> => {
      if (!secret) return null;
      setBusy(label);
      try {
        const res = await fetch("/api/admin/action", {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = (await res.json()) as Record<string, unknown>;
        setLog((l) => [{ at: Date.now(), action: label, ok: res.ok && json.ok !== false, text: JSON.stringify(json, null, 2) }, ...l].slice(0, 40));
        void load();
        return json;
      } catch (err) {
        setLog((l) => [{ at: Date.now(), action: label, ok: false, text: err instanceof Error ? err.message : "failed" }, ...l]);
        return null;
      } finally {
        setBusy(null);
      }
    },
    [secret, load]
  );

  const unlock = () => {
    const s = draft.trim();
    if (!s) return;
    try {
      window.sessionStorage.setItem(SECRET_KEY, s);
    } catch {
      // Session only.
    }
    setLoadError(null);
    setSecret(s);
  };

  const lock = () => {
    try {
      window.sessionStorage.removeItem(SECRET_KEY);
    } catch {
      // Nothing stored.
    }
    setSecret(null);
    setStatus(null);
  };

  // Medium-inspired editorial palette (crisp paper light or calm charcoal dark)
  const c = dark
    ? {
        page: "bg-[#0e0e10] text-[#f2f2f3]",
        header: "bg-[#0e0e10]/90 border-[#242428]",
        subtleBg: "bg-[#17171b]",
        pillBg: "bg-[#1f1f24] text-[#e4e4e7]",
        border: "border-[#242428]",
        muted: "text-[#94949c]",
        primaryBtn: "bg-[#f5f5f7] text-[#0e0e10] hover:bg-[#e2e2e6]",
        greenBtn: "bg-[#1a8917] text-[#ffffff] hover:bg-[#156d12]",
        greenText: "text-[#34d399]",
        redText: "text-[#f87171]",
        amberText: "text-[#fbbf24]",
        outlineBtn: "border border-[#323238] text-[#e4e4e7] hover:bg-[#1f1f24]",
        input: "border border-[#2e2e34] bg-[#17171b] text-[#f2f2f3] placeholder:text-[#71717a]",
      }
    : {
        page: "bg-[#ffffff] text-[#242424]",
        header: "bg-[#ffffff]/92 border-[#f0f0f0]",
        subtleBg: "bg-[#fafafa]",
        pillBg: "bg-[#f2f2f2] text-[#242424]",
        border: "border-[#f0f0f0]",
        muted: "text-[#6b6b6b]",
        primaryBtn: "bg-[#191919] text-[#ffffff] hover:bg-[#000000]",
        greenBtn: "bg-[#1a8917] text-[#ffffff] hover:bg-[#156d12]",
        greenText: "text-[#1a8917]",
        redText: "text-[#c94a4a]",
        amberText: "text-[#b45309]",
        outlineBtn: "border border-[#d9d9d9] text-[#242424] hover:border-[#242424]",
        input: "border border-[#e0e0e0] bg-[#ffffff] text-[#242424] placeholder:text-[#9b9b9b]",
      };

  const pendingReviews = useMemo(
    () => (status?.communityMarkets ?? []).filter((m) => m.moderation === "pending"),
    [status]
  );

  const filteredReviews = useMemo(() => {
    const list = status?.communityMarkets ?? [];
    if (reviewFilter === "all") return list;
    return list.filter((m) => m.moderation === reviewFilter);
  }, [status, reviewFilter]);

  const awaitingResolutionCount = useMemo(
    () => (status?.allMarkets ?? []).filter((m) => m.status === "awaiting resolution").length,
    [status]
  );

  const filteredMarkets = useMemo(() => {
    const list = status?.allMarkets ?? [];
    const q = marketQuery.trim().toLowerCase();
    return list.filter((m) => {
      if (marketFilter === "awaiting" && m.status !== "awaiting resolution") return false;
      if (marketFilter !== "all" && marketFilter !== "awaiting" && m.kind !== marketFilter) return false;
      if (q && !m.question.toLowerCase().includes(q) && !m.market.toLowerCase().includes(q) && !m.kind.includes(q)) {
        return false;
      }
      return true;
    });
  }, [status, marketFilter, marketQuery]);

  const expiryTs = Math.floor(Date.parse(`${expiry}:00Z`) / 1000);
  const marketBody = { symbol, expiryTs, strikeUsd: strike ? Number(strike) : undefined };

  // Medium-style serene unlock screen
  if (!secret) {
    return (
      <div className={`min-h-dvh ${c.page} transition-colors`}>
        <main className="mx-auto flex min-h-dvh max-w-[440px] flex-col justify-center px-[24px] py-[48px]">
          <p className={`text-[13px] font-medium tracking-[0.06em] uppercase ${c.muted}`}>Operator Studio</p>
          <h1 className={`${SERIF} mt-[8px] text-[40px] leading-[46px] font-bold tracking-[-0.03em]`}>flick</h1>
          <p className={`mt-[12px] text-[16px] leading-[24px] ${c.muted}`}>
            Sign in with your <code className="text-[14px]">ADMIN_SECRET</code> to review community markets, monitor protocol fees, and manage on-chain operations.
          </p>
          <div className="mt-[28px] flex flex-col gap-[12px]">
            <input
              type="password"
              autoComplete="current-password"
              placeholder="Enter admin secret…"
              className={`h-[46px] w-full rounded-[10px] px-[16px] text-[15px] focus:outline-none ${c.input}`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && unlock()}
              aria-label="admin secret"
            />
            <button
              type="button"
              className={`h-[46px] w-full rounded-full text-[15px] font-medium transition-colors ${c.primaryBtn}`}
              onClick={unlock}
            >
              Unlock Studio
            </button>
          </div>
          {loadError && <p className={`mt-[12px] text-[14px] ${c.redText}`}>{loadError}</p>}
        </main>
      </div>
    );
  }

  const s = status;
  const anyOraclePaused = (s?.oracle ?? []).some((o) => o.paused);
  const keeperLowSol = s?.keeper ? s.keeper.sol < 0.08 : true;
  const healthy = Boolean(s && !anyOraclePaused && !keeperLowSol);

  return (
    <div className={`min-h-dvh ${c.page} transition-colors`}>
      {/* Sticky Medium-style Minimal Top Navigation */}
      <header className={`sticky top-0 z-30 border-b backdrop-blur-md ${c.header}`}>
        <div className="mx-auto flex h-[60px] max-w-[1040px] items-center justify-between px-[20px]">
          <div className="flex items-center gap-[12px]">
            <span className={`${SERIF} text-[26px] leading-none font-bold tracking-[-0.04em]`}>flick</span>
            <span className={`rounded-full px-[10px] py-[3px] text-[12px] font-medium ${c.pillBg}`}>Studio</span>
            {s && (
              <span className={`hidden items-center gap-[6px] text-[12px] sm:inline-flex ${c.muted}`}>
                <span
                  className={`size-[7px] rounded-full ${healthy ? "bg-[#1a8917]" : "bg-[#f59e0b]"}`}
                  aria-hidden
                />
                {healthy ? "All systems operational" : keeperLowSol ? "Keeper SOL low" : "Oracle paused"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-[8px]">
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className={`hidden items-center gap-[4px] rounded-full px-[12px] py-[6px] text-[13px] sm:inline-flex ${c.muted} hover:underline`}
            >
              Live App <ArrowUpRight size={14} />
            </a>
            <a
              href="/api/stats"
              target="_blank"
              rel="noreferrer"
              className={`hidden items-center gap-[4px] rounded-full px-[12px] py-[6px] text-[13px] sm:inline-flex ${c.muted} hover:underline`}
            >
              /api/stats <ArrowUpRight size={14} />
            </a>
            <button
              type="button"
              aria-label="toggle light or dark theme"
              onClick={toggleDark}
              className={`flex size-[34px] items-center justify-center rounded-full ${c.outlineBtn}`}
            >
              {dark ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button
              type="button"
              aria-label="refresh status"
              onClick={() => void load()}
              className={`flex size-[34px] items-center justify-center rounded-full ${c.outlineBtn}`}
            >
              <RefreshCw size={15} />
            </button>
            <button
              type="button"
              aria-label="lock studio"
              onClick={lock}
              className={`flex size-[34px] items-center justify-center rounded-full ${c.outlineBtn}`}
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>

        {/* Medium-style Horizontal Editorial Underline Tabs */}
        <div className="mx-auto max-w-[1040px] overflow-x-auto px-[20px]">
          <nav className="flex items-center gap-[28px]" aria-label="Studio sections">
            {(
              [
                { id: "overview", label: "Overview", badge: null },
                { id: "review", label: "Review Queue", badge: pendingReviews.length > 0 ? pendingReviews.length : null, accent: true },
                { id: "markets", label: "All Markets", badge: s ? s.allMarkets.length : null },
                { id: "create", label: "Create Market", badge: null },
                { id: "activity", label: "Activity", badge: log.length > 0 ? log.length : null },
              ] as const
            ).map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`relative flex shrink-0 items-center gap-[7px] py-[13px] text-[14px] transition-colors ${
                    active ? "font-medium" : `${c.muted}`
                  }`}
                >
                  <span>{item.label}</span>
                  {item.badge !== null && (
                    <span
                      className={`rounded-full px-[7px] py-[1px] text-[11px] font-semibold tabular-nums ${
                        "accent" in item && item.accent ? "bg-[#1a8917] text-[#ffffff]" : c.pillBg
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                  {active && (
                    <span
                      className={`absolute inset-x-0 bottom-0 h-[1.5px] ${dark ? "bg-[#f5f5f7]" : "bg-[#242424]"}`}
                      aria-hidden
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1040px] px-[20px] py-[36px]">
        {/* Live Busy / Error Banners */}
        {busy && (
          <div className={`mb-[24px] flex items-center gap-[10px] rounded-[12px] border px-[16px] py-[12px] text-[14px] ${c.subtleBg} ${c.border}`}>
            <Loader2 size={16} className="animate-spin" />
            <span>{`Executing on Solana devnet: ${busy}…`}</span>
          </div>
        )}
        {loadError && (
          <div className={`mb-[24px] flex items-center gap-[10px] rounded-[12px] border border-[#c94a4a]/40 px-[16px] py-[12px] text-[14px] ${c.redText}`}>
            <AlertTriangle size={16} />
            <span>{loadError}</span>
          </div>
        )}

        {!s ? (
          <div className={`py-[80px] text-center text-[15px] ${c.muted}`}>Loading live Solana devnet state…</div>
        ) : (
          <>
            {/* ───────────────────────── OVERVIEW TAB ───────────────────────── */}
            {tab === "overview" && (
              <div className="flex flex-col gap-[40px]">
                {/* Editorial Title + Quick Action Strip */}
                <section className="flex flex-col justify-between gap-[20px] md:flex-row md:items-end">
                  <div>
                    <h1 className={`${SERIF} text-[36px] leading-[42px] font-bold tracking-[-0.025em]`}>Protocol Overview</h1>
                    <p className={`mt-[6px] text-[15px] ${c.muted}`}>
                      {`Live Solana devnet telemetry · updated ${new Date(s.updatedAt).toLocaleTimeString()}`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-[8px]">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void act({ action: "run-keeper" }, "run keeper")}
                      className={`h-[38px] rounded-full px-[18px] text-[13px] font-medium transition-colors disabled:opacity-45 ${c.primaryBtn}`}
                    >
                      Run Keeper
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void act({ action: "push-prices" }, "push pyth prices")}
                      className={`h-[38px] rounded-full px-[16px] text-[13px] font-medium transition-colors disabled:opacity-45 ${c.outlineBtn}`}
                    >
                      Push Pyth
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void act({ action: "sports-next" }, "create next sports market")}
                      className={`h-[38px] rounded-full px-[16px] text-[13px] font-medium transition-colors disabled:opacity-45 ${c.outlineBtn}`}
                    >
                      + Sports
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void act({ action: "mirror-next" }, "create next mirror market")}
                      className={`h-[38px] rounded-full px-[16px] text-[13px] font-medium transition-colors disabled:opacity-45 ${c.outlineBtn}`}
                    >
                      + World / Mirror
                    </button>
                  </div>
                </section>

                {/* 4-Up Editorial KPI Strip */}
                <section className={`grid gap-[24px] border-y py-[28px] sm:grid-cols-2 lg:grid-cols-4 ${c.border}`}>
                  <div>
                    <p className={`text-[13px] font-medium ${c.muted}`}>Keeper Wallet (1% Fees)</p>
                    <p className={`${SERIF} mt-[8px] text-[34px] leading-[38px] font-bold tracking-[-0.02em] tabular-nums`}>
                      {s.fees.keeperUsdcBalance !== null ? usd(s.fees.keeperUsdcBalance) : "—"}
                    </p>
                    <p className={`mt-[6px] text-[13px] ${c.muted}`}>
                      {`1% creator fee on ${s.fees.keeperFeeMarkets} markets`}
                    </p>
                  </div>

                  <div>
                    <p className={`text-[13px] font-medium ${c.muted}`}>pm-AMM Liquidity</p>
                    <p className={`${SERIF} mt-[8px] text-[34px] leading-[38px] font-bold tracking-[-0.02em] tabular-nums`}>
                      {usdCompact(s.fees.pmAmmLiquidityUsd)}
                    </p>
                    <p className={`mt-[6px] text-[13px] ${c.muted}`}>
                      {`${s.fees.pmAmmActiveMarkets} live · ${s.fees.pmAmmTotalMarkets} total pools`}
                    </p>
                  </div>

                  <div>
                    <p className={`text-[13px] font-medium ${c.muted}`}>Perps Pool & Fees</p>
                    <p className={`${SERIF} mt-[8px] text-[34px] leading-[38px] font-bold tracking-[-0.02em] tabular-nums`}>
                      {s.fees.perpsCumulativeFeesUsd !== null ? usd(s.fees.perpsCumulativeFeesUsd) : "—"}
                    </p>
                    <p className={`mt-[6px] text-[13px] ${c.muted}`}>
                      {`${s.perps.poolTvlUsd !== null ? usdCompact(s.perps.poolTvlUsd) : "—"} TVL · ${s.perps.insuranceUsd !== null ? usd(s.perps.insuranceUsd) : "—"} ins.`}
                    </p>
                  </div>

                  <div>
                    <p className={`text-[13px] font-medium ${c.muted}`}>Action Needed</p>
                    <p className={`${SERIF} mt-[8px] text-[34px] leading-[38px] font-bold tracking-[-0.02em] tabular-nums`}>
                      {pendingReviews.length + awaitingResolutionCount}
                    </p>
                    <div className="mt-[6px] flex flex-wrap gap-[10px] text-[13px]">
                      <button
                        type="button"
                        onClick={() => setTab("review")}
                        className={`font-medium underline underline-offset-2 ${pendingReviews.length > 0 ? c.greenText : c.muted}`}
                      >
                        {`${pendingReviews.length} pending review`}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMarketFilter("awaiting");
                          setTab("markets");
                        }}
                        className={`font-medium underline underline-offset-2 ${awaitingResolutionCount > 0 ? c.amberText : c.muted}`}
                      >
                        {`${awaitingResolutionCount} awaiting settle`}
                      </button>
                    </div>
                  </div>
                </section>

                {/* Revenue & Fee Architecture (Direct Answer to "Do I Earn Trading Fees?") */}
                <section>
                  <div className="mb-[16px] flex items-baseline justify-between gap-[12px]">
                    <div>
                      <h2 className={`${SERIF} text-[22px] font-bold tracking-[-0.015em]`}>Trading Fees & Revenue</h2>
                      <p className={`mt-[2px] text-[14px] ${c.muted}`}>
                        Where every basis point goes on-chain across `$PREDICT` pm-AMM and `flick_perps`.
                      </p>
                    </div>
                  </div>

                  <div className={`divide-y border-y ${c.border}`}>
                    <div className="flex flex-col justify-between gap-[8px] py-[16px] sm:flex-row sm:items-center">
                      <div>
                        <p className="text-[15px] font-medium">Sports, World, Polymarket & Panta Markets (Keeper-Owned)</p>
                        <p className={`text-[13px] ${c.muted}`}>
                          pm-AMM pays half its 2% swap fee (1%) natively to `market.authority` — straight into your keeper wallet.
                        </p>
                      </div>
                      <div className="text-left sm:text-right">
                        <span className={`inline-block text-[14px] font-semibold ${c.greenText}`}>1.00% → You (Keeper)</span>
                        <span className={`block text-[12px] tabular-nums ${c.muted}`}>{`${s.fees.keeperFeeMarkets} fee-earning pools`}</span>
                      </div>
                    </div>

                    <div className="flex flex-col justify-between gap-[8px] py-[16px] sm:flex-row sm:items-center">
                      <div>
                        <p className="text-[15px] font-medium">User-Created Custom Questions (Mode B)</p>
                        <p className={`text-[13px] ${c.muted}`}>
                          Creator wallet is `market.authority`, earning 1% of every trade as an acquisition flywheel (1% to `$PREDICT` DAO).
                        </p>
                      </div>
                      <div className="text-left sm:text-right">
                        <span className="inline-block text-[14px] font-semibold">1.00% → Creator</span>
                        <span className={`block text-[12px] tabular-nums ${c.muted}`}>{`${s.communityMarkets.length} community markets`}</span>
                      </div>
                    </div>

                    <div className="flex flex-col justify-between gap-[8px] py-[16px] sm:flex-row sm:items-center">
                      <div>
                        <p className="text-[15px] font-medium">Trustless Pyth Price Targets (`flick_resolver`)</p>
                        <p className={`text-[13px] ${c.muted}`}>
                          Authority is a keyless 0-byte PDA so no human can rig outcomes. Fees accrue in PDA ATAs (treasury sweep ready for mainnet).
                        </p>
                      </div>
                      <div className="text-left sm:text-right">
                        <span className="inline-block text-[14px] font-semibold tabular-nums">{usd(s.fees.resolverPdaFeesUsd)}</span>
                        <span className={`block text-[12px] ${c.muted}`}>Accrued in resolver PDAs</span>
                      </div>
                    </div>

                    <div className="flex flex-col justify-between gap-[8px] py-[16px] sm:flex-row sm:items-center">
                      <div>
                        <p className="text-[15px] font-medium">Perpetual Futures (`flick_perps`)</p>
                        <p className={`text-[13px] ${c.muted}`}>
                          {`${s.perps.feeBps !== null ? (s.perps.feeBps / 100).toFixed(2) : "0.10"}% open & close fee compounds inside LP Pool (80%) and Insurance Fund (20%).`}
                        </p>
                      </div>
                      <div className="text-left sm:text-right">
                        <span className="inline-block text-[14px] font-semibold tabular-nums">
                          {s.fees.perpsCumulativeFeesUsd !== null ? usd(s.fees.perpsCumulativeFeesUsd) : "—"}
                        </span>
                        <span className={`block text-[12px] ${c.muted}`}>Compounded in pool</span>
                      </div>
                    </div>
                  </div>
                </section>

                {/* Two-Column Editorial Details: Perps & Oracles | Keeper & Config */}
                <section className="grid gap-[40px] lg:grid-cols-2">
                  {/* Left: Perp Markets & Oracles */}
                  <div className="flex flex-col gap-[32px]">
                    <div>
                      <h2 className={`${SERIF} text-[22px] font-bold tracking-[-0.015em]`}>Perp Markets</h2>
                      <div className={`mt-[12px] divide-y border-t ${c.border}`}>
                        {s.perps.markets.map((m) => {
                          const totalOi = m.longOiUsd + m.shortOiUsd;
                          const capPct = m.oiCapUsd > 0 ? Math.min(100, (Math.max(m.longOiUsd, m.shortOiUsd) / m.oiCapUsd) * 100) : 0;
                          return (
                            <div key={m.symbol} className="py-[14px]">
                              <div className="flex items-baseline justify-between">
                                <div className="flex items-center gap-[8px]">
                                  <span className="text-[16px] font-semibold">{m.symbol}</span>
                                  {m.paused && (
                                    <span className={`rounded-full px-[8px] py-[1px] text-[11px] font-semibold ${c.redText} ${c.pillBg}`}>
                                      Paused
                                    </span>
                                  )}
                                </div>
                                <span className={`text-[13px] tabular-nums ${c.muted}`}>
                                  {`${m.longCount}↑ ${m.shortCount}↓ swipes · ${fundingLabel(m.fundingPerHour)}`}
                                </span>
                              </div>
                              <div className={`mt-[8px] h-[5px] w-full overflow-hidden rounded-full ${c.pillBg}`}>
                                <div
                                  className="h-full rounded-full bg-[#1a8917]"
                                  style={{ width: `${Math.max(totalOi > 0 ? 3 : 0, capPct)}%` }}
                                />
                              </div>
                              <p className={`mt-[6px] text-[13px] tabular-nums ${c.muted}`}>
                                {`Long ${usdCompact(m.longOiUsd)} · Short ${usdCompact(m.shortOiUsd)} · Side cap ${usdCompact(m.oiCapUsd)}`}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-baseline justify-between">
                        <h2 className={`${SERIF} text-[22px] font-bold tracking-[-0.015em]`}>Pyth Oracles</h2>
                        <span className={`text-[12px] ${c.muted}`}>Max 30s age for trades</span>
                      </div>
                      <div className={`mt-[12px] divide-y border-t ${c.border}`}>
                        {s.oracle.map((o) => (
                          <div key={o.symbol} className="flex items-center justify-between py-[12px] text-[14px]">
                            <span className="font-medium">{o.symbol}</span>
                            <span className="flex items-center gap-[10px] tabular-nums">
                              <span>{usd(o.priceUsd)}</span>
                              <span className={`text-[13px] ${o.paused ? c.redText : c.greenText}`}>
                                {`${o.ageSecs}s · ${o.paused ? "paused" : "live"}`}
                              </span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Right: Keeper Wallet & Server Config */}
                  <div className="flex flex-col gap-[32px]">
                    <div>
                      <h2 className={`${SERIF} text-[22px] font-bold tracking-[-0.015em]`}>Keeper Wallet</h2>
                      {s.keeper ? (
                        <div className={`mt-[12px] rounded-[14px] border p-[20px] ${c.subtleBg} ${c.border}`}>
                          <div className="flex items-center justify-between gap-[8px]">
                            <a
                              href={explorer("address", s.keeper.address)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-[6px] font-mono text-[14px] underline underline-offset-2"
                            >
                              {shortAddr(s.keeper.address)}
                              <ExternalLink size={13} />
                            </a>
                            <span className={`text-[12px] ${keeperLowSol ? c.redText : c.greenText}`}>
                              {keeperLowSol ? "Low SOL (< 0.08)" : "SOL Healthy"}
                            </span>
                          </div>
                          <div className="mt-[16px] grid grid-cols-2 gap-[16px]">
                            <div>
                              <p className={`text-[12px] ${c.muted}`}>SOL Balance</p>
                              <p className={`mt-[2px] text-[22px] font-bold tabular-nums ${keeperLowSol ? c.redText : ""}`}>
                                {`${s.keeper.sol.toFixed(4)} SOL`}
                              </p>
                            </div>
                            <div>
                              <p className={`text-[12px] ${c.muted}`}>USDC Balance</p>
                              <p className="mt-[2px] text-[22px] font-bold tabular-nums">{usd(s.keeper.usdc)}</p>
                            </div>
                          </div>
                          <p className={`mt-[12px] text-[13px] leading-[19px] ${c.muted}`}>
                            Pays Pyth pushes, resolutions, market seeding, and SPL Memo approvals; receives 1% swap fees on all keeper-created sports & mirror markets.
                          </p>
                          <div className="mt-[16px] flex flex-wrap gap-[8px]">
                            <button
                              type="button"
                              disabled={busy !== null || !s.config.faucetAuthority}
                              onClick={() => void act({ action: "fund-keeper", usdc: 1000 }, "mint $1,000 USDC to keeper")}
                              className={`h-[36px] rounded-full px-[16px] text-[13px] font-medium disabled:opacity-45 ${c.primaryBtn}`}
                            >
                              Mint $1,000 Test USDC
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className={`mt-[12px] text-[14px] ${c.redText}`}>
                          KEEPER_SECRET_KEY is not set — keeper operations and approvals are disabled.
                        </p>
                      )}
                    </div>

                    <div>
                      <h2 className={`${SERIF} text-[22px] font-bold tracking-[-0.015em]`}>Environment & Safety</h2>
                      <div className={`mt-[12px] divide-y border-t ${c.border}`}>
                        {(
                          [
                            ["PYTH_API_KEY", s.config.pythApiKey, "Hermes prices, history & resolutions"],
                            ["KEEPER_SECRET_KEY", s.config.keeperKey, "Signs pushes, resolutions & approvals"],
                            ["CRON_SECRET", s.config.cronSecret, "5-min GitHub Actions keeper schedule"],
                            ["ADMIN_SECRET", s.config.adminSecret, "Studio lock (falls back to CRON_SECRET)"],
                            ["FAUCET_AUTHORITY", s.config.faucetAuthority, "User faucet & keeper USDC minting"],
                          ] as const
                        ).map(([name, ok, desc]) => (
                          <div key={name} className="flex items-center justify-between gap-[12px] py-[11px]">
                            <div>
                              <p className="font-mono text-[13px] font-medium">{name}</p>
                              <p className={`text-[12px] ${c.muted}`}>{desc}</p>
                            </div>
                            <span className={`text-[13px] font-medium ${ok ? c.greenText : c.redText}`}>
                              {ok ? "Set" : "Missing"}
                            </span>
                          </div>
                        ))}
                        <div className="flex items-center justify-between py-[11px] text-[14px]">
                          <span className={c.muted}>Open TP / SL Trigger Orders</span>
                          <span className="font-semibold tabular-nums">{s.perps.triggerOrders}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {/* ───────────────────────── REVIEW QUEUE TAB ───────────────────────── */}
            {tab === "review" && (
              <div className="mx-auto max-w-[760px]">
                <h1 className={`${SERIF} text-[36px] leading-[42px] font-bold tracking-[-0.025em]`}>
                  Community Review Queue
                </h1>
                <p className={`mt-[8px] text-[15px] leading-[22px] ${c.muted}`}>
                  User-posed custom questions (`5e9` namespace) are tradable immediately via direct share links, and wait here until you verify eligibility and sign an on-chain SPL Memo v2 approval for the public feed.
                </p>

                <div className={`mt-[24px] flex flex-wrap gap-[8px] border-b pb-[16px] ${c.border}`}>
                  {(["pending", "approved", "hidden", "all"] as const).map((f) => {
                    const count =
                      f === "all"
                        ? s.communityMarkets.length
                        : s.communityMarkets.filter((m) => m.moderation === f).length;
                    const active = reviewFilter === f;
                    return (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setReviewFilter(f)}
                        className={`h-[34px] rounded-full px-[14px] text-[13px] font-medium capitalize transition-colors ${
                          active ? c.primaryBtn : c.pillBg
                        }`}
                      >
                        {`${f} (${count})`}
                      </button>
                    );
                  })}
                </div>

                {filteredReviews.length === 0 ? (
                  <div className={`py-[64px] text-center ${c.muted}`}>
                    <p className={`${SERIF} text-[20px]`}>All caught up.</p>
                    <p className="mt-[6px] text-[14px]">
                      {reviewFilter === "pending"
                        ? "No user-created custom questions are waiting for eligibility review."
                        : `No ${reviewFilter} community markets yet.`}
                    </p>
                  </div>
                ) : (
                  <div className={`divide-y ${c.border}`}>
                    {filteredReviews.map((m) => (
                      <article key={m.market} className="py-[24px]">
                        <div className="flex flex-wrap items-center gap-[8px] text-[12px]">
                          <span
                            className={`rounded-full px-[9px] py-[2px] font-semibold uppercase ${
                              m.moderation === "approved"
                                ? "bg-[#1a8917]/15 text-[#1a8917]"
                                : m.moderation === "pending"
                                  ? "bg-[#f59e0b]/15 text-[#b45309]"
                                  : "bg-[#c94a4a]/15 text-[#c94a4a]"
                            }`}
                          >
                            {m.moderation === "pending" ? "Pending Review" : m.moderation}
                          </span>
                          <span className={c.muted}>·</span>
                          <a
                            href={explorer("address", m.creator)}
                            target="_blank"
                            rel="noreferrer"
                            className={`inline-flex items-center gap-[3px] hover:underline ${c.muted}`}
                          >
                            {handleOf(m.creator)
                              ? `Creator ${handleOf(m.creator)} (${shortAddr(m.creator)})`
                              : `Creator ${shortAddr(m.creator)}`}{" "}
                            <ExternalLink size={11} />
                          </a>
                          <span className={c.muted}>·</span>
                          <span className={`tabular-nums ${c.muted}`}>{`Ends ${utcDateTime(m.expiryTs)}`}</span>
                        </div>

                        <h3 className={`${SERIF} mt-[10px] text-[22px] leading-[28px] font-bold`}>{m.question}</h3>

                        <div className={`mt-[10px] flex flex-wrap items-center gap-[16px] text-[14px] tabular-nums ${c.muted}`}>
                          <span>{`Yes ${m.probYes === null ? "—" : `${(m.probYes * 100).toFixed(1)}%`}`}</span>
                          <span>{`Liquidity ${m.liquidityUsd === null ? "—" : usd(m.liquidityUsd)}`}</span>
                          <span className="capitalize">
                            {m.marketStatus === "resolved" ? `Resolved (${m.winner ?? "?"})` : m.marketStatus}
                          </span>
                        </div>

                        <div className="mt-[18px] flex flex-wrap items-center gap-[10px]">
                          {m.moderation !== "approved" && (
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() =>
                                void act(
                                  { action: "approve-market", market: m.market, approved: true },
                                  `approve "${m.question}"`
                                )
                              }
                              className={`inline-flex h-[36px] items-center gap-[6px] rounded-full px-[18px] text-[13px] font-medium disabled:opacity-45 ${c.greenBtn}`}
                            >
                              <Check size={14} /> Approve for Public Feed
                            </button>
                          )}
                          {m.moderation !== "hidden" && (
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() =>
                                void act(
                                  { action: "approve-market", market: m.market, approved: false },
                                  `hide "${m.question}"`
                                )
                              }
                              className={`h-[36px] rounded-full px-[16px] text-[13px] font-medium disabled:opacity-45 ${c.outlineBtn}`}
                            >
                              Hide
                            </button>
                          )}
                          <a
                            href={`/?card=prediction-${m.market}`}
                            target="_blank"
                            rel="noreferrer"
                            className={`inline-flex h-[36px] items-center gap-[4px] rounded-full px-[14px] text-[13px] ${c.muted} hover:underline`}
                          >
                            Preview Card <ArrowUpRight size={14} />
                          </a>
                          <a
                            href={explorer("address", m.market)}
                            target="_blank"
                            rel="noreferrer"
                            className={`inline-flex h-[36px] items-center gap-[4px] rounded-full px-[10px] text-[13px] ${c.muted} hover:underline`}
                          >
                            Explorer <ExternalLink size={12} />
                          </a>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ───────────────────────── ALL MARKETS TAB ───────────────────────── */}
            {tab === "markets" && (
              <div>
                <div className="flex flex-col justify-between gap-[16px] md:flex-row md:items-end">
                  <div>
                    <h1 className={`${SERIF} text-[36px] leading-[42px] font-bold tracking-[-0.025em]`}>All Markets</h1>
                    <p className={`mt-[6px] text-[15px] ${c.muted}`}>
                      {`${filteredMarkets.length} of ${s.allMarkets.length} Flick markets on $PREDICT pm-AMM`}
                    </p>
                  </div>

                  <div className="relative w-full md:w-[300px]">
                    <Search size={15} className={`pointer-events-none absolute top-1/2 left-[14px] -translate-y-1/2 ${c.muted}`} />
                    <input
                      type="text"
                      value={marketQuery}
                      onChange={(e) => setMarketQuery(e.target.value)}
                      placeholder="Search questions or addresses…"
                      aria-label="search markets"
                      className={`h-[40px] w-full rounded-full pr-[16px] pl-[38px] text-[14px] focus:outline-none ${c.input}`}
                    />
                  </div>
                </div>

                {/* Filter Pills */}
                <div className={`mt-[20px] flex flex-wrap gap-[8px] border-b pb-[16px] ${c.border}`}>
                  {(
                    [
                      { id: "all", label: "All" },
                      { id: "awaiting", label: `Awaiting Settle (${awaitingResolutionCount})` },
                      { id: "pyth", label: "Pyth" },
                      { id: "sports", label: "Sports" },
                      { id: "world", label: "World" },
                      { id: "polymarket", label: "Polymarket" },
                      { id: "panta", label: "Panta" },
                      { id: "community", label: "Community" },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setMarketFilter(f.id)}
                      className={`h-[32px] rounded-full px-[13px] text-[13px] font-medium transition-colors ${
                        marketFilter === f.id ? c.primaryBtn : c.pillBg
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {/* Editorial Market Directory */}
                <div className={`divide-y ${c.border}`}>
                  {filteredMarkets.map((m) => (
                    <div
                      key={m.market}
                      className="flex flex-col justify-between gap-[12px] py-[18px] md:flex-row md:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-[8px] text-[12px]">
                          <span className={`rounded-full px-[8px] py-[2px] font-medium ${c.pillBg}`}>
                            {KIND_LABELS[m.kind]}
                          </span>
                          {m.keeperOwned && (
                            <span className={`font-medium ${c.greenText}`}>1% fee → Keeper</span>
                          )}
                          {m.moderation && (
                            <span className={`font-medium capitalize ${m.moderation === "approved" ? c.greenText : m.moderation === "pending" ? c.amberText : c.redText}`}>
                              {m.moderation}
                            </span>
                          )}
                          <span className={c.muted}>·</span>
                          <span className={`tabular-nums ${c.muted}`}>{utcDateTime(m.expiryTs)}</span>
                        </div>

                        <p className="mt-[6px] text-[16px] leading-[22px] font-medium">{m.question}</p>

                        <div className={`mt-[6px] flex flex-wrap items-center gap-[14px] text-[13px] tabular-nums ${c.muted}`}>
                          <span>{`Yes ${m.probYes === null ? "—" : `${(m.probYes * 100).toFixed(1)}%`}`}</span>
                          <span>{`Pool ${m.liquidityUsd === null ? "—" : usd(m.liquidityUsd)}`}</span>
                          <span
                            className={
                              m.status === "awaiting resolution"
                                ? c.amberText
                                : m.status === "live"
                                  ? c.greenText
                                  : c.muted
                            }
                          >
                            {m.status === "resolved"
                              ? `${(m.winner ?? "?").toUpperCase()} won${m.resolvedPriceUsd !== null ? ` · ${usd(m.resolvedPriceUsd)}` : ""}`
                              : m.status}
                          </span>
                          <a
                            href={`/?card=prediction-${m.market}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-[2px] underline underline-offset-2"
                          >
                            Open <ArrowUpRight size={12} />
                          </a>
                          <a
                            href={explorer("address", m.market)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-[2px] underline underline-offset-2"
                          >
                            Explorer <ExternalLink size={11} />
                          </a>
                        </div>
                      </div>

                      {/* Contextual Operator Actions */}
                      <div className="flex shrink-0 flex-wrap items-center gap-[8px]">
                        {m.kind === "pyth" && m.status === "awaiting resolution" && (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void act({ action: "resolve", market: m.market }, `resolve pyth "${m.question}"`)}
                            className={`h-[34px] rounded-full px-[14px] text-[13px] font-medium disabled:opacity-45 ${c.primaryBtn}`}
                          >
                            Resolve Pyth
                          </button>
                        )}
                        {m.keeperOwned && m.status === "awaiting resolution" && (
                          <>
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() =>
                                void act(
                                  { action: "resolve-keeper-market", market: m.market, side: "yes" },
                                  `settle YES "${m.question}"`
                                )
                              }
                              className={`h-[34px] rounded-full px-[13px] text-[13px] font-medium disabled:opacity-45 ${c.greenBtn}`}
                            >
                              Settle YES
                            </button>
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() =>
                                void act(
                                  { action: "resolve-keeper-market", market: m.market, side: "no" },
                                  `settle NO "${m.question}"`
                                )
                              }
                              className={`h-[34px] rounded-full px-[13px] text-[13px] font-medium disabled:opacity-45 ${c.outlineBtn}`}
                            >
                              Settle NO
                            </button>
                          </>
                        )}
                        {m.status === "live" && (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() =>
                              void act({ action: "add-liquidity", market: m.market, liquidityUsd: 100 }, `add $100 to "${m.question}"`)
                            }
                            className={`inline-flex h-[34px] items-center gap-[4px] rounded-full px-[13px] text-[13px] font-medium disabled:opacity-45 ${c.outlineBtn}`}
                          >
                            <Plus size={13} /> $100
                          </button>
                        )}
                        {m.kind === "community" && m.moderation !== "approved" && (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() =>
                              void act({ action: "approve-market", market: m.market, approved: true }, `approve "${m.question}"`)
                            }
                            className={`h-[34px] rounded-full px-[13px] text-[13px] font-medium disabled:opacity-45 ${c.greenBtn}`}
                          >
                            Approve
                          </button>
                        )}
                        {m.kind === "community" && m.moderation !== "hidden" && (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() =>
                              void act({ action: "approve-market", market: m.market, approved: false }, `hide "${m.question}"`)
                            }
                            className={`h-[34px] rounded-full px-[13px] text-[13px] font-medium disabled:opacity-45 ${c.outlineBtn}`}
                          >
                            Hide
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {filteredMarkets.length === 0 && (
                    <p className={`py-[48px] text-center text-[15px] ${c.muted}`}>No markets match that filter.</p>
                  )}
                </div>
              </div>
            )}

            {/* ───────────────────────── CREATE MARKET TAB ───────────────────────── */}
            {tab === "create" && (
              <div className="mx-auto max-w-[600px]">
                <h1 className={`${SERIF} text-[36px] leading-[42px] font-bold tracking-[-0.025em]`}>
                  Publish a Pyth Market
                </h1>
                <p className={`mt-[8px] text-[15px] leading-[22px] ${c.muted}`}>
                  Creates a trustless `flick_resolver` market seeded from the keeper wallet. Minimum 1 hour out; settles permissionlessly from Pyth at expiry with zero human key.
                </p>

                <div className="mt-[28px] flex flex-col gap-[22px]">
                  <div>
                    <p className={`mb-[10px] text-[13px] font-medium ${c.muted}`}>Asset</p>
                    <div className="flex flex-wrap gap-[8px]">
                      {ASSET_SYMBOLS.map((sym) => (
                        <button
                          key={sym}
                          type="button"
                          aria-pressed={symbol === sym}
                          onClick={() => {
                            setSymbol(sym);
                            setPreview(null);
                          }}
                          className={`h-[36px] rounded-full px-[16px] text-[13px] font-medium transition-colors ${
                            symbol === sym ? c.primaryBtn : c.pillBg
                          }`}
                        >
                          {sym}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-[16px] sm:grid-cols-2">
                    <label className="block">
                      <span className={`mb-[6px] block text-[13px] font-medium ${c.muted}`}>Expiry (UTC)</span>
                      <input
                        type="datetime-local"
                        className={`h-[44px] w-full rounded-[10px] px-[14px] text-[14px] focus:outline-none ${c.input}`}
                        value={expiry}
                        onChange={(e) => {
                          setExpiry(e.target.value);
                          setPreview(null);
                        }}
                      />
                    </label>

                    <label className="block">
                      <span className={`mb-[6px] block text-[13px] font-medium ${c.muted}`}>Strike USD (blank = spot)</span>
                      <input
                        inputMode="decimal"
                        placeholder="Auto-rounded spot"
                        className={`h-[44px] w-full rounded-[10px] px-[14px] text-[14px] focus:outline-none ${c.input}`}
                        value={strike}
                        onChange={(e) => {
                          setStrike(e.target.value);
                          setPreview(null);
                        }}
                      />
                    </label>
                  </div>

                  <label className="block">
                    <span className={`mb-[6px] block text-[13px] font-medium ${c.muted}`}>Initial Keeper Liquidity (USDC)</span>
                    <input
                      inputMode="decimal"
                      className={`h-[44px] w-full rounded-[10px] px-[14px] text-[14px] focus:outline-none ${c.input}`}
                      value={liquidity}
                      onChange={(e) => setLiquidity(e.target.value)}
                    />
                  </label>

                  {preview && (
                    <div className={`rounded-[14px] border p-[20px] ${c.subtleBg} ${c.border}`}>
                      <p className={`text-[12px] font-semibold tracking-[0.04em] uppercase ${c.greenText}`}>
                        Black-Scholes Preview
                      </p>
                      <p className={`${SERIF} mt-[6px] text-[22px] leading-[28px] font-bold`}>{preview.question}</p>
                      <p className={`mt-[8px] text-[14px] tabular-nums ${c.muted}`}>
                        {`Spot ${usd(preview.spotUsd)} · σ ${(preview.sigma * 100).toFixed(0)}% · Opens at ${(preview.openingProb * 100).toFixed(1)}% Yes`}
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-[10px] pt-[4px]">
                    <button
                      type="button"
                      disabled={busy !== null || !Number.isFinite(expiryTs)}
                      onClick={async () => {
                        const r = await act({ action: "propose-market", ...marketBody }, `preview ${symbol} market`);
                        const t = r?.terms as typeof preview | undefined;
                        if (t) setPreview(t);
                      }}
                      className={`h-[44px] rounded-full px-[24px] text-[14px] font-medium disabled:opacity-45 ${c.outlineBtn}`}
                    >
                      Preview Odds
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null || preview === null}
                      onClick={async () => {
                        await act(
                          { action: "create-market", ...marketBody, liquidityUsd: Number(liquidity) },
                          `publish ${symbol} market`
                        );
                        setPreview(null);
                      }}
                      className={`h-[44px] rounded-full px-[28px] text-[14px] font-medium disabled:opacity-40 ${c.greenBtn}`}
                    >
                      Publish Market
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* ───────────────────────── ACTIVITY LOG TAB ───────────────────────── */}
            {tab === "activity" && (
              <div className="mx-auto max-w-[760px]">
                <h1 className={`${SERIF} text-[36px] leading-[42px] font-bold tracking-[-0.025em]`}>Activity Log</h1>
                <p className={`mt-[6px] text-[15px] ${c.muted}`}>
                  Transactions and keeper runs executed during this Studio session.
                </p>

                {log.length === 0 ? (
                  <p className={`py-[64px] text-center text-[15px] ${c.muted}`}>
                    No actions run yet. Trigger any operation from Overview, Review Queue, or All Markets.
                  </p>
                ) : (
                  <div className={`mt-[24px] divide-y border-t ${c.border}`}>
                    {log.map((e) => {
                      const sigs = [...new Set(e.text.match(SIGNATURE) ?? [])];
                      return (
                        <div key={e.at} className="py-[20px]">
                          <div className="flex items-center justify-between gap-[12px]">
                            <span className="text-[15px] font-medium">{e.action}</span>
                            <span className={`text-[13px] font-medium ${e.ok ? c.greenText : c.redText}`}>
                              {`${new Date(e.at).toLocaleTimeString()} · ${e.ok ? "Confirmed" : "Failed"}`}
                            </span>
                          </div>
                          {sigs.length > 0 && (
                            <div className="mt-[8px] flex flex-wrap gap-[8px]">
                              {sigs.map((sig) => (
                                <a
                                  key={sig}
                                  href={explorer("tx", sig)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className={`inline-flex items-center gap-[4px] rounded-full px-[10px] py-[3px] font-mono text-[12px] ${c.pillBg} hover:underline`}
                                >
                                  {`${sig.slice(0, 8)}…`} <ExternalLink size={11} />
                                </a>
                              ))}
                            </div>
                          )}
                          <pre
                            className={`mt-[10px] max-h-[220px] overflow-auto rounded-[10px] border p-[12px] font-mono text-[12px] whitespace-pre-wrap ${c.subtleBg} ${c.border} ${c.muted}`}
                          >
                            {e.text}
                          </pre>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
