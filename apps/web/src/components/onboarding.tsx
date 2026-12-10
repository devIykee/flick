"use client";

import { motion } from "framer-motion";
import { ArrowLeftRight, Fingerprint, KeyRound, LoaderCircle, ShieldCheck, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useBalances } from "@/components/balance-provider";
import { useFlickWallet } from "@/components/WalletProvider";
import { usePasskey } from "@/hooks/use-passkey";
import { SPRING } from "@/lib/physics";

import { Pressable } from "./pressable";

export const FUND_AFTER_PASSKEY = "flick_fund_after_passkey";

const FEATURES = [
  {
    icon: ArrowLeftRight,
    title: "Swipe or Tap to Trade",
    body: "Long or short Solana perps, or call Yes / No on live prediction markets in one motion.",
  },
  {
    icon: Fingerprint,
    title: "Instant Wallet · $500 Devnet",
    body: "Use a passkey or instant browser wallet pre-loaded with $500 devnet USDC.",
  },
  {
    icon: ShieldCheck,
    title: "Verified On-Chain Calls",
    body: "Every position, take, and Brier score settles transparently on Solana.",
  },
] as const;

/**
 * Wallet setup, shown only when someone tries to trade without a wallet (browsing never needs
 * one): scrollable and compact for mobile browser chrome, 3 editorial feature rows, passkey +
 * instant browser wallet + private-key account restore.
 */
export function Onboarding({ onDone, onClose }: { onDone: () => void; /** "not now": back to browsing. */ onClose: () => void }) {
  const { isFunding, fundWallet } = useFlickWallet();
  const { loaded: balancesLoaded, refresh: refreshBalances } = useBalances();
  const [faucetError, setFaucetError] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const passkey = usePasskey(0);

  const autoFunded = useRef(false);
  useEffect(() => {
    if (autoFunded.current || !balancesLoaded) return;
    let pending = false;
    try {
      pending = window.sessionStorage.getItem(FUND_AFTER_PASSKEY) === "1";
    } catch {
      pending = false;
    }
    if (!pending) return;
    autoFunded.current = true;
    void fund();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balancesLoaded]);

  const createPasskey = () => {
    setFaucetError(null);
    try {
      window.sessionStorage.setItem(FUND_AFTER_PASSKEY, "1");
    } catch {
      // Fallback: user taps button after reload.
    }
    void passkey.create();
  };

  const finishPasskey = () => {
    setFaucetError(null);
    try {
      window.sessionStorage.setItem(FUND_AFTER_PASSKEY, "1");
    } catch {
      // Ignore.
    }
    void passkey.finishCreate();
  };

  const fund = async () => {
    try {
      window.sessionStorage.removeItem(FUND_AFTER_PASSKEY);
    } catch {
      // Ignore storage restrictions.
    }
    passkey.clearError();
    setFaucetError(null);
    try {
      await fundWallet();
      await refreshBalances();
      onDone();
    } catch (err) {
      const { diagnoseTxError } = await import("@/lib/tx-error");
      const diag = diagnoseTxError(err, { domain: "generic", fallbackTitle: "Devnet faucet is busy" });
      setFaucetError(diag.detail ? `${diag.title} — ${diag.detail}` : diag.title);
    }
  };

  const submitImport = (e: React.FormEvent) => {
    e.preventDefault();
    setFaucetError(null);
    void passkey.importKey(keyDraft);
  };

  const errorMessage = faucetError ?? passkey.error;

  return (
    <motion.section
      className="pt-safe pb-safe px-safe fixed inset-0 z-40 flex flex-col overflow-y-auto bg-bg"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={SPRING.fade}
    >
      <div className="mx-auto flex min-h-full w-full max-w-feed flex-col justify-between px-2.5 pt-2.5 pb-3">
        <div>
          <div
            className="mb-1.5 flex size-[44px] items-center justify-center rounded-full border border-border bg-surface text-accent"
            style={{ boxShadow: "var(--elev-shadow)" }}
          >
            <Sparkles size={20} strokeWidth={1.85} aria-hidden />
          </div>
          <h1 className="text-[30px] leading-[34px] font-bold tracking-[-0.035em] text-text">
            Set Up Your Wallet
          </h1>
          <p className="mt-0.75 text-[15px] leading-[21px] text-muted">
            You need a wallet to trade. It takes one tap and comes with $500 of devnet USDC.
          </p>

          <ul className="mt-2.5 flex flex-col gap-1.75 border-t border-border pt-2">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex items-start gap-1.75">
                <span className="mt-[2px] flex size-[34px] shrink-0 items-center justify-center rounded-full border border-border bg-surface text-text">
                  <Icon size={16} strokeWidth={1.85} aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-text">{title}</p>
                  <p className="mt-[1px] text-[13px] leading-[18px] text-muted">{body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="pt-2.5">
          {errorMessage && (
            <div
              role="alert"
              className="mb-1.5 flex items-center justify-between gap-1.5 rounded-[14px] border border-short/30 bg-short/10 px-1.75 py-1.25 text-[13px] leading-[18px] font-medium text-short"
            >
              <span className="min-w-0 flex-1">{errorMessage}</span>
              {faucetError && (
                <Pressable
                  onClick={() => void fund()}
                  className="h-[30px] shrink-0 rounded-full bg-text px-2 text-[12px] font-semibold text-bg"
                >
                  Retry
                </Pressable>
              )}
            </div>
          )}

          {showImport ? (
            <form onSubmit={submitImport} className="flex flex-col gap-1.25 rounded-[16px] border border-border bg-surface p-2">
              <div className="flex items-center justify-between">
                <p className="text-[14px] font-semibold text-text">Restore Previous Account</p>
                <button
                  type="button"
                  onClick={() => {
                    setShowImport(false);
                    passkey.clearError();
                  }}
                  className="text-[12px] font-medium text-muted hover:text-text"
                >
                  Back
                </button>
              </div>
              <p className="text-[12px] leading-[17px] text-muted">
                Paste the base58 private key exported from Flick, Solflare, or Phantom. It stays only on this device.
              </p>
              <input
                type="password"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                placeholder="Paste Solana private key…"
                autoComplete="off"
                spellCheck={false}
                className="h-[42px] w-full rounded-[12px] border border-border bg-bg px-1.5 text-[14px] text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
              />
              <Pressable
                type="submit"
                className="flex h-[46px] w-full items-center justify-center gap-1 rounded-full bg-accent text-[14px] font-semibold text-on-accent disabled:opacity-60"
                disabled={passkey.busy || !keyDraft.trim()}
              >
                {passkey.busy && <LoaderCircle size={16} strokeWidth={2} className="animate-spin" aria-hidden />}
                <KeyRound size={16} strokeWidth={2} aria-hidden />
                Restore Account
              </Pressable>
            </form>
          ) : passkey.supported ? (
            <div className="flex flex-col gap-1">
              {passkey.pendingCredentialId ? (
                <Pressable
                  className="flex h-[48px] w-full items-center justify-center gap-1 rounded-full bg-accent text-[15px] font-semibold text-on-accent disabled:opacity-60"
                  disabled={isFunding || passkey.busy}
                  onClick={finishPasskey}
                >
                  {passkey.busy && <LoaderCircle size={18} strokeWidth={2} className="animate-spin" aria-hidden />}
                  <Fingerprint size={19} strokeWidth={2} aria-hidden />
                  Finish Passkey Setup
                </Pressable>
              ) : (
                <Pressable
                  className="flex h-[48px] w-full items-center justify-center gap-1 rounded-full bg-accent text-[15px] font-semibold text-on-accent disabled:opacity-60"
                  disabled={isFunding || passkey.busy}
                  onClick={createPasskey}
                >
                  {(isFunding || passkey.busy) && <LoaderCircle size={18} strokeWidth={2} className="animate-spin" aria-hidden />}
                  <Fingerprint size={19} strokeWidth={2} aria-hidden />
                  Continue with Passkey
                </Pressable>
              )}
              <Pressable
                className="flex h-[44px] w-full items-center justify-center rounded-full border border-border bg-surface text-[14px] font-semibold text-text disabled:opacity-60"
                disabled={passkey.busy || isFunding}
                onClick={() => void passkey.signIn()}
              >
                Sign In with Existing Passkey
              </Pressable>
              <Pressable
                className="flex h-[42px] w-full items-center justify-center gap-1 rounded-full border border-border bg-fill text-[14px] font-semibold text-text disabled:opacity-60"
                disabled={isFunding || passkey.busy}
                onClick={() => void fund()}
              >
                {isFunding && <LoaderCircle size={16} strokeWidth={2} className="animate-spin" aria-hidden />}
                Continue without passkey ($500 devnet USDC)
              </Pressable>
            </div>
          ) : (
            <Pressable
              className="flex h-[48px] w-full items-center justify-center gap-1 rounded-full bg-accent text-[15px] font-semibold text-on-accent disabled:opacity-60"
              disabled={isFunding}
              onClick={() => void fund()}
            >
              {isFunding && <LoaderCircle size={18} strokeWidth={2} className="animate-spin" aria-hidden />}
              Get $500 Devnet Funds
            </Pressable>
          )}

          <div className="mt-1.25 flex items-center justify-between gap-2 px-0.5">
            {!showImport ? (
              <button
                type="button"
                className="py-1 text-[13px] font-medium text-muted underline underline-offset-2 hover:text-text"
                onClick={() => {
                  setShowImport(true);
                  passkey.clearError();
                }}
              >
                Import Private Key
              </button>
            ) : (
              <span />
            )}
            <Pressable className="py-1 text-[13px] font-medium text-muted hover:text-text" onClick={onClose}>
              Not Now, Keep Browsing
            </Pressable>
          </div>

          <p className="mt-1.5 text-center text-[11px] leading-[16px] text-muted">
            18+ only · Solana devnet test funds · By continuing you agree to our{" "}
            <a href="/terms" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-text">
              Terms
            </a>
            ,{" "}
            <a href="/privacy" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-text">
              Privacy
            </a>
            , and{" "}
            <a href="/risk" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-text">
              Risk Disclosure
            </a>
            .
          </p>
        </div>
      </div>
    </motion.section>
  );
}
