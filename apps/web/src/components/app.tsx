"use client";

import { AnimatePresence } from "framer-motion";
import { useEffect } from "react";

import { useFlickWallet } from "@/components/WalletProvider";
import { usePersistentFlag } from "@/hooks/use-persistent-flag";

import { Feed } from "./feed";
import { Onboarding } from "./onboarding";

/**
 * Picks the screen. The feed is always mounted so cards and prices load behind onboarding; the
 * onboarding screen covers it on a first visit with an unfunded wallet and fades away once funded.
 */
export function App() {
  const wallet = useFlickWallet();
  const [onboarded, markOnboarded] = usePersistentFlag("flick_onboarded_v1");
  const [tutorialDone, markTutorialDone, replayTutorial] = usePersistentFlag("flick_tutorial_done_v1");

  // A first visit with a wallet that already holds USDC has nothing to onboard.
  useEffect(() => {
    if (onboarded === false && wallet.balancesLoaded && wallet.usdcBalance > 0) markOnboarded();
  }, [onboarded, wallet.balancesLoaded, wallet.usdcBalance, markOnboarded]);

  const showOnboarding = onboarded === false && !(wallet.balancesLoaded && wallet.usdcBalance > 0);

  return (
    <>
      <Feed
        tutorial={tutorialDone === false && !showOnboarding}
        onTutorialDone={markTutorialDone}
        onReplayTutorial={replayTutorial}
      />
      <AnimatePresence>{showOnboarding && <Onboarding key="onboarding" onDone={markOnboarded} />}</AnimatePresence>
      {/* Server HTML and the first client frame cannot know the flag: show neither screen yet. */}
      {onboarded === null && <div className="fixed inset-0 z-40 bg-bg" aria-hidden />}
    </>
  );
}
