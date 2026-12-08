"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useFlickWallet } from "@/components/WalletProvider";
import { fetchOpenPerpPositions } from "@/lib/flick";
import { fetchPredictionPositions, type PositionItem } from "@/lib/prediction-positions";

const POLL_MS = 10_000;

/**
 * The wallet's open positions, read from chain: perps from `flick_perps` position PDAs,
 * predictions from YES/NO token balances in the Flick markets the feed lists. Polled, and refreshed on demand after a trade lands.
 * Perp PnL here is a snapshot; the sheet recomputes it from live prices every tick.
 */
export function usePositions(predictionMarkets: readonly string[] | null): {
  positions: PositionItem[];
  loaded: boolean;
  refresh: () => void;
} {
  const { connection, publicKey } = useFlickWallet();
  const [positions, setPositions] = useState<PositionItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const inFlight = useRef(false);
  const lastPerps = useRef<PositionItem[]>([]);
  const lastPredictions = useRef<PositionItem[]>([]);

  const refresh = useCallback(() => {
    if (!publicKey || !predictionMarkets || inFlight.current) return;
    inFlight.current = true;
    const noPrices = { SOL: 0, BTC: 0, ETH: 0 };
    void Promise.allSettled([
      fetchOpenPerpPositions(connection, publicKey, noPrices),
      fetchPredictionPositions(connection, publicKey, predictionMarkets),
    ])
      .then(([perpRes, predRes]) => {
        let updated = false;
        if (perpRes.status === "fulfilled") {
          lastPerps.current = perpRes.value;
          updated = true;
        }
        if (predRes.status === "fulfilled") {
          lastPredictions.current = predRes.value;
          updated = true;
        }
        if (updated) {
          setPositions([...lastPerps.current, ...lastPredictions.current]);
          setLoaded(true);
        }
      })
      .finally(() => {
        inFlight.current = false;
      });
  }, [connection, publicKey, predictionMarkets]);

  useEffect(() => {
    refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, POLL_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refresh]);

  return { positions, loaded, refresh };
}
