"use client";

import { computeUnrealizedPnl1e6, USDC_PRECISION, type PythPriceSnapshot } from "@flick/sdk";
import bs58 from "bs58";
import { Copy, ExternalLink, Fingerprint, KeyRound, RefreshCw } from "lucide-react";
import { useState } from "react";

import { useActivity } from "@/hooks/use-activity";
import { useBalances } from "./balance-provider";
import { usePasskey } from "@/hooks/use-passkey";
import type { FeedCard, MarketSymbol } from "@/lib/feed-types";
import { devnetExplorerTxUrl } from "@/lib/flick";
import type { PositionItem } from "@/lib/prediction-positions";
import { ago, usd } from "@/lib/trade-details";

import { Details } from "./details";
import { Pressable } from "./pressable";
import { useToast } from "./toast";
import { useFlickWallet } from "./WalletProvider";

const ICON = { size: 20, strokeWidth: 1.5 } as const;
const to1e6 = (v: number) => BigInt(Math.round(v * USDC_PRECISION));
const explorerAddress = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;

/** What open positions are worth now: perp collateral plus live PnL, predictions at their side's price. */
export function positionsValueUsd(
  positions: readonly PositionItem[],
  prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>,
  cards: readonly FeedCard[]
): number {
  let total = 0;
  for (const p of positions) {
    if (p.kind === "perp") {
      const snap = prices[p.title as MarketSymbol];
      const collateral = p.leverage ? p.sizeUsd / p.leverage : 0;
      const pnl =
        snap && p.entryPriceUsd
          ? Number(computeUnrealizedPnl1e6(to1e6(p.sizeUsd), to1e6(p.entryPriceUsd), to1e6(snap.priceUsd), p.side === "long")) /
            USDC_PRECISION
          : 0;
      total += Math.max(0, collateral + pnl);
    } else if (p.canClaim) {
      total += p.sizeUsd;
    } else if (!p.resolved) {
      const card = cards.find((c) => c.kind === "prediction" && c.marketPda === p.pmAmmMarketPda);
      const probYes = card?.kind === "prediction" ? card.probYes : (p.market?.probYes ?? null);
      if (probYes !== null) total += p.sizeUsd * (p.side === "yes" ? probYes : 1 - probYes);
    }
  }
  return total;
}

/**
 * The embedded wallet in full: spendable USDC and SOL for fees, what positions are worth, the
 * address, devnet funds, a private-key export for moving the wallet into Phantom or Solflare,
 * and the last 10 transactions with explorer links.
 */
export function WalletView({
  positions,
  prices,
  cards,
  active,
}: {
  positions: readonly PositionItem[];
  prices: Partial<Record<MarketSymbol, PythPriceSnapshot>>;
  cards: readonly FeedCard[];
  /** Load activity only while the view is on screen. */
  active: boolean;
}) {
  const wallet = useFlickWallet();
  const balances = useBalances();
  const toast = useToast();
  const activity = useActivity(active);
  const passkey = usePasskey(positions.length);
  const [revealKey, setRevealKey] = useState(false);
  const address = wallet.publicKey?.toBase58() ?? "";
  const inPositions = positionsValueUsd(positions, prices, cards);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ tone: "neutral", text: `${what} copied`, autoDismissMs: 2000 });
    } catch {
      toast.show({ tone: "short", text: "couldn't copy", autoDismissMs: 2000 });
    }
  };

  const getFunds = async () => {
    const pending = toast.show({ tone: "neutral", text: "getting devnet funds", spinner: true });
    try {
      await wallet.fundWallet();
      await balances.refresh();
      toast.hide(pending);
      toast.show({ tone: "long", text: "devnet funds added", autoDismissMs: 2500 });
      void activity.reload();
    } catch {
      toast.show({ tone: "short", text: "faucet failed. tap to retry.", onPress: () => void getFunds() });
    }
  };

  return (
    <div className="flex flex-col gap-3 pb-2">
      <div>
        <p className="text-label font-medium text-muted uppercase">usdc balance</p>
        <p className="text-price font-bold tracking-tight tabular-nums">
          {balances.loaded ? usd(balances.usdc) : "—"}
        </p>
        <Details
          rows={[
            { label: "in positions", value: usd(inPositions) },
            { label: "total", value: balances.loaded ? usd(balances.usdc + inPositions) : "—" },
            {
              label: "sol for fees",
              value: balances.loaded ? `${balances.sol.toFixed(4)} SOL` : "—",
            },
            { label: "why sol", value: "network fees and account deposits, refunded when a position closes" },
            { label: "network", value: "solana devnet · test funds, no real value" },
          ]}
        />
      </div>

      <Pressable
        className="h-6 w-full rounded-full bg-accent text-body font-semibold text-on-accent disabled:opacity-60"
        disabled={wallet.isFunding}
        onClick={() => void getFunds()}
      >
        {wallet.isFunding ? "getting funds…" : "get devnet funds"}
      </Pressable>

      <div>
        <p className="text-label font-medium text-muted uppercase">address</p>
        <div className="mt-1 flex items-center gap-1">
          <p className="min-w-0 flex-1 truncate text-body tabular-nums">{address}</p>
          <Pressable aria-label="copy address" className="flex size-5 items-center justify-center" onClick={() => void copy(address, "address")}>
            <Copy {...ICON} />
          </Pressable>
          <a aria-label="view on explorer" className="flex size-5 items-center justify-center" href={explorerAddress(address)} target="_blank" rel="noreferrer">
            <ExternalLink {...ICON} />
          </a>
        </div>
        <p className="mt-0.5 text-body text-muted">
          this wallet lives in this browser. clearing site data deletes it, so export the key to keep it.
        </p>
      </div>

      <div>
        <p className="text-label font-medium text-muted uppercase">passkey</p>
        {passkey.linked ? (
          <>
            <p className="mt-1 flex items-center gap-1 text-body">
              <Fingerprint {...ICON} className="text-long" />
              secured with your passkey
            </p>
            <p className="mt-0.5 text-body text-muted">
              sign in on any device with the same passkey (synced by icloud keychain or google password manager) to get
              this exact wallet back.
            </p>
            <Pressable className="mt-1 h-5 w-full rounded-full border border-border text-body font-medium" onClick={passkey.signOut}>
              sign out of this device
            </Pressable>
          </>
        ) : (
          <>
            <p className="mt-1 text-body text-muted">
              {passkey.supported
                ? "save this wallet to a passkey: it syncs to your other devices and survives clearing this browser. funds move over automatically."
                : "passkeys need https and a recent browser (safari 18, chrome 116+, android)."}
            </p>
            <div className="mt-1 flex gap-1">
              <Pressable
                className="flex h-5 flex-1 items-center justify-center gap-1 rounded-full border border-border text-body font-medium disabled:text-muted"
                disabled={!passkey.supported || passkey.busy}
                onClick={() => void passkey.create()}
              >
                <Fingerprint {...ICON} />
                secure with passkey
              </Pressable>
              <Pressable
                className="h-5 flex-1 rounded-full border border-border text-body font-medium disabled:text-muted"
                disabled={!passkey.supported || passkey.busy}
                onClick={() => void passkey.signIn()}
              >
                sign in
              </Pressable>
            </div>
          </>
        )}
      </div>

      <div>
        {revealKey && wallet.keypair ? (
          <div className="rounded-card border border-short p-2">
            <p className="text-body text-short">anyone with this key controls the wallet. never share it.</p>
            <p className="mt-0.5 text-body text-muted">
              to use this wallet in{" "}
              <a className="underline" href="https://solflare.com/download" target="_blank" rel="noreferrer">
                solflare
              </a>
              : copy the key, then in solflare add wallet → import private key, and switch the network to devnet.
            </p>
            <div className="mt-1 flex gap-1">
              <Pressable
                className="h-5 flex-1 rounded-full border border-border text-body font-medium"
                onClick={() => wallet.keypair && void copy(bs58.encode(wallet.keypair.secretKey), "private key")}
              >
                copy private key
              </Pressable>
              <Pressable className="h-5 flex-1 rounded-full border border-border text-body font-medium" onClick={() => setRevealKey(false)}>
                cancel
              </Pressable>
            </div>
          </div>
        ) : (
          <Pressable
            className="flex h-5 w-full items-center justify-center gap-1 rounded-full border border-border text-body font-medium"
            onClick={() => setRevealKey(true)}
          >
            <KeyRound {...ICON} />
            export private key
          </Pressable>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between">
          <p className="text-label font-medium text-muted uppercase">recent activity</p>
          <Pressable aria-label="refresh activity" className="-mr-1 flex size-5 items-center justify-center" onClick={() => void activity.reload()}>
            <RefreshCw {...ICON} />
          </Pressable>
        </div>
        {activity.error ? (
          <p className="py-1 text-body text-muted">couldn&apos;t load activity. tap refresh.</p>
        ) : activity.items === null ? (
          <p className="py-1 text-body text-muted">loading…</p>
        ) : activity.items.length === 0 ? (
          <p className="py-1 text-body text-muted">no transactions yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {activity.items.map((a) => (
              <li key={a.signature}>
                <a
                  href={devnetExplorerTxUrl(a.signature)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between gap-2 py-1 text-body"
                >
                  <span className={a.failed ? "text-short" : ""}>{a.label}</span>
                  <span className="text-muted">{a.time ? ago(a.time) : "pending"}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
