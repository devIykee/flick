"use client";

// First: the SDK calls `Buffer.from` at module load, so the global must exist before any SDK import.
import "@/lib/buffer-polyfill";

import { motion, useMotionValue, useMotionValueEvent, useTransform } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";

import { useBalances } from "@/components/balance-provider";
import { useFlickWallet } from "@/components/WalletProvider";
import { useFeed } from "@/hooks/use-feed";
import { useLivePrices } from "@/hooks/use-live-prices";
import { useOracleRefresh } from "@/hooks/use-oracle-refresh";
import { usePhoenixMarks } from "@/hooks/use-phoenix";
import { useSpotPrices } from "@/hooks/use-spot-prices";
import { usePositions } from "@/hooks/use-positions";
import { useTrader } from "@/hooks/use-trader";
import { useTriggerOrders } from "@/hooks/use-trigger-orders";
import { useTradePrefs } from "@/hooks/use-trade-prefs";
import type { FeedCard, PerpCard, PredictionCard } from "@/lib/feed-types";
import { PERP_MARKETS } from "@/lib/markets";
import { FEED_SCALE_UNDER_SHEET } from "@/lib/physics";
import { isLostPosition } from "@/lib/prediction-positions";

import { CardStack } from "./card-stack";
import { useHandles } from "./handles-provider";
import { useSettings } from "./settings-provider";
import { ConfirmSheet, type PendingTrade } from "./confirm-sheet";
import { CreateMarketSheet } from "./create-market-sheet";
import { LeaderboardSheet } from "./leaderboard-sheet";
import { MarketSheet } from "./market-sheet";
import { PredictionSheet } from "./prediction-sheet";
import { PositionsSheet } from "./positions-sheet";
import { SizeSheet, type MirrorContext } from "./size-sheet";
import { SkeletonCard } from "./skeleton-card";
import type { MirrorAction } from "./takes-tab";
import { useToast } from "./toast";
import { TopBar } from "./top-bar";
import { TraderSheet, type TraderMirrorRequest } from "./trader-sheet";

type OpenSheet = "size" | "positions" | "market" | "prediction" | "trader" | "leaderboard" | "confirm" | "create" | null;

/** SOL kept back for fees; below it a trade cannot be paid for even with USDC. */
const MIN_SOL_FOR_FEES = 0.002;

/**
 * The feed screen and its sheets. Shows the skeleton until both the card list and the first
 * live prices are in, so a perp card never renders a placeholder price. While a sheet is up the
 * feed scales to 0.94 and rounds its top corners, driven by the sheet's progress every frame.
 */
export function Feed({
  tutorial,
  blocked = false,
  onTutorialDone,
  onReplayTutorial,
  walletReady,
  onNeedWallet,
}: {
  /** Show the gesture tutorial on the first card. */
  tutorial: boolean;
  /** True while a full-screen overlay (18+ AgeGate or Onboarding) covers the feed. */
  blocked?: boolean;
  onTutorialDone: () => void;
  /** Settings → replay tutorial. */
  onReplayTutorial: () => void;
  /** The user has set up (or funded) a wallet. Browsing never needs one; trading does. */
  walletReady: boolean;
  /** Opens wallet setup (passkey or not); the pending trade waits for it. */
  onNeedWallet: () => void;
}) {
  const [pinnedCardId, setPinnedCardId] = useState<string | null>(null);
  const [includePda, setIncludePda] = useState<string | null>(null);
  const [sharedRef, setSharedRef] = useState<{ ref: string; side: string | null } | null>(null);
  const { feed, refresh: refreshFeed } = useFeed(includePda);
  const cards = feed?.cards ?? null;
  const prices = useLivePrices();
  useOracleRefresh(prices);
  const spot = useSpotPrices();
  const phoenix = usePhoenixMarks();
  const [prefs, setPrefs] = useTradePrefs();
  const [sheet, setSheet] = useState<OpenSheet>(null);
  // The size sheet keeps showing its card while it animates closed.
  const [sizeCard, setSizeCard] = useState<FeedCard | null>(null);
  const [mirrorContext, setMirrorContext] = useState<MirrorContext | null>(null);
  const [traderWallet, setTraderWallet] = useState<string | null>(null);
  const [positionsInitialView, setPositionsInitialView] = useState<"positions" | "wallet" | "settings">("positions");
  const ready = cards !== null && Object.keys(prices).length > 0;
  const wallet = useFlickWallet();
  const balances = useBalances();
  const handles = useHandles();
  const toast = useToast();

  // Parse deep-linked call receipt params (`?card=<id>&ref=<wallet>&side=<side>`).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cardParam = params.get("card")?.trim();
    const refParam = params.get("ref")?.trim();
    const sideParam = params.get("side")?.trim() ?? null;
    if (cardParam) {
      setPinnedCardId(cardParam);
      if (cardParam.startsWith("prediction-")) {
        setIncludePda(cardParam.slice("prediction-".length));
      }
    }
    if (refParam) {
      setSharedRef({ ref: refParam, side: sideParam });
    }
  }, []);

  const sharedByLabel = sharedRef
    ? (() => {
        const display =
          handles.handleOf(sharedRef.ref) ??
          (sharedRef.ref.length > 10 ? `${sharedRef.ref.slice(0, 4)}…${sharedRef.ref.slice(-4)}` : sharedRef.ref);
        return sharedRef.side ? `${display} · ${sharedRef.side}` : display;
      })()
    : null;

  const needFunds = useCallback(
    (reason?: "sol" | "usdc") => {
      const getFunds = async () => {
        const pending = toast.show({ tone: "neutral", text: "getting devnet funds…", spinner: true });
        try {
          await wallet.fundWallet();
          await balances.refresh();
          toast.hide(pending);
          toast.show({ tone: "long", text: "devnet funds added", autoDismissMs: 2500 });
        } catch {
          toast.hide(pending);
          toast.show({
            tone: "short",
            text: "Devnet faucet is busy",
            detail: "Tap to try requesting SOL & USDC again.",
            action: { label: "Retry", onPress: () => void getFunds() },
          });
        }
      };
      const isSol = reason === "sol";
      toast.show({
        tone: "short",
        text: isSol ? "Not enough SOL for network fees" : "Not enough USDC for this trade",
        detail: isSol ? "Claim free devnet SOL to cover fees." : "Claim $500 free devnet USDC to trade.",
        action: { label: isSol ? "Get SOL" : "Get $500", onPress: () => void getFunds() },
      });
    },
    [toast, wallet, balances]
  );

  const { positions, loaded: positionsLoaded, refresh: refreshPositions } = usePositions(feed?.predictionMarkets ?? null);
  const triggerOrders = useTriggerOrders();
  const refreshAfterTx = useCallback(() => {
    refreshPositions();
    triggerOrders.refresh();
  }, [refreshPositions, triggerOrders]);
  const trader = useTrader(refreshAfterTx, refreshFeed);

  // While the app is open, execute the wallet's own TP/SL the moment the live index crosses it.
  // Anyone may execute (a keeper does it otherwise); doing it here keeps the 0.10 USDC reward.
  const firing = useRef(new Set<number>());
  useEffect(() => {
    for (const { symbol, marketId } of PERP_MARKETS) {
      const order = triggerOrders.orders[marketId];
      const snap = prices[symbol];
      const pos = positions.find((p) => p.kind === "perp" && p.marketId === marketId);
      if (!order || !pos || !snap || snap.isPaused || firing.current.has(marketId)) continue;
      const px = snap.priceUsd;
      const long = pos.side === "long";
      const tpHit = order.takeProfitUsd !== null && (long ? px >= order.takeProfitUsd : px <= order.takeProfitUsd);
      const slHit = order.stopLossUsd !== null && (long ? px <= order.stopLossUsd : px >= order.stopLossUsd);
      if (!tpHit && !slHit) continue;
      firing.current.add(marketId);
      trader.executeTrigger(marketId, symbol, tpHit ? "take profit" : "stop loss");
      // Allow another attempt after the next refresh if this one did not land.
      setTimeout(() => firing.current.delete(marketId), 15_000);
    }
  }, [prices, positions, triggerOrders.orders, trader]);
  // Every trade (swipe, key, button, trading view, size sheet) waits here for confirmation.
  const [pending, setPending] = useState<PendingTrade | null>(null);
  const stackCommit = useRef<{ commit: (direction: "left" | "right") => void } | null>(null);
  const { confirmTrades } = useSettings().settings;
  const requestTrade = useCallback(
    (trade: PendingTrade) => {
      // Instant mode (settings): a set-up, funded wallet trades straight away. Without a wallet
      // the sheet still shows, because it is where wallet setup starts.
      if (!confirmTrades && walletReady) {
        if (balances.loaded && balances.sol < MIN_SOL_FOR_FEES) return needFunds("sol");
        if (balances.loaded && balances.usdc < trade.sizeUsd) return needFunds("usdc");
        trader.trade(trade.card, trade.direction, trade.sizeUsd, trade.leverage);
        setSheet(null);
        if (trade.fromStack) stackCommit.current?.commit(trade.direction);
        return;
      }
      setPending(trade);
      setSheet("confirm");
    },
    [confirmTrades, walletReady, balances, needFunds, trader]
  );
  const confirmTrade = useCallback(
    (take: string) => {
      if (!pending) return;
      if (!walletReady) {
        setSheet(null);
        return onNeedWallet();
      }
      const { card, direction, sizeUsd, leverage, fromStack } = pending;
      if (balances.loaded && balances.sol < MIN_SOL_FOR_FEES) {
        setSheet(null);
        return needFunds("sol");
      }
      if (balances.loaded && balances.usdc < sizeUsd) {
        setSheet(null);
        return needFunds("usdc");
      }
      trader.trade(card, direction, sizeUsd, leverage, take);
      setPending(null);
      setSheet(null);
      if (fromStack) stackCommit.current?.commit(direction);
    },
    [pending, walletReady, onNeedWallet, balances, needFunds, trader]
  );
  // Back from wallet setup with a trade still waiting: show its confirmation again.
  useEffect(() => {
    if (walletReady && pending && sheet === null) setSheet("confirm");
    // Only the moment the wallet becomes ready matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletReady]);

  const progress = useMotionValue(0);
  const scale = useTransform(progress, [0, 1], [1, FEED_SCALE_UNDER_SHEET]);
  const main = useRef<HTMLElement>(null);
  // Radius is a step, not an animation: on as soon as the feed starts to shrink, off at rest.
  useMotionValueEvent(progress, "change", (p) => {
    if (main.current) main.current.style.borderRadius = p > 0.001 ? "24px 24px 0 0" : "0";
  });

  const [marketCard, setMarketCard] = useState<PerpCard | null>(null);
  const [predictionCard, setPredictionCard] = useState<PredictionCard | null>(null);
  // A tap in the middle of any card opens its trading view: perps and predictions each have one.
  const openMarket = useCallback((card: FeedCard) => {
    if (card.kind === "perp") {
      setMarketCard(card);
      setSheet("market");
    } else {
      setPredictionCard(card);
      setSheet("prediction");
    }
  }, []);
  const openSize = useCallback((card: FeedCard) => {
    setMirrorContext(null);
    setSizeCard(card);
    setSheet("size");
  }, []);
  const openTrader = useCallback((w: string) => {
    setTraderWallet(w);
    setSheet("trader");
  }, []);
  const openMirror = useCallback((card: FeedCard, action: MirrorAction) => {
    setSizeCard(card);
    setMirrorContext(action);
    setSheet("size");
  }, []);
  const handleTraderMirror = useCallback(
    (req: TraderMirrorRequest) => {
      const target = (cards ?? []).find((c) =>
        req.kind === "perp"
          ? c.kind === "perp" && c.marketId === req.marketId
          : c.kind === "prediction" && c.marketPda === req.marketPda
      );
      if (!target) {
        toast.show({ tone: "neutral", text: "market is no longer active on the feed", autoDismissMs: 2500 });
        return;
      }
      setSizeCard(target);
      setMirrorContext({
        mode: req.mode,
        side: req.side,
        trader: req.trader,
        entryLabel: req.entryLabel,
      });
      setSheet("size");
    },
    [cards, toast]
  );
  const close = useCallback(() => {
    setSheet(null);
    setTraderWallet(null);
    setMirrorContext(null);
  }, []);

  const activePositionCount = positions.filter((p) => !isLostPosition(p)).length;

  return (
    <>
      <motion.main ref={main} aria-hidden={blocked || undefined} className="h-dvh overflow-hidden bg-bg" style={{ scale }}>
        <TopBar
          positionCount={activePositionCount}
          onCreatePress={() => setSheet("create")}
          onWalletPress={() => {
            setPositionsInitialView("wallet");
            setSheet("positions");
          }}
        />
        <div className="feed-frame mx-auto max-w-feed">
          {ready ? (
            <CardStack
              cards={cards}
              prices={prices}
              spot={spot}
              positions={positions}
              sizeUsd={prefs.sizeUsd}
              leverage={prefs.leverage}
              onOpenSize={openSize}
              onOpenMarket={openMarket}
              interactive={sheet === null && !blocked}
              onTradeIntent={(card, direction) =>
                requestTrade({ card, direction, sizeUsd: prefs.sizeUsd, leverage: prefs.leverage, fromStack: true })
              }
              commitRef={stackCommit}
              tutorial={tutorial}
              onTutorialDone={onTutorialDone}
              pinnedCardId={pinnedCardId}
              sharedByLabel={sharedByLabel}
            />
          ) : (
            <SkeletonCard />
          )}
        </div>
      </motion.main>
      <MarketSheet
        open={sheet === "market"}
        onClose={close}
        progress={progress}
        card={marketCard}
        price={marketCard ? prices[marketCard.symbol] : undefined}
        phoenixMark={marketCard ? phoenix[marketCard.symbol] : undefined}
        prefs={prefs}
        onTrade={(card, direction) =>
          requestTrade({ card, direction, sizeUsd: prefs.sizeUsd, leverage: prefs.leverage, fromStack: false })
        }
        onSelectTrader={openTrader}
        onMirrorFade={openMirror}
      />
      <PredictionSheet
        open={sheet === "prediction"}
        onClose={close}
        progress={progress}
        card={predictionCard}
        spotUsd={predictionCard?.symbol ? spot[predictionCard.symbol]?.priceUsd : undefined}
        prefs={prefs}
        onTrade={(card, direction) =>
          requestTrade({ card, direction, sizeUsd: prefs.sizeUsd, leverage: prefs.leverage, fromStack: false })
        }
        onSelectTrader={openTrader}
        onMirrorFade={openMirror}
        onResolved={() => {
          void refreshFeed();
          refreshPositions();
        }}
      />
      <CreateMarketSheet
        open={sheet === "create"}
        onClose={close}
        progress={progress}
        spot={spot}
        onNeedFunds={needFunds}
        onCreated={(marketPda) => {
          setIncludePda(marketPda);
          setPinnedCardId(`prediction-${marketPda}`);
          void refreshFeed(marketPda);
          close();
        }}
      />
      <ConfirmSheet
        open={sheet === "confirm"}
        onClose={() => {
          setPending(null);
          close();
        }}
        progress={progress}
        pending={pending}
        price={pending?.card.kind === "perp" ? prices[pending.card.symbol] : undefined}
        walletReady={walletReady}
        onConfirm={confirmTrade}
      />
      <SizeSheet
        open={sheet === "size"}
        onClose={close}
        progress={progress}
        card={sizeCard}
        price={sizeCard?.kind === "perp" ? prices[sizeCard.symbol] : undefined}
        prefs={prefs}
        onDone={(next) => {
          setPrefs(next);
          close();
        }}
        mirrorContext={mirrorContext}
        onExecuteMirror={(next, side) => {
          setPrefs(next);
          if (!sizeCard) return close();
          requestTrade({ card: sizeCard, direction: side, sizeUsd: next.sizeUsd, leverage: next.leverage, fromStack: false });
        }}
      />
      <PositionsSheet
        open={sheet === "positions"}
        initialView={positionsInitialView}
        onClose={close}
        progress={progress}
        positions={positions}
        loaded={positionsLoaded}
        prices={prices}
        // Perps close at the oracle price; open predictions sell their shares back to the pool.
        onClosePosition={(p) => (p.kind === "perp" ? trader.close(p) : trader.sell(p))}
        onClaim={trader.claim}
        onClearLost={trader.clearLost}
        orders={triggerOrders.orders}
        upgraded={triggerOrders.upgraded}
        onDecrease={trader.decrease}
        onSetTriggers={trader.setTriggers}
        cards={cards ?? []}
        prefs={prefs}
        onPrefs={setPrefs}
        onReplayTutorial={onReplayTutorial}
        onOpenLeaderboard={() => setSheet("leaderboard")}
      />
      <TraderSheet
        wallet={sheet === "trader" ? traderWallet : null}
        onClose={close}
        progress={progress}
        onMirrorFade={handleTraderMirror}
      />
      <LeaderboardSheet
        open={sheet === "leaderboard"}
        onClose={close}
        progress={progress}
        onSelectTrader={openTrader}
      />
    </>
  );
}
