"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useFlickWallet } from "@/components/WalletProvider";
import { fetchOpenPerpPositions, type OpenPositionItem } from "@/lib/flick";
import { fetchPredictionPositions } from "@/lib/prediction-positions";

const POLL_MS = 10_000;

/**
 * The wallet's open positions, read from chain: perps from `flick_perps` position PDAs,
 * predictions from YES/NO token balances in the Flick markets the feed lists. Polled, and refreshed on demand after a trade lands.
 * Perp PnL here is a snapshot; the sheet recomputes it from live prices every tick.
 */
export function usePositions(predictionMarkets: readonly string[] | null): {
  positions: OpenPositionItem[];
  loaded: boolean;
  refresh: () => void;
} {
  const { connection, publicKey } = useFlickWallet();
  const [positions, setPositions] = useState<OpenPositionItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const inFlight = useRef(false);

  const refresh = useCallback(() => {
    if (!publicKey || !predictionMarkets || inFlight.current) return;
    inFlight.current = true;
    const noPrices = { SOL: 0, BTC: 0, ETH: 0 };
    void Promise.all([
      fetchOpenPerpPositions(connection, publicKey, noPrices),
      fetchPredictionPositions(connection, publicKey, predictionMarkets),
    ])
      .then(([perps, predictions]) => {
        setPositions([...perps, ...predictions]);
        setLoaded(true);
      })
      .catch(() => {
        // Keep the last good list; the next poll retries.
      })
      .finally(() => {
        inFlight.current = false;
      });
  }, [connection, publicKey, predictionMarkets]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  return { positions, loaded, refresh };
}
