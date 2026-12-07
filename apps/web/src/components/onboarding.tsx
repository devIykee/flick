"use client";

import { motion } from "framer-motion";
import { ArrowLeftRight, Fingerprint, LoaderCircle, ShieldCheck, Sparkles } from "lucide-react";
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
    tint: "#30D158",
    title: "Swipe or Tap to Trade",
    body: "Go long or short on Solana perps, or call Yes / No on live prediction markets in one motion.",
  },
  {
    icon: Fingerprint,
    tint: "#0A84FF",
    title: "Instant Passkey Wallet",
    body: "Secured with Face ID or Touch ID and pre-loaded with $500 devnet USDC — no extensions needed.",
  },
  {
    icon: ShieldCheck,
    tint: "#FF9F0A",
    title: "Verified On-Chain Calls",
    body: "Every position, take, and Brier calibration score settles transparently on Solana.",
  },
] as const;

/**
 * Wallet setup, shown only when someone tries to trade without a wallet (browsing never needs
 * one): clear hierarchy, 3 feature rows with tinted iOS icon tiles, and a calm bottom CTA stack.
 * "Not now" returns to the feed; the trade that asked for a wallet waits for it.
 */
export function Onboarding({ onDone, onClose }: { onDone: () => void; /** "not now": back to browsing. */ onClose: () => void }) {
  const { isFunding, fundWallet } = useFlickWallet();
  const { loaded: balancesLoaded, refresh: refreshBalances } = useBalances();
  const [failed, setFailed] = useState(false);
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
    try {
      window.sessionStorage.setItem(FUND_AFTER_PASSKEY, "1");
    } catch {
      // Fallback: user taps button after reload.
    }
    void passkey.create();
  };

  const fund = async () => {
    try {
      window.sessionStorage.removeItem(FUND_AFTER_PASSKEY);
    } catch {
      // Ignore storage restrictions.
    }
    setFailed(false);
    try {
      await fundWallet();
      await refreshBalances();
      onDone();
    } catch {
      setFailed(true);
    }
  };

  return (
    <motion.section
      className="pt-safe pb-safe px-safe fixed inset-0 z-40 flex flex-col bg-bg"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={SPRING.fade}
    >
      <div className="mx-auto flex w-full max-w-feed flex-1 flex-col justify-between px-3 py-4">
        <div className="mt-3">
          <div
            className="mb-2 flex size-[52px] items-center justify-center rounded-[15px] bg-surface-2 text-accent"
            style={{ boxShadow: "inset 0 1px 0 var(--specular), 0 8px 24px rgb(0 0 0 / 0.35)" }}
          >
            <Sparkles size={26} strokeWidth={1.9} aria-hidden />
          </div>
          <h1 className="text-[36px] leading-[40px] font-bold tracking-[-0.035em] text-text">
            Set Up Your Wallet
          </h1>
          <p className="mt-1 text-[16px] leading-[22px] text-muted">
            You need a wallet to trade. It takes one tap and comes with $500 of devnet USDC.
          </p>

          <ul className="mt-4 flex flex-col gap-2.5">
            {FEATURES.map(({ icon: Icon, tint, title, body }) => (
              <li key={title} className="flex items-start gap-2">
                <span
                  className="mt-0.25 flex size-[40px] shrink-0 items-center justify-center rounded-[12px] text-white"
                  style={{ background: `${tint}22`, color: tint, boxShadow: `inset 0 1px 0 ${tint}33` }}
                >
                  <Icon size={20} strokeWidth={2} aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-text">{title}</p>
                  <p className="mt-0.25 text-[14px] leading-[19px] text-muted">{body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="pt-3">
          <p className="mb-1 h-[20px] text-center text-[13px] font-medium text-short" aria-live="polite">
            {failed ? "Faucet failed. Tap below to retry." : ""}
          </p>
          {passkey.supported ? (
            <div className="flex flex-col gap-1.25">
              <Pressable
                className="flex h-[52px] w-full items-center justify-center gap-1 rounded-full bg-accent text-[15px] font-semibold text-on-accent disabled:opacity-60"
                style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.25)" }}
                disabled={!balancesLoaded || isFunding || passkey.busy}
                onClick={createPasskey}
              >
                {(isFunding || passkey.busy) && <LoaderCircle size={18} strokeWidth={2} className="animate-spin" aria-hidden />}
                <Fingerprint size={19} strokeWidth={2} aria-hidden />
                Continue with Passkey
              </Pressable>
              <Pressable
                className="flex h-[48px] w-full items-center justify-center rounded-full bg-fill text-[15px] font-semibold text-text disabled:opacity-60"
                disabled={passkey.busy}
                onClick={() => void passkey.signIn()}
              >
                Sign In with Existing Passkey
              </Pressable>
              <Pressable
                className="mt-0.5 h-[36px] w-full text-[13px] font-medium text-muted disabled:opacity-60"
                disabled={!balancesLoaded || isFunding}
                onClick={() => void fund()}
              >
                Continue without passkey ($500 devnet USDC)
              </Pressable>
            </div>
          ) : (
            <Pressable
              className="flex h-[52px] w-full items-center justify-center gap-1 rounded-full bg-accent text-[15px] font-semibold text-on-accent disabled:opacity-60"
              style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.25)" }}
              disabled={!balancesLoaded || isFunding}
              onClick={() => void fund()}
            >
              {isFunding && <LoaderCircle size={18} strokeWidth={2} className="animate-spin" aria-hidden />}
              Get $500 Devnet Funds
            </Pressable>
          )}
          <Pressable className="mt-0.5 h-[36px] w-full text-[13px] font-medium text-muted" onClick={onClose}>
            Not Now, Keep Browsing
          </Pressable>
        </div>
      </div>
    </motion.section>
  );
}
