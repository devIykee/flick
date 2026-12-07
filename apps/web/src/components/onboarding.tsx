"use client";

import { motion } from "framer-motion";
import { Fingerprint, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useBalances } from "@/components/balance-provider";
import { useFlickWallet } from "@/components/WalletProvider";
import { usePasskey } from "@/hooks/use-passkey";
import { SPRING } from "@/lib/physics";

import { Pressable } from "./pressable";

/**
 * First-visit screen (docs/ui.md a): wordmark, one line, and "get devnet funds" for the embedded
 * wallet. On success it hands over to the feed. The button waits for the first balance read so a
 * funded wallet never flashes it. Where passkeys work, the main button creates one instead: the
 * wallet is derived from it (so it survives clearing data and follows the user to other devices)
 * and funded right after the reload. "have a passkey? sign in" restores an existing wallet;
 * "continue without passkey" keeps the browser-only wallet.
 */
/** Set before "create passkey" reloads the page, so the new wallet gets funded on arrival. */
const FUND_AFTER_PASSKEY = "flick_fund_after_passkey";

export function Onboarding({ onDone }: { onDone: () => void }) {
  const { isFunding, fundWallet } = useFlickWallet();
  const { loaded: balancesLoaded, refresh: refreshBalances } = useBalances();
  const [failed, setFailed] = useState(false);
  const passkey = usePasskey(0);

  // Creating a passkey reloads into the new wallet; fund it as soon as its balance is known.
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
    // fund is stable for this purpose; running once per mount is the point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balancesLoaded]);

  const createPasskey = () => {
    try {
      window.sessionStorage.setItem(FUND_AFTER_PASSKEY, "1");
    } catch {
      // Without session storage the user taps "get devnet funds" after the reload instead.
    }
    void passkey.create();
  };

  const fund = async () => {
    try {
      window.sessionStorage.removeItem(FUND_AFTER_PASSKEY);
    } catch {
      // Session storage blocked; nothing to clear.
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
      <div className="flex flex-1 flex-col items-center justify-center px-4 text-center">
        <h1 className="text-price font-bold tracking-tight">flick</h1>
        {/* Same sentence as the spec; the break sits between sentences, not inside one. */}
        <p className="mt-2 text-body text-muted">
          <span className="block">swipe right to go long. swipe left to go short.</span>
          <span className="block">that&apos;s it.</span>
        </p>
      </div>
      <div className="mx-auto w-full max-w-feed px-2 pb-2">
        <p className="h-2.5 text-center text-body text-muted" aria-live="polite">
          {failed ? "faucet failed. tap to retry." : ""}
        </p>
        {passkey.supported ? (
          <>
            <Pressable
              className="mt-2 flex h-6 w-full items-center justify-center gap-1 rounded-full bg-accent text-body font-semibold text-on-accent disabled:opacity-60"
              disabled={!balancesLoaded || isFunding || passkey.busy}
              onClick={createPasskey}
            >
              {(isFunding || passkey.busy) && <LoaderCircle size={20} strokeWidth={1.5} className="animate-spin" aria-hidden />}
              <Fingerprint size={20} strokeWidth={1.5} aria-hidden />
              create passkey
            </Pressable>
            <Pressable
              className="mt-1 h-6 w-full rounded-full border border-border text-body font-medium disabled:opacity-60"
              disabled={passkey.busy}
              onClick={() => void passkey.signIn()}
            >
              have a passkey? sign in
            </Pressable>
            <Pressable
              className="mt-1 h-4 w-full text-body text-muted underline disabled:opacity-60"
              disabled={!balancesLoaded || isFunding}
              onClick={() => void fund()}
            >
              continue without passkey
            </Pressable>
          </>
        ) : (
          <Pressable
            className="mt-2 flex h-6 w-full items-center justify-center gap-1 rounded-full bg-accent text-body font-semibold text-on-accent disabled:opacity-60"
            disabled={!balancesLoaded || isFunding}
            onClick={() => void fund()}
          >
            {isFunding && <LoaderCircle size={20} strokeWidth={1.5} className="animate-spin" aria-hidden />}
            get devnet funds
          </Pressable>
        )}
      </div>
    </motion.section>
  );
}
