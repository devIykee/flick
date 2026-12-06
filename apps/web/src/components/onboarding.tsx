"use client";

import { motion } from "framer-motion";
import { LoaderCircle } from "lucide-react";
import { useState } from "react";

import { useFlickWallet } from "@/components/WalletProvider";
import { SPRING } from "@/lib/physics";

import { Pressable } from "./pressable";

/**
 * First-visit screen (docs/ui.md a): wordmark, one line, and "get devnet funds" for the embedded
 * wallet. On success it hands over to the feed. The button waits for the first balance read so a
 * funded wallet never flashes it.
 */
export function Onboarding({ onDone }: { onDone: () => void }) {
  const { balancesLoaded, isFunding, fundWallet } = useFlickWallet();
  const [failed, setFailed] = useState(false);

  const fund = async () => {
    setFailed(false);
    try {
      await fundWallet();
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
        <Pressable
          className="mt-2 flex h-6 w-full items-center justify-center gap-1 rounded-full bg-accent text-body font-semibold text-bg disabled:opacity-60"
          disabled={!balancesLoaded || isFunding}
          onClick={() => void fund()}
        >
          {isFunding && <LoaderCircle size={20} strokeWidth={1.5} className="animate-spin" aria-hidden />}
          get devnet funds
        </Pressable>
      </div>
    </motion.section>
  );
}
