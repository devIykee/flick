"use client";

import { AnimatePresence } from "framer-motion";
import { useEffect, useState } from "react";

import { useBalances } from "@/components/balance-provider";
import { usePersistentFlag } from "@/hooks/use-persistent-flag";

import { AgeGate, LEGAL_ACK_STORAGE_KEY } from "./age-gate";
import { Feed } from "./feed";
import { LandscapeGuard } from "./landscape-guard";
import { FUND_AFTER_PASSKEY, Onboarding } from "./onboarding";

/**
 * Picks the screen. First-time visitors confirm the 18+ age & Terms/Risk disclosure once, then
 * browse immediately: browsing needs no wallet. Wallet setup (passkey, sign in, or a browser-only
 * wallet) appears only when someone confirms a trade without one, and after a passkey reload so
 * the new wallet gets funded. A wallet that already holds USDC counts as set up.
 */
export function App() {
  const balances = useBalances();
  const [legalAck, markLegalAck] = usePersistentFlag(LEGAL_ACK_STORAGE_KEY);
  const [onboarded, markOnboarded] = usePersistentFlag("flick_onboarded_v1");
  const [tutorialDone, markTutorialDone, replayTutorial] = usePersistentFlag("flick_tutorial_done_v1");
  const [setupOpen, setSetupOpen] = useState(false);
  const walletReady = onboarded === true || (balances.loaded && balances.usdc > 0);

  // A wallet that already holds USDC has nothing to set up.
  useEffect(() => {
    if (onboarded === false && balances.loaded && balances.usdc > 0) markOnboarded();
  }, [onboarded, balances.loaded, balances.usdc, markOnboarded]);

  // "Continue with Passkey" reloads into the new wallet: reopen setup so it gets funded.
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(FUND_AFTER_PASSKEY) === "1") setSetupOpen(true);
    } catch {
      // Session storage blocked: the user taps a fund button themselves.
    }
  }, []);

  const showAgeGate = legalAck === false;
  const showSetup = setupOpen && !walletReady && !showAgeGate;

  return (
    <>
      <Feed
        tutorial={tutorialDone === false && !showSetup && !showAgeGate}
        blocked={showAgeGate || showSetup}
        onTutorialDone={markTutorialDone}
        onReplayTutorial={replayTutorial}
        walletReady={walletReady}
        onNeedWallet={() => setSetupOpen(true)}
      />
      <AnimatePresence>
        {showAgeGate && <AgeGate key="age-gate" onAccept={markLegalAck} />}
        {showSetup && (
          <Onboarding
            key="onboarding"
            onDone={() => {
              markOnboarded();
              setSetupOpen(false);
            }}
            onClose={() => setSetupOpen(false)}
          />
        )}
      </AnimatePresence>
      <LandscapeGuard />
    </>
  );
}
