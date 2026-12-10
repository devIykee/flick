"use client";

import {
  DEFAULT_FLICK_PERPS_PROGRAM_ID,
  DEFAULT_FLICK_RESOLVER_PROGRAM_ID,
  DEVNET_USDC_MINT,
  LEVERAGE_CHIPS,
  PM_AMM_PROGRAM_ID,
  SIZE_CHIPS_USD,
  type PythPriceSnapshot,
} from "@flick/sdk";
import { ChevronRight, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";

import type { TradePrefs } from "@/hooks/use-trade-prefs";
import type { MarketSymbol } from "@/lib/feed-types";
import { THEMES, type ThemeName } from "@/lib/themes";
import { ago } from "@/lib/trade-details";

import { Details } from "./details";
import { Pressable } from "./pressable";
import { SLIPPAGE_CHOICES_BPS, SPEEDS, useSettings, type Speed } from "./settings-provider";
import { useFlickWallet } from "./WalletProvider";

/** Compute units a prediction buy requests; perps use the 200k default. */
const PREDICTION_CU = 1_000_000;

function PillChoice({ selected, onPress, children }: { selected: boolean; onPress: () => void; children: string }) {
  return (
    <Pressable
      aria-pressed={selected}
      onClick={onPress}
      className={`h-[34px] flex-1 rounded-full border text-[13px] font-medium transition-colors ${
        selected
          ? "border-text bg-text text-bg"
          : "border-border bg-transparent text-text hover:bg-fill"
      }`}
    >
      {children}
    </Pressable>
  );
}

/** Flat Medium-style editorial setting row separated by crisp hairlines. */
function SettingRow({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="py-2">
      <h3 className="text-[15px] leading-[20px] font-semibold tracking-[-0.01em] text-text">{title}</h3>
      {description && <p className="mt-[3px] text-[13px] leading-[19px] text-muted">{description}</p>}
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

/** Minimal editorial theme swatch drawn in its own palette with crisp hairline rim. */
function ThemeSwatch({ name, selected, onPress }: { name: ThemeName; selected: boolean; onPress: () => void }) {
  const t = THEMES[name];
  return (
    <Pressable
      aria-pressed={selected}
      aria-label={`${t.label} theme`}
      onClick={onPress}
      className={`flex flex-1 flex-col items-center gap-[6px] rounded-[14px] p-[4px] transition-colors ${
        selected ? "ring-1.5 ring-text" : "hover:bg-fill/50"
      }`}
    >
      <span
        className="flex h-[52px] w-full items-end justify-center rounded-[10px] border border-border pb-[7px]"
        style={{ backgroundColor: t.bg }}
      >
        <span
          className="flex h-[26px] w-3/5 items-center justify-center rounded-[6px]"
          style={{ backgroundColor: t.surface }}
        >
          <span className="size-[8px] rounded-full" style={{ backgroundColor: t.accent }} />
        </span>
      </span>
      <span className={`text-[12px] capitalize ${selected ? "font-semibold text-text" : "font-medium text-muted"}`}>
        {t.label}
      </span>
    </Pressable>
  );
}

/** Worst-case priority fee for one trade at a speed, SOL. */
function maxPriorityFeeSol(speed: Speed): number {
  return (SPEEDS[speed] * PREDICTION_CU) / 1e6 / 1e9;
}

type Page = "appearance" | "trading" | "network" | "learn" | "about";
/** Which settings screen shows: the editorial index or one section's page. */
export type SettingsPage = Page | "root";

const PAGES: { id: Page; label: string; short: string; blurb: string }[] = [
  { id: "trading", label: "Trading", short: "Trading", blurb: "Default size, leverage, confirmation & blind mode" },
  { id: "appearance", label: "Appearance", short: "Display", blurb: "Theme palette & tactile haptics" },
  { id: "network", label: "Network & Status", short: "Network", blurb: "Solana devnet latency & Pyth oracle freshness" },
  { id: "learn", label: "Guide", short: "Guide", blurb: "How perps, pm-AMM predictions & resolution work" },
  { id: "about", label: "About & Contracts", short: "About", blurb: "On-chain program IDs, data sources & docs" },
];

/** Header title for a settings screen. */
export function settingsTitle(page: SettingsPage): string {
  return page === "root" ? "Settings" : (PAGES.find((x) => x.id === page)?.label ?? "Settings");
}

const PROGRAMS: { label: string; address: string }[] = [
  { label: "Perps program", address: DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58() },
  { label: "Resolver program", address: DEFAULT_FLICK_RESOLVER_PROGRAM_ID.toBase58() },
  { label: "pm-AMM program", address: PM_AMM_PROGRAM_ID.toBase58() },
  { label: "Devnet USDC", address: DEVNET_USDC_MINT.toBase58() },
];

/**
 * Medium-style editorial Settings experience:
 * - Zero colored iOS icon boxes or heavy grouped cards
 * - Horizontal underline section switcher + crisp hairline-divided editorial rows in Satoshi
 * - Calm hierarchy: title, quiet summary, minimal outline pill controls
 */
export function SettingsView({
  prefs,
  onPrefs,
  prices,
  active,
  page,
  onPage,
  onReplayTutorial,
}: {
  prefs: TradePrefs;
  onPrefs: (next: TradePrefs) => void;
  prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>;
  /** Measure RPC latency only while the view is on screen. */
  active: boolean;
  page: SettingsPage;
  onPage: (page: SettingsPage) => void;
  onReplayTutorial: () => void;
}) {
  const { settings, update } = useSettings();
  const { connection } = useFlickWallet();
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const t0 = performance.now();
    connection
      .getSlot("confirmed")
      .then(() => !cancelled && setLatencyMs(Math.round(performance.now() - t0)))
      .catch(() => !cancelled && setLatencyMs(null));
    return () => {
      cancelled = true;
    };
  }, [active, connection]);

  const summary: Record<Page, string> = {
    appearance: `${THEMES[settings.theme].label} · haptics ${settings.haptics ? "on" : "off"}`,
    trading: `$${prefs.sizeUsd} · ${prefs.leverage}x · ${settings.confirmTrades ? "confirm" : "instant"}${settings.blindMode ? " · blind" : ""}`,
    network: latencyMs === null ? "Solana devnet" : `Solana devnet · ${latencyMs} ms`,
    learn: "Perps, pm-AMM & swipe tutorial",
    about: "18+ legal, terms, programs & docs",
  };

  if (page === "root") {
    return (
      <div className="pb-3">
        <p className="pb-1.5 text-[13px] leading-[19px] text-muted">
          Personalize your trading defaults, display theme, and on-chain network telemetry.
        </p>
        <ul className="divide-y divide-border border-t border-border">
          {PAGES.map((item) => (
            <li key={item.id}>
              <Pressable
                className="flex w-full items-center justify-between gap-2 py-2 text-left transition-colors hover:opacity-85"
                onClick={() => onPage(item.id)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold tracking-[-0.01em] text-text">{item.label}</span>
                  <span className="mt-[2px] block truncate text-[13px] text-muted">{item.blurb}</span>
                </span>
                <span className="flex shrink-0 items-center gap-0.75 text-[12px] font-medium text-muted">
                  <span className="hidden sm:inline">{summary[item.id]}</span>
                  <ChevronRight size={15} strokeWidth={1.75} className="text-muted/75" />
                </span>
              </Pressable>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="pb-3">
      {/* Medium-style horizontal sub-section underline switcher for instant 1-tap jumps */}
      <nav
        aria-label="Settings sections"
        className="no-scrollbar mb-1 flex items-center gap-2 overflow-x-auto border-b border-border"
      >
        {PAGES.map((item) => {
          const isCurrent = page === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onPage(item.id)}
              className={`relative shrink-0 pb-1.25 pt-0.5 text-[13px] transition-colors ${
                isCurrent ? "font-semibold text-text" : "font-medium text-muted hover:text-text"
              }`}
            >
              {item.short}
              {isCurrent && (
                <span className="absolute inset-x-0 bottom-[-1px] h-[1.5px] rounded-full bg-text" aria-hidden />
              )}
            </button>
          );
        })}
      </nav>

      <div className="divide-y divide-border">
        {page === "appearance" && (
          <>
            <SettingRow
              title="Color Theme"
              description="Medium is the default editorial look — switch between Light and Dark, or try a classic palette."
            >
              <div className="flex flex-col gap-1.5">
                <div className="grid grid-cols-2 gap-1">
                  {(["medium", "medium-dark"] as const).map((name) => (
                    <ThemeSwatch
                      key={name}
                      name={name}
                      selected={settings.theme === name}
                      onPress={() => update({ theme: name })}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-5 gap-[6px]">
                  {(["night", "sky", "butter", "paper", "matcha"] as const).map((name) => (
                    <ThemeSwatch
                      key={name}
                      name={name}
                      selected={settings.theme === name}
                      onPress={() => update({ theme: name })}
                    />
                  ))}
                </div>
              </div>
            </SettingRow>

            <SettingRow
              title="Tactile Haptics"
              description="Subtle vibration on swipe thresholds and confirmed trades."
            >
              <div className="flex gap-1">
                <PillChoice selected={settings.haptics} onPress={() => update({ haptics: true })}>
                  On
                </PillChoice>
                <PillChoice selected={!settings.haptics} onPress={() => update({ haptics: false })}>
                  Off
                </PillChoice>
              </div>
            </SettingRow>
          </>
        )}

        {page === "trading" && (
          <>
            <SettingRow
              title="Default Trade Size"
              description="Used on every swipe — collateral on perps, stake on predictions."
            >
              <div className="flex gap-1">
                {SIZE_CHIPS_USD.map((s) => (
                  <PillChoice key={s} selected={prefs.sizeUsd === s} onPress={() => onPrefs({ ...prefs, sizeUsd: s })}>
                    {`$${s}`}
                  </PillChoice>
                ))}
              </div>
            </SettingRow>

            <SettingRow
              title="Default Leverage"
              description="Perps only. Higher leverage brings your liquidation price closer."
            >
              <div className="flex gap-1">
                {LEVERAGE_CHIPS.map((l) => (
                  <PillChoice key={l} selected={prefs.leverage === l} onPress={() => onPrefs({ ...prefs, leverage: l })}>
                    {`${l}x`}
                  </PillChoice>
                ))}
              </div>
            </SettingRow>

            <SettingRow
              title="Trade Confirmation"
              description={
                settings.confirmTrades
                  ? "Every swipe opens a quick summary before signing, so a stray flick never spends funds."
                  : "Swipes execute immediately at your default size with no confirmation step."
              }
            >
              <div className="flex gap-1">
                <PillChoice selected={settings.confirmTrades} onPress={() => update({ confirmTrades: true })}>
                  Confirm first
                </PillChoice>
                <PillChoice selected={!settings.confirmTrades} onPress={() => update({ confirmTrades: false })}>
                  Instant flick
                </PillChoice>
              </div>
            </SettingRow>

            <SettingRow
              title="Blind Mode"
              description="Hide crowd sentiment until after you swipe, so you call the market before seeing the herd."
            >
              <div className="flex gap-1">
                <PillChoice selected={!settings.blindMode} onPress={() => update({ blindMode: false })}>
                  Show crowd
                </PillChoice>
                <PillChoice selected={settings.blindMode} onPress={() => update({ blindMode: true })}>
                  Blind mode
                </PillChoice>
              </div>
            </SettingRow>

            <SettingRow
              title="Transaction Speed"
              description={
                settings.speed === "normal"
                  ? "Standard Solana fee — no extra priority tip."
                  : `Adds up to ${maxPriorityFeeSol(settings.speed).toFixed(5)} SOL priority tip so trades land faster.`
              }
            >
              <div className="flex gap-1">
                {(Object.keys(SPEEDS) as Speed[]).map((s) => (
                  <PillChoice key={s} selected={settings.speed === s} onPress={() => update({ speed: s })}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </PillChoice>
                ))}
              </div>
            </SettingRow>

            <SettingRow
              title="Prediction Slippage"
              description="Reverts your swap if pool odds move past this limit before confirmation."
            >
              <div className="flex gap-1">
                {SLIPPAGE_CHOICES_BPS.map((b) => (
                  <PillChoice key={b} selected={settings.slippageBps === b} onPress={() => update({ slippageBps: b })}>
                    {`${b / 100}%`}
                  </PillChoice>
                ))}
              </div>
            </SettingRow>
          </>
        )}

        {page === "network" && (
          <SettingRow
            title="Live Devnet Oracles"
            description="Perp execution requires a Pyth price under 30 seconds old with confidence under 1%."
          >
            <Details
              rows={[
                { label: "Cluster", value: "Solana devnet" },
                { label: "RPC latency", value: latencyMs === null ? "—" : `${latencyMs} ms` },
                ...(Object.entries(prices) as [MarketSymbol, PythPriceSnapshot][]).map(([symbol, p]) => ({
                  label: `${symbol} oracle`,
                  value: p.isPaused ? `Paused (${p.pauseReason ?? "stale"}) · ${ago(p.publishTime)}` : `Live · ${ago(p.publishTime)}`,
                })),
              ]}
            />
          </SettingRow>
        )}

        {page === "learn" && (
          <>
            <SettingRow
              title="How Perpetuals Work"
              description="Swipe right for Long, left for Short. Your size is collateral; leverage multiplies exposure. 0.10% fee to open and close, continuous funding between sides, and fills at the Pyth price adjusted by its confidence band."
            >
              {null}
            </SettingRow>

            <SettingRow
              title="How Predictions Work"
              description="The percentage is the price of Yes on $PREDICT pm-AMM. Each winning share pays $1 USDC; sell early anytime or claim after settlement. Price targets settle trustlessly from Pyth at the exact expiry second."
            >
              {null}
            </SettingRow>

            <SettingRow
              title="Gesture Walkthrough"
              description="Show the three-step swipe guide again on your next card."
            >
              <Pressable
                className="h-[38px] w-full rounded-full border border-border text-[13px] font-semibold text-text hover:bg-fill"
                onClick={onReplayTutorial}
              >
                Replay Tutorial
              </Pressable>
            </SettingRow>
          </>
        )}

        {page === "about" && (
          <>
            <SettingRow title="On-Chain Programs" description="All programs are open source on Solana devnet.">
              <div className="divide-y divide-border border-y border-border">
                {PROGRAMS.map(({ label, address }) => (
                  <a
                    key={label}
                    href={`https://explorer.solana.com/address/${address}?cluster=devnet`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-2 py-1.25 text-[14px] hover:opacity-80"
                  >
                    <span className="text-muted">{label}</span>
                    <span className="flex min-w-0 items-center gap-0.75 font-medium text-text tabular-nums">
                      <span className="truncate">{`${address.slice(0, 4)}…${address.slice(-4)}`}</span>
                      <ExternalLink size={13} strokeWidth={1.8} className="text-muted" />
                    </span>
                  </a>
                ))}
              </div>
            </SettingRow>

            <SettingRow title="Data Sources" description="Powered by Panta where Panta odds appear.">
              <Details
                rows={[
                  { label: "Prices", value: "Pyth Network (on-chain & Hermes)" },
                  { label: "Predictions", value: "$PREDICT pm-AMM on Solana" },
                  { label: "World odds", value: "Polymarket · World · Panta" },
                  { label: "Sports", value: "TheSportsDB (fixtures & highlights)" },
                  { label: "Charts", value: "Pyth history · Coinbase candles" },
                  { label: "Perps mark", value: "Phoenix (mainnet)" },
                ]}
              />
            </SettingRow>

            <SettingRow
              title="Legal & 18+ Disclosures"
              description="Strictly for adults 18+. Solana devnet test funds have zero real-world value. Non-custodial, unaudited experimental software."
            >
              <div className="divide-y divide-border border-y border-border">
                {[
                  { label: "Terms & Conditions (18+)", href: "/terms" },
                  { label: "Privacy Policy", href: "/privacy" },
                  { label: "Risk Disclosure", href: "/risk" },
                ].map(({ label, href }) => (
                  <a
                    key={href}
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-2 py-1.25 text-[14px] font-medium text-text hover:opacity-80"
                  >
                    <span>{label}</span>
                    <ExternalLink size={14} strokeWidth={1.8} className="text-muted" />
                  </a>
                ))}
              </div>
            </SettingRow>

            <SettingRow title="Documentation">
              <a
                href="https://github.com/devIykee/flick/tree/main/docs"
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between gap-2 border-y border-border py-1.25 text-[14px] font-medium text-text hover:opacity-80"
              >
                <span>Architecture, design notes & security audits</span>
                <ExternalLink size={14} strokeWidth={1.8} className="text-muted" />
              </a>
            </SettingRow>
          </>
        )}
      </div>
    </div>
  );
}
