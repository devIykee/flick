"use client";

import { computeUnrealizedPnl1e6, USDC_PRECISION, type PythPriceSnapshot } from "@flick/sdk";
import bs58 from "bs58";
import { Copy, Droplet, ExternalLink, Fingerprint, KeyRound, RefreshCw } from "lucide-react";
import { useState } from "react";

import { useActivity } from "@/hooks/use-activity";
import { useBalances } from "./balance-provider";
import { usePasskey } from "@/hooks/use-passkey";
import type { FeedCard, MarketSymbol } from "@/lib/feed-types";
import { devnetExplorerTxUrl } from "@/lib/flick";
import type { PositionItem } from "@/lib/prediction-positions";
import { ago, usd } from "@/lib/trade-details";
import { TILE } from "@/lib/colors";

import { Details } from "./details";
import { Pressable } from "./pressable";
import { useToast } from "./toast";
import { QrCode } from "./qr-code";
import { useFlickWallet } from "./WalletProvider";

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
 * The embedded wallet on one screen: a QR code and the address (copy, explorer) to receive funds,
 * the USDC balance with what positions are worth and SOL for fees on one line, one row of actions
 * (devnet funds, passkey, key export for Solflare, refresh) and the last three transactions with
 * "see all". Laid out to avoid scrolling on a phone.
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

  const [showAll, setShowAll] = useState(false);
  const action = "flex h-8 flex-1 flex-col items-center justify-center gap-0.5 rounded-card border border-border text-label font-medium disabled:text-muted";

  return (
    <div className="flex flex-col gap-2 pb-2">
      {/* Receive: what someone needs to send funds here. */}
      <div className="flex items-center gap-1.5">
        <QrCode value={address} />
        <div className="min-w-0 flex-1">
          <p className="text-label font-medium text-muted uppercase">your address · devnet</p>
          <p className="truncate text-body tabular-nums">{address ? `${address.slice(0, 6)}…${address.slice(-6)}` : "—"}</p>
          <div className="mt-0.5 flex gap-1">
            <Pressable aria-label="copy address" className="flex h-4 items-center gap-0.5 rounded-full border border-border px-1 text-label font-medium" onClick={() => void copy(address, "address")}>
              <Copy size={14} strokeWidth={1.5} />
              copy
            </Pressable>
            <a aria-label="view on explorer" className="flex h-4 items-center gap-0.5 rounded-full border border-border px-1 text-label font-medium" href={explorerAddress(address)} target="_blank" rel="noreferrer">
              <ExternalLink size={14} strokeWidth={1.5} />
              explorer
            </a>
          </div>
        </div>
      </div>

      <div
        className="rounded-card px-2 py-1.5 text-white"
        // A fixed indigo-to-violet card: white text stays above 4.5:1 on every theme.
        style={{ background: "linear-gradient(135deg, #3B5BDB 0%, #7048E8 100%)" }}
      >
        <p className="text-label font-medium uppercase opacity-80">usdc balance</p>
        <p className="text-title font-bold tabular-nums">{balances.loaded ? usd(balances.usdc) : "—"}</p>
        <p className="text-body tabular-nums opacity-90">
          {balances.loaded
            ? `in positions ${usd(inPositions)} · total ${usd(balances.usdc + inPositions)} · ${balances.sol.toFixed(4)} SOL for fees`
            : "reading balances…"}
        </p>
      </div>

      {revealKey && wallet.keypair ? (
        <div className="rounded-card border border-short p-1.5">
          <p className="text-body text-short">anyone with this key controls the wallet. never share it.</p>
          <p className="mt-0.5 text-body text-muted">for solflare: copy it, then add wallet → import private key, network devnet.</p>
          <div className="mt-1 flex gap-1">
            <Pressable
              className="h-5 flex-1 rounded-full border border-border text-body font-medium"
              onClick={() => wallet.keypair && void copy(bs58.encode(wallet.keypair.secretKey), "private key")}
            >
              copy private key
            </Pressable>
            <Pressable className="h-5 flex-1 rounded-full border border-border text-body font-medium" onClick={() => setRevealKey(false)}>
              done
            </Pressable>
          </div>
        </div>
      ) : (
        <div className="flex gap-1">
          <Pressable className={action} disabled={wallet.isFunding} onClick={() => void getFunds()}>
            <span className="flex size-4 items-center justify-center rounded-full text-white" style={{ background: TILE.blue }}>
              <Droplet size={18} strokeWidth={2} />
            </span>
            {wallet.isFunding ? "funding…" : "get funds"}
          </Pressable>
          <Pressable
            className={action}
            aria-label={passkey.linked ? "sign out of this device" : "secure with passkey"}
            disabled={!passkey.supported || passkey.busy}
            onClick={() => (passkey.linked ? passkey.signOut() : void passkey.create())}
          >
            <span className="flex size-4 items-center justify-center rounded-full text-white" style={{ background: passkey.linked ? TILE.green : TILE.purple }}>
              <Fingerprint size={18} strokeWidth={2} />
            </span>
            {passkey.linked ? "sign out" : "passkey"}
          </Pressable>
          <Pressable className={action} aria-label="export private key" onClick={() => setRevealKey(true)}>
            <span className="flex size-4 items-center justify-center rounded-full text-white" style={{ background: TILE.orange }}>
              <KeyRound size={18} strokeWidth={2} />
            </span>
            export
          </Pressable>
          <Pressable className={action} onClick={() => void activity.reload()}>
            <span className="flex size-4 items-center justify-center rounded-full text-white" style={{ background: TILE.gray }}>
              <RefreshCw size={18} strokeWidth={2} />
            </span>
            refresh
          </Pressable>
        </div>
      )}
      <p className="text-body text-muted">
        {passkey.linked
          ? "secured with your passkey: sign in on any device to get this wallet back."
          : passkey.supported
            ? "this wallet lives only in this browser. a passkey keeps it across devices. "
            : "this wallet lives only in this browser."}
        {!passkey.linked && passkey.supported && (
          <button type="button" className="underline disabled:opacity-60" disabled={passkey.busy} onClick={() => void passkey.signIn()}>
            have one? sign in
          </button>
        )}
      </p>

      <div>
        <p className="text-label font-medium text-muted uppercase">recent activity</p>
        {activity.error ? (
          <p className="py-1 text-body text-muted">couldn&apos;t load activity. tap refresh.</p>
        ) : activity.items === null ? (
          <p className="py-1 text-body text-muted">loading…</p>
        ) : activity.items.length === 0 ? (
          <p className="py-1 text-body text-muted">no transactions yet.</p>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {(showAll ? activity.items : activity.items.slice(0, 3)).map((a) => (
                <li key={a.signature}>
                  <a href={devnetExplorerTxUrl(a.signature)} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-2 py-1 text-body">
                    <span className={a.failed ? "text-short" : ""}>{a.label}</span>
                    <span className="text-muted">{a.time ? ago(a.time) : "pending"}</span>
                  </a>
                </li>
              ))}
            </ul>
            {activity.items.length > 3 && (
              <Pressable className="mt-0.5 text-body text-muted underline" onClick={() => setShowAll((v) => !v)}>
                {showAll ? "show less" : `see all ${activity.items.length}`}
              </Pressable>
            )}
          </>
        )}
      </div>
    </div>
  );
}
