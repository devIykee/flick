"use client";

import { computeUnrealizedPnl1e6, USDC_PRECISION, type PythPriceSnapshot } from "@flick/sdk";
import { Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { AtSign, Copy, Droplet, ExternalLink, Fingerprint, KeyRound, RefreshCw } from "lucide-react";
import { useState } from "react";

import { useActivity } from "@/hooks/use-activity";
import { usePasskey } from "@/hooks/use-passkey";
import { TILE } from "@/lib/colors";
import type { FeedCard, MarketSymbol } from "@/lib/feed-types";
import { devnetExplorerTxUrl } from "@/lib/flick";
import { buildSetHandleIx, HANDLE_MAX_LEN, normalizeHandle } from "@/lib/handles";
import type { PositionItem } from "@/lib/prediction-positions";
import { ago, usd } from "@/lib/trade-details";

import { useBalances } from "./balance-provider";
import { useHandles } from "./handles-provider";
import { Pressable } from "./pressable";
import { QrCode } from "./qr-code";
import { useToast } from "./toast";
import { useFlickWallet } from "./WalletProvider";

const to1e6 = (v: number) => BigInt(Math.round(v * USDC_PRECISION));
const explorerAddress = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;
const MIN_SOL_FOR_HANDLE = 0.001;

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
 * Apple Wallet-inspired account screen:
 * - Matte Titanium dark balance card (replacing clashing web3 purple)
 * - On-chain `@username` claim & edit card (SPL Memo v1)
 * - Concentric 14px rounded-square action tiles & framed QR receive card
 * - iOS inset grouped recent activity feed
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
  active: boolean;
}) {
  const wallet = useFlickWallet();
  const balances = useBalances();
  const handles = useHandles();
  const toast = useToast();
  const activity = useActivity(active);
  const passkey = usePasskey(positions.length);
  const [revealKey, setRevealKey] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [editingHandle, setEditingHandle] = useState(false);
  const [handleDraft, setHandleDraft] = useState("");
  const [savingHandle, setSavingHandle] = useState(false);
  const address = wallet.publicKey?.toBase58() ?? "";
  const currentHandle = handles.handleOf(address);
  const currentBare = currentHandle ? currentHandle.slice(1) : "";
  const inPositions = positionsValueUsd(positions, prices, cards);

  const avail = handleDraft ? handles.checkAvailability(handleDraft, address) : null;
  const unchanged = Boolean(avail?.ok && avail.handle && avail.handle === currentBare);
  const canSaveHandle = Boolean(wallet.publicKey && avail?.ok && !unchanged && !savingHandle);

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

  const startEditHandle = () => {
    setHandleDraft(currentBare);
    setEditingHandle(true);
  };

  const saveHandle = async () => {
    if (!wallet.publicKey || !avail?.ok || !avail.handle || unchanged || savingHandle) return;
    if (balances.loaded && balances.sol < MIN_SOL_FOR_HANDLE) {
      toast.show({
        tone: "neutral",
        text: "need devnet SOL to save username",
        action: { label: "get funds", onPress: () => void getFunds() },
      });
      return;
    }
    setSavingHandle(true);
    const nextHandle = avail.handle;
    const pending = toast.show({ tone: "neutral", text: `claiming @${nextHandle} on-chain`, spinner: true });
    try {
      const ix = buildSetHandleIx(wallet.publicKey, nextHandle);
      const sig = await wallet.signAndSend(new Transaction().add(ix));
      handles.setOptimistic(address, nextHandle);
      void handles.refresh(true);
      void activity.reload();
      setEditingHandle(false);
      toast.hide(pending);
      toast.show({
        tone: "long",
        text: `claimed @${nextHandle}`,
        link: { label: "view tx", href: devnetExplorerTxUrl(sig) },
        autoDismissMs: 3500,
      });
    } catch {
      toast.hide(pending);
      toast.show({ tone: "short", text: "username failed · need devnet SOL", autoDismissMs: 3000 });
    } finally {
      setSavingHandle(false);
    }
  };

  const action =
    "inset-group flex h-[68px] flex-1 flex-col items-center justify-center gap-0.75 rounded-tile text-[12px] font-semibold text-text disabled:text-muted";

  return (
    <div className="flex flex-col gap-2 pb-2">
      {/* Apple Titanium Matte Balance Card */}
      <div
        className="relative overflow-hidden rounded-group px-2.5 py-2 text-white"
        style={{
          background:
            "radial-gradient(110% 90% at 95% 0%, rgb(143 181 255 / 0.22) 0%, transparent 55%), linear-gradient(145deg, #27272d 0%, #17171b 55%, #111114 100%)",
          boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.18), 0 8px 24px rgb(0 0 0 / 0.35)",
          border: "1px solid rgb(255 255 255 / 0.08)",
        }}
      >
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold tracking-[0.06em] text-white/65 uppercase">
            {currentHandle ? `${currentHandle} · Devnet` : "USDC Balance · Devnet"}
          </p>
          <span className="rounded-full bg-white/10 px-1 py-[2px] text-[11px] font-semibold text-white/80 tabular-nums">
            {balances.loaded ? `${balances.sol.toFixed(3)} SOL` : "—"}
          </span>
        </div>
        <p className="mt-1 text-[34px] leading-[38px] font-bold tracking-[-0.03em] tabular-nums">
          {balances.loaded ? usd(balances.usdc) : "—"}
        </p>
        <div className="mt-1.5 flex items-center gap-2 border-t border-white/10 pt-1.25 text-[12px] font-medium text-white/75 tabular-nums">
          <span>{`In positions ${balances.loaded ? usd(inPositions) : "—"}`}</span>
          <span className="text-white/30">·</span>
          <span>{`Total ${balances.loaded ? usd(balances.usdc + inPositions) : "—"}`}</span>
        </div>
      </div>

      {/* On-chain @username Profile Row */}
      <div className="inset-group px-2 py-1.5">
        {editingHandle ? (
          <div className="flex flex-col gap-1.25">
            <div className="flex items-center justify-between">
              <p className="text-[12px] font-semibold tracking-[0.03em] text-muted uppercase">On-Chain Username</p>
              <span className="text-[11px] text-muted tabular-nums">{`${normalizeHandle(handleDraft).length}/${HANDLE_MAX_LEN}`}</span>
            </div>
            <div className="flex items-center gap-0.75 rounded-full bg-fill px-1.5 py-[2px] focus-within:ring-1 focus-within:ring-accent">
              <span className="text-[15px] font-semibold text-muted">@</span>
              <input
                type="text"
                autoFocus
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={HANDLE_MAX_LEN}
                value={handleDraft}
                onChange={(e) => setHandleDraft(e.target.value.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase())}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canSaveHandle) void saveHandle();
                  if (e.key === "Escape") setEditingHandle(false);
                }}
                placeholder="satoshi"
                className="h-[36px] min-w-0 flex-1 bg-transparent text-[15px] font-semibold text-text placeholder:font-normal placeholder:text-muted focus:outline-none"
              />
            </div>
            <p
              className={`px-0.5 text-[12px] font-medium ${
                !avail
                  ? "text-muted"
                  : unchanged
                    ? "text-muted"
                    : avail.ok
                      ? "text-long"
                      : "text-short"
              }`}
            >
              {!avail
                ? "3–16 chars · letters, numbers & _ · signed on Solana"
                : unchanged
                  ? `@${avail.handle} is your current username`
                  : avail.ok
                    ? `@${avail.handle} is available`
                    : avail.reason}
            </p>
            <div className="flex gap-1">
              <Pressable
                className="h-[36px] flex-1 rounded-full bg-fill text-[13px] font-semibold text-muted"
                onClick={() => setEditingHandle(false)}
                disabled={savingHandle}
              >
                Cancel
              </Pressable>
              <Pressable
                className="h-[36px] flex-1 rounded-full bg-accent text-[13px] font-semibold text-on-accent disabled:opacity-40"
                disabled={!canSaveHandle}
                onClick={() => void saveHandle()}
              >
                {savingHandle ? "Saving…" : currentHandle ? "Update" : "Claim"}
              </Pressable>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.25">
              <span
                className="flex size-[32px] shrink-0 items-center justify-center rounded-full text-white"
                style={{ background: TILE.blue }}
              >
                <AtSign size={15} strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                <p className="truncate text-[14px] font-semibold text-text">
                  {currentHandle ?? "Claim @username"}
                </p>
                <p className="truncate text-[12px] text-muted">
                  {currentHandle ? "On-chain username · shown everywhere" : "Shown on leaderboard, takes & calls"}
                </p>
              </div>
            </div>
            <Pressable
              className="h-[32px] shrink-0 rounded-full bg-fill px-1.5 text-[12px] font-semibold text-text"
              onClick={startEditHandle}
            >
              {currentHandle ? "Edit" : "Set"}
            </Pressable>
          </div>
        )}
      </div>

      {/* Concentric 4-action row */}
      {revealKey && wallet.keypair ? (
        <div className="inset-group border border-short/35 p-2">
          <p className="text-[14px] font-semibold text-short">Anyone with this key controls the wallet.</p>
          <p className="mt-0.5 text-[13px] text-muted">For Solflare: copy it, then Add Wallet → Import Private Key (Devnet).</p>
          <div className="mt-1.5 flex gap-1">
            <Pressable
              className="h-[40px] flex-1 rounded-full bg-fill text-[14px] font-semibold text-text"
              onClick={() => wallet.keypair && void copy(bs58.encode(wallet.keypair.secretKey), "private key")}
            >
              Copy Private Key
            </Pressable>
            <Pressable className="h-[40px] flex-1 rounded-full bg-surface text-[14px] font-semibold text-muted" onClick={() => setRevealKey(false)}>
              Done
            </Pressable>
          </div>
        </div>
      ) : (
        <div className="flex gap-1">
          <Pressable className={action} disabled={wallet.isFunding} onClick={() => void getFunds()}>
            <span className="flex size-[30px] items-center justify-center rounded-full text-white" style={{ background: TILE.blue }}>
              <Droplet size={15} strokeWidth={2.2} />
            </span>
            {wallet.isFunding ? "Funding…" : "Get Funds"}
          </Pressable>
          <Pressable
            className={action}
            aria-label={passkey.linked ? "sign out of this device" : "secure with passkey"}
            disabled={!passkey.supported || passkey.busy}
            onClick={() => (passkey.linked ? passkey.signOut() : void passkey.create())}
          >
            <span className="flex size-[30px] items-center justify-center rounded-full text-white" style={{ background: passkey.linked ? TILE.green : "#0A84FF" }}>
              <Fingerprint size={16} strokeWidth={2.1} />
            </span>
            {passkey.linked ? "Sign Out" : "Passkey"}
          </Pressable>
          <Pressable className={action} aria-label="export private key" onClick={() => setRevealKey(true)}>
            <span className="flex size-[30px] items-center justify-center rounded-full text-white" style={{ background: TILE.orange }}>
              <KeyRound size={15} strokeWidth={2.2} />
            </span>
            Export
          </Pressable>
          <Pressable className={action} onClick={() => void activity.reload()}>
            <span className="flex size-[30px] items-center justify-center rounded-full text-white" style={{ background: TILE.gray }}>
              <RefreshCw size={15} strokeWidth={2.2} />
            </span>
            Refresh
          </Pressable>
        </div>
      )}

      {/* Receive Address & Framed QR */}
      <div className="inset-group flex items-center gap-2 p-1.5">
        <div className="shrink-0 overflow-hidden rounded-[12px] bg-white p-[4px]">
          <QrCode value={address} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">Your Solana Address</p>
          <p className="mt-0.25 truncate text-[14px] font-semibold text-text tabular-nums">
            {address ? `${address.slice(0, 8)}…${address.slice(-8)}` : "—"}
          </p>
          <div className="mt-1 flex gap-1">
            <Pressable
              aria-label="copy address"
              className="flex h-[32px] items-center gap-0.75 rounded-full bg-fill px-1.5 text-[12px] font-semibold text-text"
              onClick={() => void copy(address, "address")}
            >
              <Copy size={13} strokeWidth={2} />
              Copy
            </Pressable>
            <a
              aria-label="view on explorer"
              className="flex h-[32px] items-center gap-0.75 rounded-full bg-fill px-1.5 text-[12px] font-semibold text-text"
              href={explorerAddress(address)}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={13} strokeWidth={2} />
              Explorer
            </a>
          </div>
        </div>
      </div>

      <p className="px-0.5 text-[13px] leading-[18px] text-muted">
        {passkey.linked
          ? "Secured with your passkey — sign in on any device to restore this wallet."
          : passkey.supported
            ? "Stored on this browser. Add a passkey to sync across devices. "
            : "Stored locally on this browser."}
        {!passkey.linked && passkey.supported && (
          <button type="button" className="font-semibold text-accent disabled:opacity-60" disabled={passkey.busy} onClick={() => void passkey.signIn()}>
            Sign in
          </button>
        )}
      </p>

      {/* Recent Activity — iOS Inset Grouped List */}
      <div>
        <p className="mb-1 px-0.5 text-[12px] font-semibold tracking-[0.03em] text-muted uppercase">Recent Activity</p>
        {activity.error ? (
          <div className="inset-group px-2 py-1.5 text-[14px] text-muted">Couldn&apos;t load activity. Tap Refresh.</div>
        ) : activity.items === null ? (
          <div className="inset-group px-2 py-1.5 text-[14px] text-muted">Loading…</div>
        ) : activity.items.length === 0 ? (
          <div className="inset-group px-2 py-1.5 text-[14px] text-muted">No transactions yet.</div>
        ) : (
          <div className="inset-group overflow-hidden px-2">
            <ul className="divide-y divide-border">
              {(showAll ? activity.items : activity.items.slice(0, 3)).map((a) => (
                <li key={a.signature}>
                  <a href={devnetExplorerTxUrl(a.signature)} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-2 py-1.25 text-[14px]">
                    <span className={a.failed ? "font-medium text-short" : "font-medium text-text"}>{a.label}</span>
                    <span className="text-[13px] text-muted tabular-nums">{a.time ? ago(a.time) : "Pending"}</span>
                  </a>
                </li>
              ))}
            </ul>
            {activity.items.length > 3 && (
              <Pressable className="w-full border-t border-border py-1.25 text-[13px] font-semibold text-accent" onClick={() => setShowAll((v) => !v)}>
                {showAll ? "Show Less" : `See All ${activity.items.length}`}
              </Pressable>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
