"use client";

import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Inbox,
  Layers,
  Loader2,
  LogOut,
  Moon,
  PenLine,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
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

type AdminTab = "overview" | "review" | "markets" | "write" | "activity";
type MarketFilter = "all" | "awaiting" | AdminMarketKind;
type ReviewFilter = "pending" | "approved" | "hidden" | "all";

interface LogEntry {
  at: number;
  action: string;
  ok: boolean;
  text: string;
}

function toInputUtc(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 16);
}

function shortAddr(addr: string): string {
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

const KIND_LABELS: Record<AdminMarketKind, string> = {
  pyth: "Pyth Price",
  sports: "Sports",
  world: "World",
  polymarket: "Polymarket",
  panta: "Panta",
  community: "Community",
  other: "Other",
};

const LIQUIDITY_PRESETS = [50, 100, 250, 500] as const;

function Linkify({ text, accent }: { text: string; accent: string }) {
  const parts: (string | { sig: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(SIGNATURE)) {
    const i = m.index ?? 0;
    if (i > last) parts.push(text.slice(last, i));
    parts.push({ sig: m[0] });
    last = i + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return (
    <>
      {parts.map((p, i) =>
        typeof p === "string" ? (
          <span key={i}>{p}</span>
        ) : (
          <a
            key={i}
            href={explorer("tx", p.sig)}
            target="_blank"
            rel="noreferrer"
            className={`underline underline-offset-2 ${accent}`}
          >
            {`${p.sig.slice(0, 6)}…${p.sig.slice(-4)}`}
          </a>
        )
      )}
    </>
  );
}

/**
 * Modern Medium Writing & Partner Studio for `flick` — 100% Satoshi typography,
 * persistent left studio rail, visual liquidity bar chart, distraction-free market composer,
 * inline odds meters on every market row, and collapsible system diagnostics.
 */
export function AdminPanel() {
  const { handleOf, byHandle } = useHandles();
  const [secret, setSecret] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [tab, setTab] = useState<AdminTab>("overview");
  const [showSystem, setShowSystem] = useState(false);
  const [hoveredKind, setHoveredKind] = useState<AdminMarketKind | null>(null);

  // Send USDC to any wallet (or @username)
  const [sendRecipient, setSendRecipient] = useState("");
  const [sendAmount, setSendAmount] = useState("500");
  const [sendSource, setSendSource] = useState<"keeper" | "mint">("keeper");
  const [copiedKeeper, setCopiedKeeper] = useState(false);

  const copyKeeperAddress = (addr: string) => {
    void navigator.clipboard
      .writeText(addr)
      .then(() => {
        setCopiedKeeper(true);
        setTimeout(() => setCopiedKeeper(false), 1800);
      })
      .catch(() => undefined);
  };

  // Filters
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("pending");
  const [marketFilter, setMarketFilter] = useState<MarketFilter>("all");
  const [marketQuery, setMarketQuery] = useState("");

  // Medium-style Market Writer state
  const now = Math.floor(Date.now() / 1000);
  const [symbol, setSymbol] = useState<AssetSymbol>("SOL");
  const [expiry, setExpiry] = useState(() => toInputUtc(now - (now % 3600) + 24 * 3600));
  const [strike, setStrike] = useState("");
  const [liquidity, setLiquidity] = useState("100");
  const [preview, setPreview] = useState<{ question: string; openingProb: number; sigma: number; spotUsd: number } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.adminRoute = "1";
    try {
      setSecret(window.sessionStorage.getItem(SECRET_KEY));
      const savedTheme = window.localStorage.getItem(MODE_KEY);
      if (savedTheme === "dark" || savedTheme === "light") {
        root.dataset.adminMode = savedTheme;
      }
    } catch {
      // Storage blocked.
    }
    const isDark = root.dataset.adminMode === "dark";
    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((m) => m.setAttribute("content", isDark ? "#0c0c0d" : "#ffffff"));
    return () => {
      delete root.dataset.adminRoute;
    };
  }, []);

  const toggleDark = () => {
    const root = document.documentElement;
    const nextDark = root.dataset.adminMode !== "dark";
    const mode = nextDark ? "dark" : "light";
    root.dataset.adminMode = mode;
    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((m) => m.setAttribute("content", nextDark ? "#0c0c0d" : "#ffffff"));
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {
      // Ignore.
    }
  };

  const load = useCallback(async () => {
    if (!secret) return;
    try {
      const res = await fetch("/api/admin/status", { headers: { Authorization: `Bearer ${secret}` }, cache: "no-store" });
      if (res.status === 401) {
        window.sessionStorage.removeItem(SECRET_KEY);
        setSecret(null);
        setLoadError("Invalid studio secret.");
        return;
      }
      if (!res.ok) throw new Error(await res.text());
      setStatus((await res.json()) as AdminStatus);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, [secret]);

  useEffect(() => {
    if (!secret) return;
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [secret, load]);

  const act = async (body: AdminAction, label: string): Promise<Record<string, unknown> | null> => {
    if (!secret) return null;
    setBusy(label);
    try {
      const res = await fetch("/api/admin/action", {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const text = await res.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { raw: text };
      }
      const ok = res.ok;
      const summary = ok ? JSON.stringify(parsed) : String(parsed.error ?? text);
      setLog((l) => [{ at: Date.now(), action: label, ok, text: summary }, ...l].slice(0, 60));
      if (ok && body.action === "approve-market") {
        const nextMod = body.approved ? "approved" : "hidden";
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                communityMarkets: prev.communityMarkets.map((m) =>
                  m.market === body.market ? { ...m, moderation: nextMod } : m
                ),
                allMarkets: prev.allMarkets.map((m) =>
                  m.market === body.market ? { ...m, moderation: nextMod } : m
                ),
              }
            : prev
        );
      }
      if (ok && body.action !== "propose-market") void load();
      return ok ? parsed : null;
    } catch (e) {
      setLog((l) => [{ at: Date.now(), action: label, ok: false, text: e instanceof Error ? e.message : String(e) }, ...l]);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const parsedExpiryTs = Math.floor(Date.parse(expiry.endsWith("Z") ? expiry : `${expiry}Z`) / 1000);
  const parsedStrike = strike.trim() ? Number(strike) : undefined;
  const parsedLiquidity = Number(liquidity);

  // Auto-preview Black-Scholes terms whenever the Write Market canvas is open and inputs change.
  useEffect(() => {
    if (!secret || tab !== "write" || !Number.isFinite(parsedExpiryTs)) return;
    let cancelled = false;
    setPreviewLoading(true);
    const timer = setTimeout(() => {
      fetch("/api/admin/action", {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "propose-market",
          symbol,
          expiryTs: parsedExpiryTs,
          strikeUsd: parsedStrike,
        }),
      })
        .then((r) => (r.ok ? (r.json() as Promise<Record<string, unknown>>) : null))
        .then((data) => {
          if (cancelled || !data) return;
          const t = (data.terms as Record<string, unknown> | undefined) ?? data;
          setPreview({
            question: String(t.question ?? ""),
            openingProb: Number(t.openingProb ?? 0.5),
            sigma: Number(t.sigma ?? 0),
            spotUsd: Number(t.spotUsd ?? 0),
          });
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [secret, tab, symbol, parsedExpiryTs, parsedStrike]);

  const submitSecret = (e: React.FormEvent) => {
    e.preventDefault();
    const s = draft.trim();
    if (!s) return;
    window.sessionStorage.setItem(SECRET_KEY, s);
    setSecret(s);
    setDraft("");
    setLoadError(null);
  };

  const lock = () => {
    window.sessionStorage.removeItem(SECRET_KEY);
    setSecret(null);
    setStatus(null);
  };

  // Curated Medium + X Design-Engineer Palette driven by CSS variables (`html[data-admin-mode]`)
  // so SSR HTML and first paint match the saved mode with zero light-mode flash.
  const c = {
    bg: "bg-[var(--adm-bg)]",
    headerBg: "bg-[var(--adm-header-bg)]",
    rail: "bg-[var(--adm-rail)]",
    card: "bg-[var(--adm-card)]",
    cardHover: "hover:border-[var(--adm-card-hover)]",
    text: "text-[var(--adm-text)]",
    muted: "text-[var(--adm-muted)]",
    faint: "text-[var(--adm-faint)]",
    border: "border-[var(--adm-border)]",
    divide: "divide-[var(--adm-border)]",
    hoverBg: "hover:bg-[var(--adm-hover-bg)]",
    activeNav: "bg-[var(--adm-active-nav)] text-[var(--adm-text)] font-semibold",
    pillBg: "bg-[var(--adm-pill-bg)] text-[var(--adm-pill-text)]",
    inputBg: "bg-transparent text-[var(--adm-text)] placeholder:text-[var(--adm-faint)]",
    primaryBtn: "bg-[var(--adm-primary-bg)] text-[var(--adm-primary-text)] hover:bg-[var(--adm-primary-hover)]",
    outlineBtn: "border border-[var(--adm-outline-border)] text-[var(--adm-outline-text)] hover:bg-[var(--adm-outline-hover)]",
    greenBtn: "bg-[#1a8917] text-[#ffffff] hover:bg-[var(--adm-green-btn-hover)]",
    greenText: "text-[var(--adm-green-text)]",
    greenBar: "bg-[var(--adm-green-bar)]",
    greenBarSoft: "bg-[var(--adm-green-bar-soft)]",
    redText: "text-[var(--adm-red-text)]",
    amberText: "text-[var(--adm-amber-text)]",
    underline: "bg-[var(--adm-text)]",
  };

  const pendingReviews = useMemo(
    () => (status?.communityMarkets ?? []).filter((m) => m.moderation === "pending"),
    [status]
  );

  const awaitingResolutionCount = useMemo(
    () => (status?.allMarkets ?? []).filter((m) => m.status === "awaiting resolution").length,
    [status]
  );

  const filteredReviews = useMemo(() => {
    const list = status?.communityMarkets ?? [];
    if (reviewFilter === "all") return list;
    return list.filter((m) => m.moderation === reviewFilter);
  }, [status, reviewFilter]);

  const filteredMarkets = useMemo(() => {
    const list = status?.allMarkets ?? [];
    const q = marketQuery.trim().toLowerCase();
    return list.filter((m) => {
      if (marketFilter === "awaiting" && m.status !== "awaiting resolution") return false;
      if (marketFilter !== "all" && marketFilter !== "awaiting" && m.kind !== marketFilter) return false;
      if (q && !m.question.toLowerCase().includes(q) && !m.market.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [status, marketFilter, marketQuery]);

  // Visual bar chart series: liquidity & market count grouped by category.
  const categoryStats = useMemo(() => {
    const order: AdminMarketKind[] = ["sports", "world", "pyth", "polymarket", "panta", "community"];
    const map = new Map<AdminMarketKind, { kind: AdminMarketKind; label: string; count: number; live: number; liquidity: number }>();
    for (const k of order) {
      map.set(k, { kind: k, label: KIND_LABELS[k], count: 0, live: 0, liquidity: 0 });
    }
    for (const m of status?.allMarkets ?? []) {
      const key = map.has(m.kind) ? m.kind : "pyth";
      const entry = map.get(key)!;
      entry.count += 1;
      if (m.status === "live") entry.live += 1;
      entry.liquidity += m.liquidityUsd ?? 0;
    }
    return [...map.values()].sort((a, b) => b.liquidity - a.liquidity);
  }, [status]);

  const maxCategoryLiq = useMemo(
    () => Math.max(1, ...categoryStats.map((x) => x.liquidity)),
    [categoryStats]
  );

  const combinedLog = useMemo(() => {
    const persisted = status?.recentActivity ?? [];
    if (log.length === 0) return persisted;
    if (persisted.length === 0) return log;
    // Merge session logs with Neon-persisted logs, deduplicating close timestamps for the same action.
    const merged = [...log];
    for (const p of persisted) {
      if (!merged.some((m) => m.text === p.text && Math.abs(m.at - p.at) < 5_000)) {
        merged.push(p);
      }
    }
    return merged.sort((a, b) => b.at - a.at).slice(0, 60);
  }, [log, status]);

  const configChecks = useMemo(() => {
    if (!status) return [];
    return [
      { name: "DATABASE_URL (Neon)", ok: status.config.database, desc: "Unique @usernames, instant moderation & persistent activity" },
      { name: "PYTH_API_KEY", ok: status.config.pythApiKey, desc: "Hermes prices, history & resolutions" },
      { name: "KEEPER_SECRET_KEY", ok: status.config.keeperKey, desc: "Signs pushes, settlements & approvals" },
      { name: "CRON_SECRET", ok: status.config.cronSecret, desc: "5-min GitHub Actions keeper schedule" },
      { name: "ADMIN_SECRET", ok: status.config.adminSecret, desc: "Studio access key" },
      { name: "FAUCET_AUTHORITY", ok: status.config.faucetAuthority, desc: "User faucet & keeper USDC minting" },
    ];
  }, [status]);

  const passingChecks = configChecks.filter((x) => x.ok).length;

  // ── UNLOCK GATE ─────────────────────────────────────────────────────────────
  if (!secret) {
    return (
      <div className={`min-h-dvh font-sans ${c.bg} ${c.text}`}>
        <div className="mx-auto flex min-h-dvh max-w-[420px] flex-col justify-center px-[24px] py-[48px]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-[8px]">
              <span className="text-[22px] font-bold tracking-[-0.03em]">flick</span>
              <span className={`rounded-full px-[9px] py-[2px] text-[11px] font-semibold ${c.pillBg}`}>Studio</span>
            </div>
            <button
              type="button"
              onClick={toggleDark}
              aria-label="Toggle theme"
              className={`flex size-[34px] items-center justify-center rounded-full border ${c.border} ${c.muted} ${c.hoverBg}`}
            >
              <>
                <Sun size={15} className="adm-only-dark" aria-hidden />
                <Moon size={15} className="adm-only-light" aria-hidden />
              </>
            </button>
          </div>

          <h1 className="mt-[44px] text-[34px] leading-[40px] font-bold tracking-[-0.035em]">
            Sign in to Studio
          </h1>
          <p className={`mt-[10px] text-[15px] leading-[23px] ${c.muted}`}>
            Track trading fees, review community questions, and publish new prediction markets on Solana devnet.
          </p>

          <form onSubmit={submitSecret} className="mt-[32px] flex flex-col gap-[16px]">
            <input
              type="password"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Enter ADMIN_SECRET"
              autoFocus
              className={`h-[48px] w-full border-b text-[16px] font-medium transition-colors focus:border-[#1a8917] focus:outline-none ${c.border} ${c.inputBg}`}
            />
            {loadError && <p className={`text-[13px] font-medium ${c.redText}`}>{loadError}</p>}
            <button
              type="submit"
              className={`mt-[8px] h-[44px] w-full rounded-full text-[14px] font-semibold transition-colors ${c.greenBtn}`}
            >
              Continue to Studio
            </button>
          </form>

          <a
            href="/"
            className={`mt-[32px] inline-flex items-center gap-[4px] text-[13px] font-medium hover:underline ${c.muted}`}
          >
            Back to flick <ArrowUpRight size={13} />
          </a>
        </div>
      </div>
    );
  }

  const s = status;
  const hoveredStat = hoveredKind ? categoryStats.find((x) => x.kind === hoveredKind) ?? null : null;

  const navItems: { id: AdminTab; label: string; Icon: typeof BarChart3; badge: number | null; green?: boolean }[] = [
    { id: "overview", label: "Overview", Icon: BarChart3, badge: null },
    { id: "review", label: "Review Queue", Icon: Inbox, badge: pendingReviews.length > 0 ? pendingReviews.length : null, green: true },
    { id: "markets", label: "Markets", Icon: Layers, badge: s ? s.allMarkets.length : null },
    { id: "activity", label: "Activity", Icon: Activity, badge: combinedLog.length > 0 ? combinedLog.length : null },
  ];

  return (
    <div className={`min-h-dvh font-sans transition-colors ${c.bg} ${c.text}`}>
      <div className="mx-auto flex min-h-dvh max-w-[1320px] flex-col lg:flex-row">
        {/* ─────────── LEFT EDITORIAL STUDIO RAIL (DESKTOP) ─────────── */}
        <aside
          className={`hidden w-[248px] shrink-0 flex-col justify-between border-r px-[20px] py-[24px] lg:sticky lg:top-0 lg:flex lg:h-dvh ${c.rail} ${c.border}`}
        >
          <div>
            {/* Studio Wordmark */}
            <div className="flex items-center justify-between px-[8px]">
              <button type="button" onClick={() => setTab("overview")} className="flex items-center gap-[8px] text-left">
                <span className="text-[22px] font-bold tracking-[-0.035em]">flick</span>
                <span className={`rounded-full px-[8px] py-[2px] text-[11px] font-semibold ${c.pillBg}`}>Studio</span>
              </button>
              <button
                type="button"
                onClick={() => void load()}
                aria-label="Refresh devnet telemetry"
                className={`flex size-[30px] items-center justify-center rounded-full ${c.muted} ${c.hoverBg}`}
              >
                <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
              </button>
            </div>

            {/* Signature Medium Green Write CTA */}
            <button
              type="button"
              onClick={() => setTab("write")}
              className={`mt-[24px] flex h-[40px] w-full items-center justify-center gap-[8px] rounded-full text-[14px] font-semibold transition-colors ${c.greenBtn}`}
            >
              <PenLine size={15} strokeWidth={2} />
              <span>New Market</span>
            </button>

            {/* Editorial Rail Links */}
            <nav className="mt-[20px] flex flex-col gap-[4px]" aria-label="Studio navigation">
              {navItems.map(({ id, label, Icon, badge, green }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={`flex h-[40px] w-full items-center justify-between rounded-[10px] px-[12px] text-[14px] transition-colors ${
                      active ? c.activeNav : `${c.muted} ${c.hoverBg}`
                    }`}
                  >
                    <span className="flex items-center gap-[10px]">
                      <Icon size={16} strokeWidth={active ? 2 : 1.75} />
                      <span>{label}</span>
                    </span>
                    {badge !== null && (
                      <span
                        className={`rounded-full px-[8px] py-[1px] text-[11px] font-semibold tabular-nums ${
                          green ? "bg-[#1a8917] text-[#ffffff]" : c.pillBg
                        }`}
                      >
                        {badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Rail Footer: Live Devnet Status + Quiet Controls */}
          <div className={`border-t pt-[16px] ${c.border}`}>
            {s?.keeper && (
              <div className="mb-[14px] px-[8px]">
                <div className="flex items-center gap-[7px]">
                  <span className="size-[7px] rounded-full bg-[#1a8917]" />
                  <span className="text-[12px] font-semibold">Solana Devnet</span>
                </div>
                <p className={`mt-[3px] text-[12px] tabular-nums ${c.muted}`}>
                  {`${s.keeper.sol.toFixed(3)} SOL · ${usd(s.keeper.usdc)}`}
                </p>
                <button
                  type="button"
                  onClick={() => copyKeeperAddress(s.keeper!.address)}
                  title="Copy keeper wallet address to top up SOL"
                  className={`mt-[8px] inline-flex h-[28px] w-full items-center justify-between gap-[6px] rounded-[8px] px-[9px] text-[11px] font-medium transition-colors ${c.outlineBtn}`}
                >
                  <span className="truncate tabular-nums">{shortAddr(s.keeper.address)}</span>
                  <span className={`inline-flex shrink-0 items-center gap-[4px] ${copiedKeeper ? c.greenText : c.muted}`}>
                    {copiedKeeper ? <Check size={11} /> : <Copy size={11} />}
                    {copiedKeeper ? "Copied" : "Copy"}
                  </span>
                </button>
              </div>
            )}

            <div className="flex items-center justify-between px-[4px]">
              <a
                href="/"
                className={`inline-flex h-[32px] items-center gap-[4px] rounded-full px-[10px] text-[12px] font-medium ${c.muted} ${c.hoverBg}`}
              >
                Open App <ArrowUpRight size={13} />
              </a>
              <div className="flex items-center gap-[4px]">
                <button
                  type="button"
                  onClick={toggleDark}
                  aria-label="Toggle theme"
                  className={`flex size-[32px] items-center justify-center rounded-full ${c.muted} ${c.hoverBg}`}
                >
                  <>
                <Sun size={15} className="adm-only-dark" aria-hidden />
                <Moon size={15} className="adm-only-light" aria-hidden />
              </>
                </button>
                <button
                  type="button"
                  onClick={lock}
                  aria-label="Sign out"
                  className={`flex size-[32px] items-center justify-center rounded-full ${c.muted} ${c.hoverBg}`}
                >
                  <LogOut size={15} />
                </button>
              </div>
            </div>
          </div>
        </aside>

        {/* ─────────── MOBILE / TABLET TOP BAR ─────────── */}
        <header className={`sticky top-0 z-20 border-b backdrop-blur-md lg:hidden ${c.headerBg} ${c.border}`}>
          <div className="flex h-[56px] items-center justify-between px-[16px]">
            <div className="flex items-center gap-[8px]">
              <span className="text-[20px] font-bold tracking-[-0.03em]">flick</span>
              <span className={`rounded-full px-[8px] py-[2px] text-[11px] font-semibold ${c.pillBg}`}>Studio</span>
            </div>
            <div className="flex items-center gap-[6px]">
              <button
                type="button"
                onClick={() => setTab("write")}
                className={`inline-flex h-[32px] items-center gap-[5px] rounded-full px-[12px] text-[12px] font-semibold ${c.greenBtn}`}
              >
                <PenLine size={13} /> New
              </button>
              <button
                type="button"
                onClick={toggleDark}
                aria-label="Toggle theme"
                className={`flex size-[32px] items-center justify-center rounded-full ${c.muted} ${c.hoverBg}`}
              >
                <>
                <Sun size={15} className="adm-only-dark" aria-hidden />
                <Moon size={15} className="adm-only-light" aria-hidden />
              </>
              </button>
              <button
                type="button"
                onClick={lock}
                aria-label="Sign out"
                className={`flex size-[32px] items-center justify-center rounded-full ${c.muted} ${c.hoverBg}`}
              >
                <LogOut size={15} />
              </button>
            </div>
          </div>
          <nav className="no-scrollbar flex items-center gap-[22px] overflow-x-auto px-[16px]">
            {navItems.map(({ id, label, badge, green }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`relative flex shrink-0 items-center gap-[6px] py-[11px] text-[13px] ${
                    active ? "font-semibold" : c.muted
                  }`}
                >
                  <span>{label}</span>
                  {badge !== null && (
                    <span
                      className={`rounded-full px-[6px] py-[1px] text-[10px] font-semibold tabular-nums ${
                        green ? "bg-[#1a8917] text-[#ffffff]" : c.pillBg
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                  {active && (
                    <span className={`absolute inset-x-0 bottom-0 h-[1.5px] ${c.underline}`} />
                  )}
                </button>
              );
            })}
          </nav>
        </header>

        {/* ─────────── MAIN EDITORIAL CONTENT CANVAS ─────────── */}
        <main className="min-w-0 flex-1 px-[20px] py-[32px] lg:px-[52px] lg:py-[44px]">
          {/* Live Execution / Error Toast Strip */}
          {busy && (
            <div className={`mb-[24px] flex items-center gap-[10px] rounded-[12px] border px-[16px] py-[12px] text-[14px] ${c.card} ${c.border}`}>
              <Loader2 size={15} className="animate-spin text-[#1a8917]" />
              <span className="font-medium">{`Sending on Solana devnet: ${busy}…`}</span>
            </div>
          )}
          {loadError && (
            <div className={`mb-[24px] flex items-center gap-[10px] rounded-[12px] border border-[#c94a4a]/40 px-[16px] py-[12px] text-[14px] ${c.redText}`}>
              <AlertTriangle size={15} />
              <span>{loadError}</span>
            </div>
          )}

          {!s ? (
            <div className={`py-[96px] text-center text-[15px] ${c.muted}`}>Loading Solana devnet studio…</div>
          ) : (
            <>
              {/* ═══════════════════ OVERVIEW (MEDIUM PARTNER STATS) ═══════════════════ */}
              {tab === "overview" && (
                <div className="mx-auto flex max-w-[920px] flex-col gap-[36px]">
                  {/* Hero Header */}
                  <section className="flex flex-col justify-between gap-[18px] sm:flex-row sm:items-end">
                    <div>
                      <p className={`text-[13px] font-medium ${c.muted}`}>
                        {`Solana Devnet · Updated ${new Date(s.updatedAt).toLocaleTimeString()}`}
                      </p>
                      <h1 className="mt-[4px] text-[36px] leading-[42px] font-bold tracking-[-0.035em]">
                        Studio Overview
                      </h1>
                    </div>

                    <div className="flex flex-wrap items-center gap-[8px]">
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void act({ action: "run-keeper" }, "run keeper round")}
                        className={`h-[38px] rounded-full px-[18px] text-[13px] font-semibold transition-colors disabled:opacity-45 ${c.primaryBtn}`}
                      >
                        Run Keeper
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void act({ action: "push-prices" }, "push pyth prices")}
                        className={`h-[38px] rounded-full px-[15px] text-[13px] font-medium transition-colors disabled:opacity-45 ${c.outlineBtn}`}
                      >
                        Push Pyth
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void act({ action: "sports-next" }, "create next sports market")}
                        className={`h-[38px] rounded-full px-[15px] text-[13px] font-medium transition-colors disabled:opacity-45 ${c.outlineBtn}`}
                      >
                        + Sports
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void act({ action: "mirror-next" }, "create next mirror market")}
                        className={`h-[38px] rounded-full px-[15px] text-[13px] font-medium transition-colors disabled:opacity-45 ${c.outlineBtn}`}
                      >
                        + World / Mirror
                      </button>
                    </div>
                  </section>

                  {/* 3 Calm Editorial Hero Cards */}
                  <section className="grid gap-[16px] md:grid-cols-3">
                    {/* Card 1: Your Trading Fees */}
                    <div className={`flex flex-col justify-between rounded-[16px] border p-[22px] transition-colors ${c.card} ${c.border} ${c.cardHover}`}>
                      <div>
                        <div className="flex items-center justify-between gap-[8px]">
                          <p className={`text-[13px] font-medium ${c.muted}`}>Keeper Fees & Treasury</p>
                          {s.keeper && (
                            <span className={`text-[12px] font-semibold tabular-nums ${s.keeper.sol < 0.25 ? c.amberText : c.muted}`}>
                              {`${s.keeper.sol.toFixed(3)} SOL`}
                            </span>
                          )}
                        </div>
                        <p className="mt-[10px] text-[32px] leading-[36px] font-bold tracking-[-0.03em] tabular-nums">
                          {s.fees.keeperUsdcBalance !== null ? usd(s.fees.keeperUsdcBalance) : "—"}
                        </p>
                        <p className={`mt-[8px] text-[13px] leading-[19px] ${c.muted}`}>
                          {`Earning 1% creator swap fees natively across ${s.fees.keeperFeeMarkets} keeper-owned pools.`}
                        </p>
                      </div>
                      <div className="mt-[18px] flex flex-wrap items-center justify-between gap-[8px]">
                        {s.keeper ? (
                          <button
                            type="button"
                            onClick={() => copyKeeperAddress(s.keeper!.address)}
                            title="Copy keeper wallet address to top up SOL"
                            className={`inline-flex h-[30px] items-center gap-[6px] rounded-full px-[12px] text-[12px] font-medium transition-colors ${c.outlineBtn}`}
                          >
                            {copiedKeeper ? <Check size={12} className={c.greenText} /> : <Copy size={12} className={c.muted} />}
                            <span className={copiedKeeper ? c.greenText : ""}>
                              {copiedKeeper ? "Address Copied" : shortAddr(s.keeper.address)}
                            </span>
                          </button>
                        ) : (
                          <span className={`text-[12px] font-medium tabular-nums ${c.greenText}`}>
                            {`Resolver PDAs: ${usd(s.fees.resolverPdaFeesUsd)}`}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={busy !== null || !s.config.faucetAuthority}
                          onClick={() => void act({ action: "fund-keeper", usdc: 1000 }, "mint $1,000 test USDC")}
                          className={`h-[30px] rounded-full px-[12px] text-[12px] font-medium disabled:opacity-40 ${c.outlineBtn}`}
                        >
                          + $1k USDC
                        </button>
                      </div>
                    </div>

                    {/* Card 2: Perps Pool & Fees */}
                    <div className={`flex flex-col justify-between rounded-[16px] border p-[22px] transition-colors ${c.card} ${c.border} ${c.cardHover}`}>
                      <div>
                        <p className={`text-[13px] font-medium ${c.muted}`}>Perps Pool Revenue</p>
                        <p className="mt-[10px] text-[32px] leading-[36px] font-bold tracking-[-0.03em] tabular-nums">
                          {s.fees.perpsCumulativeFeesUsd !== null ? usd(s.fees.perpsCumulativeFeesUsd) : "—"}
                        </p>
                        <p className={`mt-[8px] text-[13px] leading-[19px] ${c.muted}`}>
                          0.10% open/close fees split 80% to LP pool and 20% to the bad-debt insurance buffer.
                        </p>
                      </div>
                      <div className={`mt-[18px] flex items-center gap-[12px] text-[12px] font-medium tabular-nums ${c.muted}`}>
                        <span>{`TVL ${s.perps.poolTvlUsd !== null ? usdCompact(s.perps.poolTvlUsd) : "—"}`}</span>
                        <span>·</span>
                        <span>{`Ins. ${s.perps.insuranceUsd !== null ? usd(s.perps.insuranceUsd) : "—"}`}</span>
                      </div>
                    </div>

                    {/* Card 3: Needs Attention */}
                    <div className={`flex flex-col justify-between rounded-[16px] border p-[22px] transition-colors ${c.card} ${c.border} ${c.cardHover}`}>
                      <div>
                        <p className={`text-[13px] font-medium ${c.muted}`}>Editorial Queue</p>
                        <p className="mt-[10px] text-[32px] leading-[36px] font-bold tracking-[-0.03em] tabular-nums">
                          {pendingReviews.length + awaitingResolutionCount}
                        </p>
                        <p className={`mt-[8px] text-[13px] leading-[19px] ${c.muted}`}>
                          {pendingReviews.length + awaitingResolutionCount === 0
                            ? "Everything is reviewed and settled cleanly."
                            : "Community questions and expired pools awaiting your sign-off."}
                        </p>
                      </div>
                      <div className="mt-[18px] flex flex-wrap gap-[8px]">
                        <button
                          type="button"
                          onClick={() => setTab("review")}
                          className={`inline-flex h-[30px] items-center gap-[5px] rounded-full px-[12px] text-[12px] font-semibold ${
                            pendingReviews.length > 0 ? c.greenBtn : c.outlineBtn
                          }`}
                        >
                          {`${pendingReviews.length} review`}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMarketFilter("awaiting");
                            setTab("markets");
                          }}
                          className={`inline-flex h-[30px] items-center gap-[5px] rounded-full px-[12px] text-[12px] font-medium ${c.outlineBtn}`}
                        >
                          {`${awaitingResolutionCount} to settle`}
                        </button>
                      </div>
                    </div>
                  </section>

                  {/* Medium Stats-Style Interactive Liquidity Bar Chart */}
                  <section className={`rounded-[16px] border p-[24px] ${c.card} ${c.border}`}>
                    <div className="flex flex-col justify-between gap-[12px] sm:flex-row sm:items-end">
                      <div>
                        <p className={`text-[13px] font-medium ${c.muted}`}>$PREDICT pm-AMM Liquidity by Category</p>
                        <div className="mt-[6px] flex items-baseline gap-[10px]">
                          <p className="text-[30px] leading-[34px] font-bold tracking-[-0.03em] tabular-nums">
                            {hoveredStat ? usd(hoveredStat.liquidity) : usd(s.fees.pmAmmLiquidityUsd)}
                          </p>
                          <span className={`text-[13px] font-medium ${c.muted}`}>
                            {hoveredStat
                              ? `${hoveredStat.label} · ${hoveredStat.live} live of ${hoveredStat.count} pools`
                              : `${s.fees.pmAmmActiveMarkets} live · ${s.fees.pmAmmTotalMarkets} total pools`}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setMarketFilter("all");
                          setTab("markets");
                        }}
                        className={`inline-flex items-center gap-[4px] text-[13px] font-medium hover:underline ${c.greenText}`}
                      >
                        View all markets <ChevronRight size={14} />
                      </button>
                    </div>

                    {/* Crisp Visual Bar Columns */}
                    <div className="mt-[28px] grid grid-cols-6 items-end gap-[12px] sm:gap-[20px]">
                      {categoryStats.map((cat) => {
                        const pct = Math.max(8, Math.round((cat.liquidity / maxCategoryLiq) * 100));
                        const isHovered = hoveredKind === cat.kind;
                        return (
                          <button
                            key={cat.kind}
                            type="button"
                            onMouseEnter={() => setHoveredKind(cat.kind)}
                            onMouseLeave={() => setHoveredKind(null)}
                            onClick={() => {
                              setMarketFilter(cat.kind);
                              setTab("markets");
                            }}
                            className="group flex flex-col items-center gap-[10px] text-center focus:outline-none"
                          >
                            <div className="flex h-[136px] w-full items-end justify-center">
                              <div
                                className={`w-full max-w-[56px] rounded-t-[8px] transition-all duration-200 ${
                                  isHovered || hoveredKind === null ? c.greenBar : c.greenBarSoft
                                }`}
                                style={{ height: `${pct}%` }}
                              />
                            </div>
                            <div>
                              <p className="text-[12px] font-semibold">{cat.label.split(" ")[0]}</p>
                              <p className={`text-[11px] tabular-nums ${c.muted}`}>{`${cat.count} · ${usdCompact(cat.liquidity)}`}</p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* Live Oracles & Perps Pulse (Clean Horizontal Strip — Zero Spreadsheet Feel) */}
                  <section className="grid gap-[16px] md:grid-cols-2">
                    <div className={`rounded-[16px] border p-[22px] ${c.card} ${c.border}`}>
                      <div className="flex items-center justify-between">
                        <h2 className="text-[16px] font-bold tracking-[-0.015em]">Pyth Price Feeds</h2>
                        <span className={`text-[12px] ${c.muted}`}>30s freshness gate</span>
                      </div>
                      <div className={`mt-[14px] divide-y ${c.divide}`}>
                        {s.oracle.map((o) => (
                          <div key={o.symbol} className="flex items-center justify-between py-[11px]">
                            <div className="flex items-center gap-[9px]">
                              <span
                                className={`size-[7px] rounded-full ${o.paused ? "bg-[#c94a4a]" : "bg-[#1a8917]"}`}
                              />
                              <span className="text-[14px] font-semibold">{o.symbol}</span>
                              <span className={`text-[12px] tabular-nums ${c.muted}`}>{`${o.ageSecs}s ago`}</span>
                            </div>
                            <span className="text-[14px] font-semibold tabular-nums">{usd(o.priceUsd)}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className={`rounded-[16px] border p-[22px] ${c.card} ${c.border}`}>
                      <div className="flex items-center justify-between">
                        <h2 className="text-[16px] font-bold tracking-[-0.015em]">Perps Exposure</h2>
                        <span className={`text-[12px] tabular-nums ${c.muted}`}>{`${s.perps.triggerOrders} TP/SL orders`}</span>
                      </div>
                      <div className={`mt-[14px] divide-y ${c.divide}`}>
                        {s.perps.markets.map((m) => (
                          <div key={m.symbol} className="flex items-center justify-between py-[11px]">
                            <div>
                              <span className="text-[14px] font-semibold">{m.symbol}</span>
                              <span className={`ml-[8px] text-[12px] tabular-nums ${c.muted}`}>
                                {`${m.longCount}L / ${m.shortCount}S`}
                              </span>
                            </div>
                            <div className="text-right tabular-nums">
                              <span className="block text-[14px] font-semibold">{usdCompact(m.longOiUsd + m.shortOiUsd)}</span>
                              <span className={`block text-[11px] ${c.muted}`}>{fundingLabel(m.fundingPerHour)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>

                  {/* Where Trading Fees Go (Compact Editorial Explainer) */}
                  <section className={`rounded-[16px] border p-[22px] ${c.card} ${c.border}`}>
                    <h2 className="text-[16px] font-bold tracking-[-0.015em]">Fee Revenue Split</h2>
                    <div className="mt-[16px] grid gap-[16px] sm:grid-cols-3">
                      <div>
                        <p className={`text-[13px] font-semibold ${c.greenText}`}>1.00% → Your Keeper</p>
                        <p className="mt-[3px] text-[13px] font-medium">Sports, World, Polymarket & Panta</p>
                        <p className={`mt-[4px] text-[12px] leading-[18px] ${c.muted}`}>
                          Half of pm-AMM&apos;s 2% swap fee routes straight to your keeper wallet on every trade.
                        </p>
                      </div>
                      <div>
                        <p className="text-[13px] font-semibold">1.00% → Market Creator</p>
                        <p className="mt-[3px] text-[13px] font-medium">User Custom Questions (Mode B)</p>
                        <p className={`mt-[4px] text-[12px] leading-[18px] ${c.muted}`}>
                          Creators earn 1% natively on their own questions — an on-chain growth flywheel.
                        </p>
                      </div>
                      <div>
                        <p className="text-[13px] font-semibold">0.10% → Pool & Insurance</p>
                        <p className="mt-[3px] text-[13px] font-medium">SOL / BTC / ETH Perpetuals</p>
                        <p className={`mt-[4px] text-[12px] leading-[18px] ${c.muted}`}>
                          80% compounds LP pool value, 20% funds bad-debt insurance. Pyth PDA creator fees stay keyless.
                        </p>
                      </div>
                    </div>
                  </section>

                  {/* Send USDC to Any Wallet (or @username) */}
                  {(() => {
                    const rawRecip = sendRecipient.trim();
                    const isHandleInput = rawRecip.startsWith("@");
                    const handleKey = isHandleInput ? rawRecip.slice(1).toLowerCase() : "";
                    const resolvedWallet = isHandleInput ? (byHandle[handleKey] ?? "") : rawRecip;
                    const walletLooksValid = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(resolvedWallet);
                    const parsedSendUsd = Number(sendAmount);
                    const amountValid = Number.isFinite(parsedSendUsd) && parsedSendUsd > 0 && parsedSendUsd <= 50_000;
                    const keeperBalance = s.keeper?.usdc ?? 0;
                    const keeperShort = sendSource === "keeper" && amountValid && parsedSendUsd > keeperBalance;
                    const canSend = !busy && walletLooksValid && amountValid && !keeperShort;

                    return (
                      <section className={`rounded-[16px] border p-[22px] ${c.card} ${c.border}`}>
                        <div className="flex flex-wrap items-center justify-between gap-[10px]">
                          <div>
                            <h2 className="text-[16px] font-bold tracking-[-0.015em]">Send USDC</h2>
                            <p className={`mt-[2px] text-[12px] ${c.muted}`}>
                              Transfer keeper fees or mint devnet USDC straight to any Solana wallet or @username.
                            </p>
                          </div>
                          <div className={`inline-flex rounded-full border p-[3px] ${c.border}`}>
                            <button
                              type="button"
                              onClick={() => setSendSource("keeper")}
                              className={`rounded-full px-[12px] py-[5px] text-[12px] font-semibold transition-colors ${
                                sendSource === "keeper" ? c.primaryBtn : c.muted
                              }`}
                            >
                              {`From Keeper (${usdCompact(keeperBalance)})`}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSendSource("mint")}
                              className={`rounded-full px-[12px] py-[5px] text-[12px] font-semibold transition-colors ${
                                sendSource === "mint" ? c.primaryBtn : c.muted
                              }`}
                            >
                              Mint Devnet
                            </button>
                          </div>
                        </div>

                        <form
                          className="mt-[16px] grid gap-[12px] sm:grid-cols-[1fr_150px_auto] sm:items-end"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!canSend) return;
                            const label = `${sendSource === "keeper" ? "Send" : "Mint"} $${parsedSendUsd} USDC → ${
                              isHandleInput ? rawRecip : shortAddr(resolvedWallet)
                            }`;
                            void act(
                              {
                                action: "send-usdc",
                                recipient: resolvedWallet,
                                usdc: parsedSendUsd,
                                source: sendSource,
                              },
                              label
                            ).then((res) => {
                              if (res) setSendRecipient("");
                            });
                          }}
                        >
                          <div>
                            <div className="mb-[6px] flex items-center justify-between">
                              <label className={`text-[11px] font-semibold tracking-[0.04em] uppercase ${c.muted}`}>
                                Recipient Wallet or @username
                              </label>
                              {isHandleInput && resolvedWallet && (
                                <span className={`text-[11px] font-semibold tabular-nums ${c.greenText}`}>
                                  {`→ ${shortAddr(resolvedWallet)}`}
                                </span>
                              )}
                              {isHandleInput && rawRecip.length > 1 && !resolvedWallet && (
                                <span className={`text-[11px] font-medium ${c.redText}`}>Handle not found</span>
                              )}
                            </div>
                            <input
                              type="text"
                              value={sendRecipient}
                              onChange={(e) => setSendRecipient(e.target.value)}
                              placeholder="Solana address or @iyke"
                              spellCheck={false}
                              autoComplete="off"
                              className={`h-[40px] w-full rounded-[10px] border px-[12px] text-[13px] focus:outline-none ${c.border} ${c.inputBg}`}
                            />
                          </div>

                          <div>
                            <label className={`mb-[6px] block text-[11px] font-semibold tracking-[0.04em] uppercase ${c.muted}`}>
                              Amount (USDC)
                            </label>
                            <input
                              type="number"
                              inputMode="decimal"
                              min={1}
                              max={50000}
                              step="any"
                              value={sendAmount}
                              onChange={(e) => setSendAmount(e.target.value)}
                              className={`h-[40px] w-full rounded-[10px] border px-[12px] text-[13px] tabular-nums focus:outline-none ${c.border} ${c.inputBg}`}
                            />
                          </div>

                          <button
                            type="submit"
                            disabled={!canSend}
                            className={`inline-flex h-[40px] items-center justify-center gap-[6px] rounded-full px-[18px] text-[13px] font-semibold transition-colors disabled:opacity-45 ${c.greenBtn}`}
                          >
                            {busy?.startsWith("Send") || busy?.startsWith("Mint $") ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Send size={13} />
                            )}
                            {sendSource === "keeper" ? "Send USDC" : "Mint USDC"}
                          </button>
                        </form>

                        <div className="mt-[12px] flex flex-wrap items-center justify-between gap-[8px]">
                          <div className="flex flex-wrap items-center gap-[6px]">
                            {[100, 250, 500, 1000, 5000].map((amt) => (
                              <button
                                key={amt}
                                type="button"
                                onClick={() => setSendAmount(String(amt))}
                                className={`rounded-full px-[10px] py-[4px] text-[11px] font-semibold tabular-nums transition-colors ${
                                  Number(sendAmount) === amt ? c.primaryBtn : c.pillBg
                                }`}
                              >
                                {`$${amt.toLocaleString()}`}
                              </button>
                            ))}
                          </div>
                          {keeperShort && (
                            <p className={`text-[12px] font-medium ${c.redText}`}>
                              {`Keeper only has ${usd(keeperBalance)} — switch to Mint Devnet or lower amount.`}
                            </p>
                          )}
                        </div>
                      </section>
                    );
                  })()}

                  {/* Collapsible System Diagnostics (No More File-Cabinet Env Table Clutter!) */}
                  <section className={`rounded-[16px] border ${c.card} ${c.border}`}>
                    <button
                      type="button"
                      onClick={() => setShowSystem((v) => !v)}
                      className="flex w-full items-center justify-between px-[22px] py-[16px] text-left"
                    >
                      <span className="flex items-center gap-[10px]">
                        <ShieldCheck size={16} className={passingChecks === configChecks.length ? c.greenText : c.amberText} />
                        <span className="text-[14px] font-semibold">
                          {`System Health · ${passingChecks}/${configChecks.length} checks passing`}
                        </span>
                        {s.keeper && (
                          <span className={`hidden text-[12px] sm:inline ${c.muted}`}>
                            {`· Keeper ${shortAddr(s.keeper.address)}`}
                          </span>
                        )}
                      </span>
                      <ChevronDown
                        size={16}
                        className={`transition-transform ${c.muted} ${showSystem ? "rotate-180" : ""}`}
                      />
                    </button>

                    {showSystem && (
                      <div className={`border-t px-[22px] py-[14px] ${c.border}`}>
                        <div className={`divide-y ${c.divide}`}>
                          {configChecks.map((item) => (
                            <div key={item.name} className="flex items-center justify-between py-[10px]">
                              <div>
                                <p className="text-[13px] font-semibold">{item.name}</p>
                                <p className={`text-[12px] ${c.muted}`}>{item.desc}</p>
                              </div>
                              <span className={`text-[12px] font-semibold ${item.ok ? c.greenText : c.redText}`}>
                                {item.ok ? "Active" : "Missing"}
                              </span>
                            </div>
                          ))}
                          {s.keeper && (
                            <div className="flex flex-wrap items-center justify-between gap-[10px] py-[10px]">
                              <div>
                                <p className="text-[13px] font-semibold">Keeper Authority</p>
                                <p className={`text-[12px] tabular-nums ${c.muted}`}>
                                  {`${s.keeper.sol.toFixed(4)} SOL · ${usd(s.keeper.usdc)} USDC`}
                                </p>
                              </div>
                              <div className="flex items-center gap-[8px]">
                                <button
                                  type="button"
                                  onClick={() => copyKeeperAddress(s.keeper!.address)}
                                  className={`inline-flex h-[28px] items-center gap-[5px] rounded-full px-[10px] text-[12px] font-medium transition-colors ${c.outlineBtn}`}
                                >
                                  {copiedKeeper ? <Check size={11} className={c.greenText} /> : <Copy size={11} className={c.muted} />}
                                  <span className={copiedKeeper ? c.greenText : ""}>
                                    {copiedKeeper ? "Copied" : "Copy"}
                                  </span>
                                </button>
                                <a
                                  href={explorer("address", s.keeper.address)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className={`inline-flex items-center gap-[4px] text-[12px] font-medium hover:underline ${c.muted}`}
                                >
                                  {shortAddr(s.keeper.address)} <ExternalLink size={11} />
                                </a>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </section>
                </div>
              )}

              {/* ═══════════════════ COMMUNITY REVIEW QUEUE ═══════════════════ */}
              {tab === "review" && (
                <div className="mx-auto max-w-[740px]">
                  <h1 className="text-[34px] leading-[40px] font-bold tracking-[-0.035em]">Review Queue</h1>
                  <p className={`mt-[8px] text-[15px] leading-[23px] ${c.muted}`}>
                    User-posed questions are tradable immediately via direct links and wait here for your on-chain SPL Memo sign-off before appearing on the public feed.
                  </p>

                  {/* Medium Underline Filter Bar */}
                  <div className={`mt-[26px] flex items-center gap-[24px] border-b ${c.border}`}>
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
                          className={`relative pb-[12px] text-[14px] capitalize transition-colors ${
                            active ? "font-semibold" : c.muted
                          }`}
                        >
                          {`${f} (${count})`}
                          {active && (
                            <span
                              className={`absolute inset-x-0 bottom-[-1px] h-[1.5px] ${c.underline}`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {filteredReviews.length === 0 ? (
                    <div className={`py-[72px] text-center ${c.muted}`}>
                      <p className="text-[19px] font-bold tracking-[-0.02em]">All caught up.</p>
                      <p className="mt-[6px] text-[14px]">
                        {reviewFilter === "pending"
                          ? "No community questions are waiting for eligibility review right now."
                          : `No ${reviewFilter} community markets yet.`}
                      </p>
                    </div>
                  ) : (
                    <div className={`divide-y ${c.divide}`}>
                      {filteredReviews.map((m) => {
                        const yesPct = m.probYes !== null ? Math.round(m.probYes * 100) : null;
                        const creatorHandle = handleOf(m.creator);
                        return (
                          <article key={m.market} className="py-[26px]">
                            <div className="flex flex-wrap items-center gap-[8px] text-[12px]">
                              <span
                                className={`rounded-full px-[9px] py-[2px] font-semibold capitalize ${
                                  m.moderation === "approved"
                                    ? "bg-[#1a8917]/15 text-[#1a8917]"
                                    : m.moderation === "pending"
                                      ? "bg-[#f59e0b]/15 text-[#b45309]"
                                      : "bg-[#c94a4a]/15 text-[#c94a4a]"
                                }`}
                              >
                                {m.moderation === "pending" ? "Needs review" : m.moderation}
                              </span>
                              <span className={c.faint}>·</span>
                              <a
                                href={explorer("address", m.creator)}
                                target="_blank"
                                rel="noreferrer"
                                className={`inline-flex items-center gap-[3px] font-medium hover:underline ${c.muted}`}
                              >
                                {creatorHandle ? `${creatorHandle} (${shortAddr(m.creator)})` : shortAddr(m.creator)}
                                <ExternalLink size={11} />
                              </a>
                              <span className={c.faint}>·</span>
                              <span className={`tabular-nums ${c.muted}`}>{`Ends ${utcDateTime(m.expiryTs)}`}</span>
                            </div>

                            <h3 className="mt-[10px] text-[21px] leading-[27px] font-bold tracking-[-0.02em]">
                              {m.question}
                            </h3>

                            {/* Inline Probability Meter */}
                            {yesPct !== null && (
                              <div className="mt-[12px] flex items-center gap-[12px]">
                                <div className={`h-[4px] w-[140px] overflow-hidden rounded-full ${c.pillBg}`}>
                                  <div className={`h-full rounded-full ${c.greenBar}`} style={{ width: `${yesPct}%` }} />
                                </div>
                                <span className={`text-[13px] font-medium tabular-nums ${c.muted}`}>
                                  {`${yesPct}% Yes · ${m.liquidityUsd !== null ? usd(m.liquidityUsd) : "—"} pool`}
                                </span>
                              </div>
                            )}

                            <div className="mt-[18px] flex flex-wrap items-center gap-[8px]">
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
                                  className={`inline-flex h-[36px] items-center gap-[6px] rounded-full px-[16px] text-[13px] font-semibold disabled:opacity-45 ${c.greenBtn}`}
                                >
                                  <Check size={14} /> Approve for Feed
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
                                  className={`h-[36px] rounded-full px-[15px] text-[13px] font-medium disabled:opacity-45 ${c.outlineBtn}`}
                                >
                                  Hide
                                </button>
                              )}
                              <a
                                href={`/?card=prediction-${m.market}`}
                                target="_blank"
                                rel="noreferrer"
                                className={`inline-flex h-[36px] items-center gap-[5px] rounded-full px-[14px] text-[13px] font-medium ${c.outlineBtn}`}
                              >
                                Preview <ArrowUpRight size={13} />
                              </a>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* ═══════════════════ ALL MARKETS ("YOUR STORIES" STREAM) ═══════════════════ */}
              {tab === "markets" && (
                <div className="mx-auto max-w-[920px]">
                  <div className="flex flex-col justify-between gap-[16px] sm:flex-row sm:items-end">
                    <div>
                      <h1 className="text-[34px] leading-[40px] font-bold tracking-[-0.035em]">Markets</h1>
                      <p className={`mt-[4px] text-[14px] ${c.muted}`}>
                        {`${filteredMarkets.length} of ${s.allMarkets.length} on-chain $PREDICT pm-AMM pools`}
                      </p>
                    </div>
                    <div className={`flex h-[40px] w-full items-center gap-[8px] border-b sm:w-[270px] ${c.border}`}>
                      <Search size={15} className={c.muted} />
                      <input
                        type="text"
                        value={marketQuery}
                        onChange={(e) => setMarketQuery(e.target.value)}
                        placeholder="Search markets…"
                        className={`w-full text-[14px] focus:outline-none ${c.inputBg}`}
                      />
                    </div>
                  </div>

                  {/* Medium Horizontal Category Underline Tabs */}
                  <div className={`no-scrollbar mt-[22px] flex items-center gap-[22px] overflow-x-auto border-b ${c.border}`}>
                    {(
                      [
                        { id: "all", label: `All (${s.allMarkets.length})` },
                        { id: "awaiting", label: `To Settle (${awaitingResolutionCount})` },
                        { id: "pyth", label: "Pyth" },
                        { id: "sports", label: "Sports" },
                        { id: "world", label: "World" },
                        { id: "polymarket", label: "Polymarket" },
                        { id: "panta", label: "Panta" },
                        { id: "community", label: "Community" },
                      ] as const
                    ).map((f) => {
                      const active = marketFilter === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setMarketFilter(f.id)}
                          className={`relative shrink-0 pb-[12px] text-[13px] transition-colors ${
                            active ? "font-semibold" : c.muted
                          }`}
                        >
                          {f.label}
                          {active && (
                            <span
                              className={`absolute inset-x-0 bottom-[-1px] h-[1.5px] ${c.underline}`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {filteredMarkets.length === 0 ? (
                    <div className={`py-[72px] text-center text-[14px] ${c.muted}`}>No markets match your filter.</div>
                  ) : (
                    <div className={`divide-y ${c.divide}`}>
                      {filteredMarkets.map((m) => {
                        const yesPct = m.probYes !== null ? Math.round(m.probYes * 100) : null;
                        return (
                          <article
                            key={m.market}
                            className="flex flex-col justify-between gap-[16px] py-[22px] md:flex-row md:items-center"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-[8px] text-[12px]">
                                <span className={`rounded-full px-[9px] py-[2px] font-semibold ${c.pillBg}`}>
                                  {KIND_LABELS[m.kind]}
                                </span>
                                <span
                                  className={`font-semibold ${
                                    m.status === "live"
                                      ? c.greenText
                                      : m.status === "awaiting resolution"
                                        ? c.amberText
                                        : c.muted
                                  }`}
                                >
                                  {m.status === "resolved"
                                    ? `Resolved ${(m.winner ?? "").toUpperCase()}`
                                    : m.status === "awaiting resolution"
                                      ? "Awaiting settle"
                                      : "Live"}
                                </span>
                                {m.keeperOwned && (
                                  <>
                                    <span className={c.faint}>·</span>
                                    <span className={`font-medium ${c.greenText}`}>1% Keeper Fee</span>
                                  </>
                                )}
                                <span className={c.faint}>·</span>
                                <span className={`tabular-nums ${c.muted}`}>{utcDateTime(m.expiryTs)}</span>
                              </div>

                              <h3 className="mt-[7px] text-[18px] leading-[24px] font-bold tracking-[-0.015em]">
                                {m.question}
                              </h3>

                              {/* Visual Probability Meter + Liquidity */}
                              <div className="mt-[10px] flex flex-wrap items-center gap-[12px] text-[13px] tabular-nums">
                                {yesPct !== null && (
                                  <div className="flex items-center gap-[8px]">
                                    <div className={`h-[4px] w-[88px] overflow-hidden rounded-full ${c.pillBg}`}>
                                      <div className={`h-full rounded-full ${c.greenBar}`} style={{ width: `${yesPct}%` }} />
                                    </div>
                                    <span className="font-semibold">{`${yesPct}% Yes`}</span>
                                  </div>
                                )}
                                <span className={c.muted}>
                                  {`Pool ${m.liquidityUsd !== null ? usd(m.liquidityUsd) : "—"}`}
                                </span>
                                <a
                                  href={explorer("address", m.market)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className={`inline-flex items-center gap-[3px] hover:underline ${c.muted}`}
                                >
                                  {shortAddr(m.market)} <ExternalLink size={11} />
                                </a>
                              </div>
                            </div>

                            {/* Quiet Action Controls */}
                            <div className="flex shrink-0 flex-wrap items-center gap-[7px]">
                              {m.status === "awaiting resolution" && m.kind === "pyth" && (
                                <button
                                  type="button"
                                  disabled={busy !== null}
                                  onClick={() => void act({ action: "resolve", market: m.market }, `resolve ${m.question}`)}
                                  className={`h-[34px] rounded-full px-[14px] text-[12px] font-semibold disabled:opacity-45 ${c.primaryBtn}`}
                                >
                                  Resolve Pyth
                                </button>
                              )}

                              {m.status === "awaiting resolution" && m.keeperOwned && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy !== null}
                                    onClick={() =>
                                      void act(
                                        { action: "resolve-keeper-market", market: m.market, side: "yes" },
                                        `settle YES: ${m.question}`
                                      )
                                    }
                                    className={`h-[34px] rounded-full px-[13px] text-[12px] font-semibold disabled:opacity-45 ${c.greenBtn}`}
                                  >
                                    Settle YES
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy !== null}
                                    onClick={() =>
                                      void act(
                                        { action: "resolve-keeper-market", market: m.market, side: "no" },
                                        `settle NO: ${m.question}`
                                      )
                                    }
                                    className="h-[34px] rounded-full bg-[#c94a4a] px-[13px] text-[12px] font-semibold text-[#ffffff] hover:bg-[#b03c3c] disabled:opacity-45"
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
                                    void act(
                                      { action: "add-liquidity", market: m.market, liquidityUsd: 100 },
                                      `add $100 to ${m.question}`
                                    )
                                  }
                                  className={`h-[34px] rounded-full px-[13px] text-[12px] font-medium disabled:opacity-45 ${c.outlineBtn}`}
                                >
                                  +$100
                                </button>
                              )}

                              <a
                                href={`/?card=prediction-${m.market}`}
                                target="_blank"
                                rel="noreferrer"
                                className={`inline-flex h-[34px] items-center gap-[4px] rounded-full px-[12px] text-[12px] font-medium ${c.outlineBtn}`}
                              >
                                Card <ArrowUpRight size={12} />
                              </a>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* ═══════════════════ WRITE MARKET (MEDIUM EDITOR CANVAS) ═══════════════════ */}
              {tab === "write" && (
                <div className="mx-auto max-w-[680px]">
                  {/* Medium Editor Sticky Action Strip */}
                  <div className={`flex items-center justify-between border-b pb-[16px] ${c.border}`}>
                    <div className="flex items-center gap-[8px]">
                      <Sparkles size={15} className={c.greenText} />
                      <span className={`text-[13px] font-medium ${c.muted}`}>
                        Draft · Trustless Pyth Market (`flick_resolver`)
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busy !== null || !Number.isFinite(parsedExpiryTs) || !(parsedLiquidity >= 1)}
                      onClick={() =>
                        void act(
                          {
                            action: "create-market",
                            symbol,
                            expiryTs: parsedExpiryTs,
                            strikeUsd: parsedStrike,
                            liquidityUsd: parsedLiquidity,
                          },
                          `publish ${symbol} market`
                        )
                      }
                      className={`h-[36px] rounded-full px-[18px] text-[13px] font-semibold transition-colors disabled:opacity-45 ${c.greenBtn}`}
                    >
                      Publish Market
                    </button>
                  </div>

                  {/* Giant Live Editorial Headline Canvas */}
                  <div className="pt-[36px]">
                    <p className={`text-[12px] font-semibold tracking-[0.04em] uppercase ${c.greenText}`}>
                      Live Market Question
                    </p>
                    <h1 className="mt-[10px] text-[34px] leading-[42px] font-bold tracking-[-0.035em]">
                      {preview?.question || `Will ${symbol} close above spot at expiry?`}
                    </h1>
                    <p className={`mt-[10px] text-[14px] ${c.muted}`}>
                      {previewLoading
                        ? "Computing Black-Scholes Φ(d₂) opening odds from live Pyth volatility…"
                        : preview
                          ? `Live spot ${usd(preview.spotUsd)} · Realized annual volatility ${(preview.sigma * 100).toFixed(0)}% · Zero admin key`
                          : "Adjust asset, strike, or expiry below to preview Black-Scholes opening odds."}
                    </p>

                    {/* Embedded Live Probability Meter */}
                    {preview && (
                      <div className={`mt-[22px] rounded-[14px] border p-[18px] ${c.card} ${c.border}`}>
                        <div className="flex items-baseline justify-between">
                          <span className="text-[13px] font-semibold">Opening pm-AMM Probability</span>
                          <span className={`text-[14px] font-bold tabular-nums ${c.greenText}`}>
                            {`${(preview.openingProb * 100).toFixed(1)}% Yes · ${((1 - preview.openingProb) * 100).toFixed(1)}% No`}
                          </span>
                        </div>
                        <div className={`mt-[10px] h-[6px] w-full overflow-hidden rounded-full ${c.pillBg}`}>
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${c.greenBar}`}
                            style={{ width: `${Math.max(4, Math.min(96, Math.round(preview.openingProb * 100)))}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Clean Distraction-Free Editorial Parameters */}
                  <div className={`mt-[32px] divide-y border-t ${c.border} ${c.divide}`}>
                    {/* Asset Pills */}
                    <div className="py-[20px]">
                      <p className="text-[14px] font-semibold">Asset</p>
                      <p className={`mt-[2px] text-[13px] ${c.muted}`}>Settled automatically from Pyth at the exact expiry second.</p>
                      <div className="mt-[12px] flex flex-wrap gap-[8px]">
                        {ASSET_SYMBOLS.map((sym) => {
                          const active = symbol === sym;
                          return (
                            <button
                              key={sym}
                              type="button"
                              onClick={() => {
                                setSymbol(sym);
                                setStrike("");
                              }}
                              className={`h-[34px] rounded-full px-[15px] text-[13px] font-semibold transition-colors ${
                                active ? c.primaryBtn : c.outlineBtn
                              }`}
                            >
                              {sym}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Strike & Expiry */}
                    <div className="grid gap-[24px] py-[20px] sm:grid-cols-2">
                      <div>
                        <label htmlFor="studio-strike" className="block text-[14px] font-semibold">
                          Strike Price (USD)
                        </label>
                        <p className={`mt-[2px] text-[12px] ${c.muted}`}>Leave blank to auto-snap to live spot.</p>
                        <input
                          id="studio-strike"
                          type="number"
                          step="any"
                          value={strike}
                          onChange={(e) => setStrike(e.target.value)}
                          placeholder={preview ? `${preview.spotUsd.toFixed(2)} (spot)` : "Auto spot"}
                          className={`mt-[10px] h-[40px] w-full border-b text-[16px] font-semibold tabular-nums focus:border-[#1a8917] focus:outline-none ${c.border} ${c.inputBg}`}
                        />
                      </div>

                      <div>
                        <label htmlFor="studio-expiry" className="block text-[14px] font-semibold">
                          Expiry (UTC)
                        </label>
                        <p className={`mt-[2px] text-[12px] ${c.muted}`}>Exact resolution timestamp.</p>
                        <input
                          id="studio-expiry"
                          type="datetime-local"
                          value={expiry}
                          onChange={(e) => setExpiry(e.target.value)}
                          className={`mt-[10px] h-[40px] w-full border-b text-[15px] font-medium tabular-nums focus:border-[#1a8917] focus:outline-none ${c.border} ${c.inputBg}`}
                        />
                      </div>
                    </div>

                    {/* Seed Liquidity */}
                    <div className="py-[20px]">
                      <p className="text-[14px] font-semibold">Initial Seed Liquidity (USDC)</p>
                      <p className={`mt-[2px] text-[13px] ${c.muted}`}>Funded from keeper treasury into the $PREDICT pm-AMM pool.</p>
                      <div className="mt-[12px] flex flex-wrap items-center gap-[8px]">
                        {LIQUIDITY_PRESETS.map((amt) => {
                          const active = Number(liquidity) === amt;
                          return (
                            <button
                              key={amt}
                              type="button"
                              onClick={() => setLiquidity(String(amt))}
                              className={`h-[34px] rounded-full px-[15px] text-[13px] font-semibold tabular-nums transition-colors ${
                                active ? c.primaryBtn : c.outlineBtn
                              }`}
                            >
                              {`$${amt}`}
                            </button>
                          );
                        })}
                        <input
                          type="number"
                          min={10}
                          max={10000}
                          value={liquidity}
                          onChange={(e) => setLiquidity(e.target.value)}
                          aria-label="Custom liquidity USD"
                          className={`h-[34px] w-[96px] border-b px-[6px] text-[14px] font-semibold tabular-nums focus:border-[#1a8917] focus:outline-none ${c.border} ${c.inputBg}`}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ═══════════════════ ACTIVITY TIMELINE ═══════════════════ */}
              {tab === "activity" && (
                <div className="mx-auto max-w-[740px]">
                  <div className="flex items-end justify-between">
                    <div>
                      <h1 className="text-[34px] leading-[40px] font-bold tracking-[-0.035em]">Activity</h1>
                      <p className={`mt-[4px] text-[14px] ${c.muted}`}>
                        {s.config.database
                          ? "Operator actions persisted in Neon Postgres with Solana devnet signatures."
                          : "On-chain transactions executed during this Studio session."}
                      </p>
                    </div>
                    {log.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setLog([])}
                        className={`text-[13px] font-medium hover:underline ${c.muted}`}
                      >
                        Clear session
                      </button>
                    )}
                  </div>

                  {combinedLog.length === 0 ? (
                    <div className={`mt-[32px] border-t py-[72px] text-center text-[14px] ${c.border} ${c.muted}`}>
                      No actions run yet. Trigger the keeper, approve a market, or publish a price target to see live Solana signatures here.
                    </div>
                  ) : (
                    <div className={`mt-[24px] divide-y border-y ${c.border} ${c.divide}`}>
                      {combinedLog.map((entry, idx) => (
                        <div key={`${entry.at}-${idx}`} className="py-[18px]">
                          <div className="flex items-center justify-between gap-[12px]">
                            <span className="flex items-center gap-[8px] text-[14px] font-semibold">
                              <span
                                className={`size-[7px] rounded-full ${entry.ok ? "bg-[#1a8917]" : "bg-[#c94a4a]"}`}
                              />
                              {entry.action}
                            </span>
                            <span className={`text-[12px] tabular-nums ${c.muted}`}>
                              {new Date(entry.at).toLocaleString()}
                            </span>
                          </div>
                          <p className={`mt-[6px] break-all text-[13px] leading-[20px] ${entry.ok ? c.muted : c.redText}`}>
                            <Linkify text={entry.text} accent={c.greenText} />
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
