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
import { Activity, BookOpen, ChevronRight, ExternalLink, Info, Palette, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";

import type { TradePrefs } from "@/hooks/use-trade-prefs";
import type { MarketSymbol } from "@/lib/feed-types";
import { THEMES, type ThemeName } from "@/lib/themes";
import { ago } from "@/lib/trade-details";
import { TILE } from "@/lib/colors";

import { Details } from "./details";
import { Pressable } from "./pressable";
import { SLIPPAGE_CHOICES_BPS, SPEEDS, useSettings, type Speed } from "./settings-provider";
import { useFlickWallet } from "./WalletProvider";

const ICON = { size: 20, strokeWidth: 1.5 } as const;
/** Compute units a prediction buy requests; perps use the 200k default. */
const PREDICTION_CU = 1_000_000;

function Chip({ selected, onPress, children }: { selected: boolean; onPress: () => void; children: string }) {
  return (
    <Pressable
      aria-pressed={selected}
      onClick={onPress}
      className={`h-[36px] flex-1 rounded-full text-[12px] font-semibold uppercase ${
        selected ? "bg-text text-bg" : "bg-fill text-text"
      }`}
    >
      {children}
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <p className="text-label font-medium text-muted uppercase">{title}</p>
      <div className="mt-1 flex flex-col gap-1">{children}</div>
    </section>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-body text-muted">{children}</p>;
}

/** A theme choice drawn in its own colours: page, a card, and its accent. */
function ThemeSwatch({ name, selected, onPress }: { name: ThemeName; selected: boolean; onPress: () => void }) {
  const t = THEMES[name];
  return (
    <Pressable
      aria-pressed={selected}
      aria-label={`${t.label} theme`}
      onClick={onPress}
      className={`flex flex-1 flex-col items-center gap-0.5 rounded-card p-0.5 ${selected ? "ring-2 ring-text" : ""}`}
    >
      <span className="flex h-7 w-full items-end justify-center rounded-[16px] pb-1" style={{ backgroundColor: t.bg }}>
        <span className="flex h-4 w-3/5 items-center justify-center rounded-[10px]" style={{ backgroundColor: t.surface }}>
          <span className="size-1.5 rounded-full" style={{ backgroundColor: t.accent }} />
        </span>
      </span>
      <span className="text-label font-medium">{t.label}</span>
    </Pressable>
  );
}

/** Worst-case priority fee for one trade at a speed, SOL. */
function maxPriorityFeeSol(speed: Speed): number {
  return (SPEEDS[speed] * PREDICTION_CU) / 1e6 / 1e9;
}

type Page = "appearance" | "trading" | "network" | "learn" | "about";
/** Which settings screen shows: the grouped list or one group's page. */
export type SettingsPage = Page | "root";

/** One level of named groups (broad and shallow: Kiger 1984; Larson & Czerwinski 1998). */
const PAGES: { id: Page; label: string; Icon: typeof Palette }[] = [
  { id: "appearance", label: "appearance", Icon: Palette },
  { id: "trading", label: "trading", Icon: SlidersHorizontal },
  { id: "network", label: "network & status", Icon: Activity },
  { id: "learn", label: "learn", Icon: BookOpen },
  { id: "about", label: "about & data", Icon: Info },
];

/** iOS-style coloured tile behind each group's icon. */
const PAGE_TILE: Record<Page, string> = {
  appearance: TILE.pink,
  trading: TILE.blue,
  network: TILE.green,
  learn: TILE.orange,
  about: TILE.gray,
};

/** Header title for a settings screen. */
export function settingsTitle(page: SettingsPage): string {
  return page === "root" ? "settings" : (PAGES.find((x) => x.id === page)?.label ?? "settings");
}
/** How the rows are grouped on the root page: preferences, then reference. */
const GROUPS: Page[][] = [
  ["appearance", "trading"],
  ["network", "learn", "about"],
];

const PROGRAMS: { label: string; address: string }[] = [
  { label: "perps program", address: DEFAULT_FLICK_PERPS_PROGRAM_ID.toBase58() },
  { label: "resolver program", address: DEFAULT_FLICK_RESOLVER_PROGRAM_ID.toBase58() },
  { label: "pm-AMM program", address: PM_AMM_PROGRAM_ID.toBase58() },
  { label: "devnet usdc", address: DEVNET_USDC_MINT.toBase58() },
];

/**
 * Settings as a short grouped list (each row names a group and shows its current values) that
 * opens one page per group: appearance, trading, network & status, learn, about & data. One level
 * deep, five groups: broad, shallow menus are found fastest (Kiger 1984; Larson & Czerwinski,
 * CHI 1998), and the summaries are progressive disclosure (Nielsen).
 *
 * User settings: theme, default size and leverage, transaction speed (priority fee), prediction
 * slippage, haptics, the tutorial, live network and oracle status, and how each product works.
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
  /** The screen showing; the sheet owns it so its one header can title it and step back. */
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
    trading: `$${prefs.sizeUsd} · ${prefs.leverage}x · ${settings.speed} · ${settings.slippageBps / 100}% slippage${settings.confirmTrades ? "" : " · instant"}`,
    network: latencyMs === null ? "solana devnet" : `solana devnet · ${latencyMs} ms`,
    learn: "how perps and predictions work",
    about: "contracts, data sources, docs",
  };

  if (page !== "root") {
    return (
      <div className="flex flex-col gap-3 pb-2">
        {page === "appearance" && (
          <>
        <Section title="theme">
          <div className="flex gap-0.5">
            {(Object.keys(THEMES) as ThemeName[]).map((name) => (
              <ThemeSwatch key={name} name={name} selected={settings.theme === name} onPress={() => update({ theme: name })} />
            ))}
          </div>
          <Hint>night is the default. light themes read easier in daylight; every theme keeps text at 4.5:1 contrast or better.</Hint>
        </Section>
        <Section title="haptics">
          <div className="flex gap-1">
            <Chip selected={settings.haptics} onPress={() => update({ haptics: true })}>
              haptics on
            </Chip>
            <Chip selected={!settings.haptics} onPress={() => update({ haptics: false })}>
              haptics off
            </Chip>
          </div>
        </Section>
          </>
        )}
        {page === "trading" && (
          <>
        <Section title="default size">
          <div className="flex gap-1">
            {SIZE_CHIPS_USD.map((s) => (
              <Chip key={s} selected={prefs.sizeUsd === s} onPress={() => onPrefs({ ...prefs, sizeUsd: s })}>
                {`$${s}`}
              </Chip>
            ))}
          </div>
          <Hint>every swipe uses this. on perps it is your collateral; on predictions, your stake.</Hint>
        </Section>
        <Section title="default leverage">
          <div className="flex gap-1">
            {LEVERAGE_CHIPS.map((l) => (
              <Chip key={l} selected={prefs.leverage === l} onPress={() => onPrefs({ ...prefs, leverage: l })}>
                {`${l}x`}
              </Chip>
            ))}
          </div>
          <Hint>perps only. higher leverage moves your liquidation price closer.</Hint>
        </Section>
        <Section title="transaction speed">
          <div className="flex gap-1">
            {(Object.keys(SPEEDS) as Speed[]).map((s) => (
              <Chip key={s} selected={settings.speed === s} onPress={() => update({ speed: s })}>
                {s}
              </Chip>
            ))}
          </div>
          <Hint>
            {settings.speed === "normal"
              ? "no priority fee. fine unless the network is busy."
              : `adds a priority fee of up to ${maxPriorityFeeSol(settings.speed).toFixed(5)} SOL per trade so it lands sooner.`}
          </Hint>
        </Section>
        <Section title="prediction slippage">
          <div className="flex gap-1">
            {SLIPPAGE_CHOICES_BPS.map((b) => (
              <Chip key={b} selected={settings.slippageBps === b} onPress={() => update({ slippageBps: b })}>
                {`${b / 100}%`}
              </Chip>
            ))}
          </div>
          <Hint>if the price moves more than this before your buy lands, it is rejected instead of filling worse.</Hint>
        </Section>
        <Section title="trade confirmation">
          <div className="flex gap-1">
            <Chip selected={settings.confirmTrades} onPress={() => update({ confirmTrades: true })}>
              confirm
            </Chip>
            <Chip selected={!settings.confirmTrades} onPress={() => update({ confirmTrades: false })}>
              instant
            </Chip>
          </div>
          <Hint>
            {settings.confirmTrades
              ? "every swipe asks you to confirm the trade first, so a stray flick never spends anything."
              : "swipes trade immediately at your default size. no confirmation, and no take."}
          </Hint>
        </Section>
        <Section title="blind mode">
          <div className="flex gap-1">
            <Chip selected={!settings.blindMode} onPress={() => update({ blindMode: false })}>
              show crowd
            </Chip>
            <Chip selected={settings.blindMode} onPress={() => update({ blindMode: true })}>
              blind mode
            </Chip>
          </div>
          <Hint>hide the crowd split on cards until after you swipe, so you decide before seeing the herd.</Hint>
        </Section>
          </>
        )}
        {page === "network" && (
          <>
        <Section title="network">
          <Details
            rows={[
              { label: "cluster", value: "solana devnet" },
              { label: "rpc latency", value: latencyMs === null ? "—" : `${latencyMs} ms` },
              ...(Object.entries(prices) as [MarketSymbol, PythPriceSnapshot][]).map(([symbol, p]) => ({
                label: `${symbol} price`,
                value: p.isPaused ? `paused (${p.pauseReason ?? "stale"}) · ${ago(p.publishTime)}` : `live · ${ago(p.publishTime)}`,
              })),
            ]}
          />
          <Hint>trades need a pyth price under 30s old with a confidence band under 1%. otherwise the card says price paused.</Hint>
        </Section>
          </>
        )}
        {page === "learn" && (
          <>
        <Section title="how perps work">
          <Hint>
            swipe right to bet the price goes up, left for down. your size is collateral; leverage multiplies the
            position. you pay 0.10% of the position to open and to close, and funding each hour to the other side
            when your side is crowded. if losses take equity below 5% of the position, anyone can liquidate it.
            fills are at the pyth price moved against you by its confidence band.
          </Hint>
        </Section>
        <Section title="how predictions work">
          <Hint>
            the percentage is the price of yes. each share pays $1 if it is right and $0 if not, so buying yes at 49¢
            roughly doubles your money if yes wins. pm-AMM takes 2%. at expiry the resolver reads pyth&apos;s price
            at that exact second; no person decides. winners claim in positions.
          </Hint>
        </Section>
        <Section title="tutorial">
          <Pressable className="h-4 w-full rounded-full border border-border text-label font-medium uppercase" onClick={onReplayTutorial}>
            replay tutorial
          </Pressable>
          <Hint>shows the swipe gestures again on the next card.</Hint>
        </Section>
          </>
        )}
        {page === "about" && (
          <>
        <Section title="contracts">
          {PROGRAMS.map(({ label, address }) => (
            <a
              key={label}
              href={`https://explorer.solana.com/address/${address}?cluster=devnet`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between gap-2 py-0.5 text-body"
            >
              <span className="text-muted">{label}</span>
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate tabular-nums">{`${address.slice(0, 4)}…${address.slice(-4)}`}</span>
                <ExternalLink {...ICON} />
              </span>
            </a>
          ))}
          <Hint>prices by pyth network. predictions run on pm-AMM. everything is open source.</Hint>
        </Section>
        <Section title="data sources">
          <Details
            rows={[
              { label: "prices", value: "pyth network (on-chain and hermes)" },
              { label: "predictions", value: "$PREDICT pm-AMM on solana devnet" },
              { label: "world odds", value: "polymarket · world.xyz · panta" },
              { label: "sports", value: "thesportsdb (fixtures, scores, highlights)" },
              { label: "charts", value: "pyth history · coinbase candles" },
              { label: "perps reference", value: "phoenix (mainnet)" },
            ]}
          />
          <Hint>Powered by Panta where panta odds appear.</Hint>
        </Section>

        <Section title="docs">
          <a
            href="https://github.com/devIykee/flick/tree/main/docs"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between gap-2 py-0.5 text-body"
          >
            <span>architecture, design notes, security</span>
            <ExternalLink {...ICON} />
          </a>
        </Section>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 pb-2">
      {GROUPS.map((group, g) => (
        <ul key={g} className="inset-group divide-y divide-border overflow-hidden">
          {group.map((id) => {
            const { label, Icon } = PAGES.find((x) => x.id === id)!;
            return (
              <li key={id}>
                <Pressable className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left" onClick={() => onPage(id)}>
                  <span className="flex size-[32px] shrink-0 items-center justify-center rounded-[9px] text-white" style={{ background: PAGE_TILE[id] }}>
                    <Icon size={17} strokeWidth={2} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold capitalize text-text">{label}</span>
                    <span className="block truncate text-[13px] text-muted">{summary[id]}</span>
                  </span>
                  <ChevronRight size={17} strokeWidth={2} className="shrink-0 text-muted/70" />
                </Pressable>
              </li>
            );
          })}
        </ul>
      ))}
    </div>
  );
}
