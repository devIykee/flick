"use client";

import { computeUnrealizedPnl1e6, USDC_PRECISION, type PythPriceSnapshot } from "@flick/sdk";
import { Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { AtSign, Copy, Droplet, ExternalLink, Fingerprint, KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { useActivity } from "@/hooks/use-activity";
import { usePasskey } from "@/hooks/use-passkey";
import type { FeedCard, MarketSymbol } from "@/lib/feed-types";
import { devnetExplorerTxUrl } from "@/lib/flick";
import { buildSetHandleIx, formatHandleSignMessage, HANDLE_MAX_LEN, normalizeHandle } from "@/lib/handles";
import type { SecurityMode } from "@/lib/key-vault";
import { walletFromPasskey } from "@/lib/passkey";
import { isLostPosition, type PositionItem } from "@/lib/prediction-positions";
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

const SECURITY_LABEL: Record<SecurityMode, string> = {
  "hardware-passkey": "Non-extractable · Passkey",
  "webcrypto-vault": "Non-extractable · WebCrypto",
  "encrypted-vault": "AES-256-GCM Vault",
  memory: "Session Memory Only",
};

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
 * Editorial wallet screen:
 * - Balance hero, wallet-signed `@username` claim & edit row (Neon Postgres + Solana Memo fallback),
 *   minimal 4-action bar, QR receive card, and hairline recent activity list.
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
  const activePositionsCount = positions.filter((p) => !isLostPosition(p)).length;
  const passkey = usePasskey(activePositionsCount);
  const [revealKey, setRevealKey] = useState(false);
  const [exportingKey, setExportingKey] = useState(false);
  const [importDraft, setImportDraft] = useState("");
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

  const handleExportKey = async () => {
    if (exportingKey) return;
    setExportingKey(true);
    try {
      const secret = await wallet.exportSecretKeyBase58(
        passkey.linked && passkey.link
          ? async () => (await walletFromPasskey(passkey.link!.credentialId)).keypair
          : undefined
      );
      await copy(secret, "private key");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not export private key.";
      toast.show({ tone: "short", text: msg, autoDismissMs: 3500 });
    } finally {
      setExportingKey(false);
    }
  };

  const getFunds = async (): Promise<boolean> => {
    const pending = toast.show({ tone: "neutral", text: "getting devnet funds…", spinner: true });
    try {
      await wallet.fundWallet();
      await balances.refresh();
      toast.hide(pending);
      toast.show({ tone: "long", text: "devnet funds added", autoDismissMs: 2500 });
      void activity.reload();
      return true;
    } catch (err) {
      toast.hide(pending);
      const { diagnoseTxError } = await import("@/lib/tx-error");
      const diag = diagnoseTxError(err, { domain: "generic", fallbackTitle: "Devnet faucet is busy" });
      toast.show({
        tone: "short",
        text: diag.title,
        detail: diag.detail ?? "Tap to request devnet funds again.",
        action: { label: "Retry", onPress: () => void getFunds() },
      });
      return false;
    }
  };

  const startEditHandle = () => {
    setHandleDraft(currentBare);
    setEditingHandle(true);
  };

  const saveHandle = async () => {
    if (!wallet.publicKey || !avail?.ok || !avail.handle || unchanged || savingHandle) return;
    setSavingHandle(true);
    const nextHandle = avail.handle;
    const pending = toast.show({ tone: "neutral", text: `saving @${nextHandle}`, spinner: true });

    try {
      // Fast path: non-extractable Ed25519 signature persisted atomically in Neon Postgres (strict UNIQUE, instant, zero SOL).
      const ts = Math.floor(Date.now() / 1000);
      const msg = formatHandleSignMessage(nextHandle, ts);
      const claimSig = bs58.encode(await wallet.signMessage(new TextEncoder().encode(msg)));
      const res = await fetch("/api/handles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet: address, handle: nextHandle, ts, signature: claimSig }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        taken?: boolean;
        fallback?: string;
        error?: string;
      };

      if (res.ok && data.ok) {
        handles.setOptimistic(address, nextHandle);
        void handles.refresh(true);
        setEditingHandle(false);
        toast.hide(pending);
        toast.show({ tone: "long", text: `claimed @${nextHandle}`, autoDismissMs: 2800 });
        return;
      }
      if (res.status === 409 || data.taken) {
        void handles.refresh(true);
        toast.hide(pending);
        toast.show({ tone: "short", text: data.error ?? `@${nextHandle} is already taken`, autoDismissMs: 3000 });
        return;
      }
      if (data.fallback !== "onchain") {
        toast.hide(pending);
        toast.show({ tone: "short", text: data.error ?? "couldn't save username", autoDismissMs: 3000 });
        return;
      }

      // Fallback when Neon DATABASE_URL is not configured yet: sign on-chain SPL Memo v1.
      if (balances.loaded && balances.sol < MIN_SOL_FOR_HANDLE) {
        toast.hide(pending);
        toast.show({
          tone: "short",
          text: "Not enough SOL to save username",
          detail: "Claim free devnet SOL and retry.",
          action: {
            label: "Get SOL",
            onPress: async () => {
              if (await getFunds()) void saveHandle();
            },
          },
        });
        return;
      }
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
    } catch (err) {
      toast.hide(pending);
      const { diagnoseTxError } = await import("@/lib/tx-error");
      const diag = diagnoseTxError(err, {
        domain: "memo",
        solBalance: balances.loaded ? balances.sol : undefined,
        fallbackTitle: "Couldn't save username",
      });
      const runFix = async () => {
        if (diag.fixKind === "fund_sol" || diag.fixKind === "fund_usdc") {
          if (await getFunds()) void saveHandle();
          return;
        }
        void saveHandle();
      };
      toast.show({
        tone: "short",
        text: diag.title,
        detail: diag.detail,
        link: diag.signature ? { label: "check tx", href: devnetExplorerTxUrl(diag.signature) } : undefined,
        action: { label: diag.actionLabel, onPress: () => void runFix() },
      });
    } finally {
      setSavingHandle(false);
    }
  };

  const action =
    "flex h-[62px] flex-1 flex-col items-center justify-center gap-[5px] rounded-[14px] border border-border bg-transparent text-[12px] font-medium text-text transition-colors hover:bg-fill disabled:text-muted";

  return (
    <div className="flex flex-col gap-2 pb-3">
      {/* Editorial Balance Hero */}
      <div
        className="relative overflow-hidden rounded-[20px] px-2.5 py-2 text-white"
        style={{
          background:
            "radial-gradient(110% 90% at 95% 0%, rgb(143 181 255 / 0.16) 0%, transparent 55%), linear-gradient(155deg, #1f1f23 0%, #141417 60%, #0e0e11 100%)",
          boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.14)",
          border: "1px solid rgb(255 255 255 / 0.08)",
        }}
      >
        <div className="flex items-center justify-between">
          <p className="text-[12px] font-medium text-white/65">
            {currentHandle ? `${currentHandle} · Devnet` : "USDC Balance · Devnet"}
          </p>
          <span className="rounded-full bg-white/10 px-1 py-[2px] text-[11px] font-medium text-white/80 tabular-nums">
            {balances.loaded ? `${balances.sol.toFixed(3)} SOL` : "—"}
          </span>
        </div>
        <p className="mt-1 text-[34px] leading-[38px] font-bold tracking-[-0.03em] tabular-nums">
          {balances.loaded ? usd(balances.usdc) : "—"}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 border-t border-white/10 pt-1.25 text-[12px] font-medium text-white/70 tabular-nums">
          <div className="flex items-center gap-1.5">
            <span>{`In positions ${balances.loaded ? usd(inPositions) : "—"}`}</span>
            <span className="text-white/30">·</span>
            <span>{`Total ${balances.loaded ? usd(balances.usdc + inPositions) : "—"}`}</span>
          </div>
          <span className="inline-flex items-center gap-[4px] text-[11px] font-medium text-white/65">
            <ShieldCheck size={12} strokeWidth={2} className="text-[#4ade80]" />
            <span>{SECURITY_LABEL[wallet.securityMode]}</span>
          </span>
        </div>
      </div>

      {/* On-chain @username Editorial Row */}
      <div className="border-y border-border py-1.75">
        {editingHandle ? (
          <div className="flex flex-col gap-1.25">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-semibold text-text">On-chain username</p>
              <span className="text-[11px] text-muted tabular-nums">{`${normalizeHandle(handleDraft).length}/${HANDLE_MAX_LEN}`}</span>
            </div>
            <div className="flex items-center gap-0.5 border-b border-border pb-0.75 focus-within:border-text">
              <span className="text-[16px] font-semibold text-muted">@</span>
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
                className="h-[34px] min-w-0 flex-1 bg-transparent text-[16px] font-semibold text-text placeholder:font-normal placeholder:text-muted focus:outline-none"
              />
            </div>
            <p
              className={`text-[12px] font-medium ${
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
                className="h-[34px] flex-1 rounded-full border border-border text-[13px] font-medium text-muted hover:bg-fill"
                onClick={() => setEditingHandle(false)}
                disabled={savingHandle}
              >
                Cancel
              </Pressable>
              <Pressable
                className="h-[34px] flex-1 rounded-full bg-text text-[13px] font-semibold text-bg disabled:opacity-40"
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
              <span className="flex size-[32px] shrink-0 items-center justify-center rounded-full border border-border text-text">
                <AtSign size={14} strokeWidth={1.9} />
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
              className="h-[32px] shrink-0 rounded-full border border-border px-1.5 text-[12px] font-medium text-text hover:bg-fill"
              onClick={startEditHandle}
            >
              {currentHandle ? "Edit" : "Set"}
            </Pressable>
          </div>
        )}
      </div>

      {/* Minimal 4-Action Editorial Strip */}
      {revealKey && wallet.publicKey ? (
        <div className="rounded-[16px] border border-short/35 p-2">
          <p className="text-[14px] font-semibold text-short">Anyone with this key controls the wallet.</p>
          <p className="mt-0.5 text-[13px] text-muted">
            {passkey.linked
              ? "Your signing key is non-extractable on this device — exporting requires Face ID / Touch ID verification."
              : "Stored in IndexedDB (never localStorage). Copy to import into Solflare (Devnet)."}
          </p>
          <div className="mt-1.5 flex gap-1">
            <Pressable
              className="h-[38px] flex-1 rounded-full bg-text text-[13px] font-semibold text-bg disabled:opacity-50"
              disabled={exportingKey}
              onClick={() => void handleExportKey()}
            >
              {exportingKey ? "Verifying…" : passkey.linked ? "Verify & Copy Key" : "Copy Private Key"}
            </Pressable>
            <Pressable className="h-[38px] flex-1 rounded-full border border-border text-[13px] font-medium text-muted" onClick={() => setRevealKey(false)}>
              Done
            </Pressable>
          </div>
          <div className="mt-2 border-t border-border pt-1.5">
            <p className="text-[12px] font-semibold text-text">Or restore another account</p>
            <div className="mt-1 flex gap-1">
              <input
                type="password"
                value={importDraft}
                onChange={(e) => setImportDraft(e.target.value)}
                placeholder="Paste base58 private key…"
                autoComplete="off"
                spellCheck={false}
                className="h-[36px] min-w-0 flex-1 rounded-full border border-border bg-bg px-1.5 text-[13px] text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
              />
              <Pressable
                className="h-[36px] shrink-0 rounded-full bg-accent px-1.75 text-[12px] font-semibold text-on-accent disabled:opacity-50"
                disabled={passkey.busy || !importDraft.trim()}
                onClick={() => void passkey.importKey(importDraft)}
              >
                Import
              </Pressable>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex gap-1">
          <Pressable className={action} disabled={wallet.isFunding} onClick={() => void getFunds()}>
            <Droplet size={16} strokeWidth={1.8} />
            {wallet.isFunding ? "Funding…" : "Get Funds"}
          </Pressable>
          <Pressable
            className={action}
            aria-label={passkey.linked ? "sign out of this device" : passkey.pendingCredentialId ? "finish passkey setup" : "secure with passkey"}
            disabled={!passkey.supported || passkey.busy}
            onClick={() =>
              passkey.linked
                ? passkey.signOut()
                : passkey.pendingCredentialId
                  ? void passkey.finishCreate()
                  : void passkey.create()
            }
          >
            <Fingerprint size={16} strokeWidth={1.8} />
            {passkey.linked ? "Sign Out" : passkey.pendingCredentialId ? "Finish" : "Passkey"}
          </Pressable>
          <Pressable className={action} aria-label="export or import private key" onClick={() => setRevealKey(true)}>
            <KeyRound size={16} strokeWidth={1.8} />
            Keys
          </Pressable>
          <Pressable className={action} onClick={() => void activity.reload()}>
            <RefreshCw size={16} strokeWidth={1.8} />
            Refresh
          </Pressable>
        </div>
      )}

      {passkey.error && (
        <p className="rounded-[12px] border border-short/30 bg-short/10 px-1.5 py-1 text-[12px] leading-[17px] font-medium text-short">
          {passkey.error}
        </p>
      )}

      {/* Receive Address & Framed QR */}
      <div className="flex items-center gap-2 rounded-[16px] border border-border p-1.5">
        <div className="shrink-0 overflow-hidden rounded-[10px] bg-white p-[4px]">
          <QrCode value={address} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-medium text-muted">Your Solana Address</p>
          <p className="mt-[2px] truncate text-[14px] font-semibold text-text tabular-nums">
            {address ? `${address.slice(0, 8)}…${address.slice(-8)}` : "—"}
          </p>
          <div className="mt-1 flex gap-1">
            <Pressable
              aria-label="copy address"
              className="flex h-[30px] items-center gap-[5px] rounded-full border border-border px-1.25 text-[12px] font-medium text-text hover:bg-fill"
              onClick={() => void copy(address, "address")}
            >
              <Copy size={12} strokeWidth={1.9} />
              Copy
            </Pressable>
            <a
              aria-label="view on explorer"
              className="flex h-[30px] items-center gap-[5px] rounded-full border border-border px-1.25 text-[12px] font-medium text-text hover:bg-fill"
              href={explorerAddress(address)}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={12} strokeWidth={1.9} />
              Explorer
            </a>
          </div>
        </div>
      </div>

      <p className="text-[13px] leading-[19px] text-muted">
        {passkey.linked
          ? "Secured with your passkey — sign in on any device to restore this wallet."
          : passkey.supported
            ? "Stored on this browser. Add a passkey to sync across devices. "
            : "Stored locally on this browser."}
        {!passkey.linked && passkey.supported && (
          <button type="button" className="font-semibold text-text underline underline-offset-2 disabled:opacity-60" disabled={passkey.busy} onClick={() => void passkey.signIn()}>
            Sign in
          </button>
        )}
      </p>

      {/* Recent Activity — Flat Editorial List */}
      <div className="pt-0.5">
        <p className="mb-1 text-[13px] font-semibold text-text">Recent Activity</p>
        {activity.error ? (
          <div className="border-t border-border py-1.5 text-[13px] text-muted">Couldn&apos;t load activity. Tap Refresh.</div>
        ) : activity.items === null ? (
          <div className="border-t border-border py-1.5 text-[13px] text-muted">Loading…</div>
        ) : activity.items.length === 0 ? (
          <div className="border-t border-border py-1.5 text-[13px] text-muted">No transactions yet.</div>
        ) : (
          <div className="border-y border-border">
            <ul className="divide-y divide-border">
              {(showAll ? activity.items : activity.items.slice(0, 3)).map((a) => (
                <li key={a.signature}>
                  <a href={devnetExplorerTxUrl(a.signature)} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-2 py-1.25 text-[14px] hover:opacity-80">
                    <span className={a.failed ? "font-medium text-short" : "font-medium text-text"}>{a.label}</span>
                    <span className="text-[12px] text-muted tabular-nums">{a.time ? ago(a.time) : "Pending"}</span>
                  </a>
                </li>
              ))}
            </ul>
            {activity.items.length > 3 && (
              <Pressable className="w-full border-t border-border py-1.25 text-[13px] font-medium text-muted hover:text-text" onClick={() => setShowAll((v) => !v)}>
                {showAll ? "Show less" : `See all ${activity.items.length}`}
              </Pressable>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
