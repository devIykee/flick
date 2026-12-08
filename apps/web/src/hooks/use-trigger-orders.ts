"use client";

import { getInsurancePda, getMarketPda, getPositionPda, getTriggerOrderPda, USDC_PRECISION } from "@flick/sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import { useFlickWallet } from "@/components/WalletProvider";
import { PERP_MARKETS } from "@/lib/markets";

const POLL_MS = 10_000;

/** A live take-profit / stop-loss order (prices in USD; null = side off). */
export interface TriggerOrder {
  marketId: number;
  takeProfitUsd: number | null;
  stopLossUsd: number | null;
}

/**
 * The wallet's TP/SL orders, plus whether the upgraded `flick_perps` (insurance, partial close,
 * triggers) is live: the insurance PDA only exists after the upgrade's init step, so the UI never
 * offers instructions the deployed program would reject.
 *
 * An order counts only if it was set on the position currently at that address
 * (`position_opened_at` matches); the program refuses stale ones too.
 */
export function useTriggerOrders(): {
  upgraded: boolean;
  orders: Partial<Record<number, TriggerOrder>>;
  refresh: () => void;
} {
  const { connection, publicKey } = useFlickWallet();
  const [upgraded, setUpgraded] = useState(false);
  const [orders, setOrders] = useState<Partial<Record<number, TriggerOrder>>>({});
  const inFlight = useRef(false);

  const refresh = useCallback(() => {
    if (!publicKey || inFlight.current) return;
    inFlight.current = true;
    const positions = PERP_MARKETS.map(({ marketId }) => getPositionPda(getMarketPda(marketId)[0], publicKey)[0]);
    const triggers = positions.map((p) => getTriggerOrderPda(p)[0]);
    void connection
      .getMultipleAccountsInfo([getInsurancePda()[0], ...positions, ...triggers])
      .then(([insurance, ...rest]) => {
        setUpgraded(Boolean(insurance));
        const next: Partial<Record<number, TriggerOrder>> = {};
        PERP_MARKETS.forEach(({ marketId }, i) => {
          const pos = rest[i];
          const trig = rest[PERP_MARKETS.length + i];
          if (!pos || !trig || pos.data.length < 122 || trig.data.length < 128) return;
          // Position.opened_at at byte 114; TriggerOrder: position_opened_at 104, tp 112, sl 120.
          if (pos.data.readBigInt64LE(114) !== trig.data.readBigInt64LE(104)) return;
          const tp = Number(trig.data.readBigUInt64LE(112)) / USDC_PRECISION;
          const sl = Number(trig.data.readBigUInt64LE(120)) / USDC_PRECISION;
          next[marketId] = { marketId, takeProfitUsd: tp > 0 ? tp : null, stopLossUsd: sl > 0 ? sl : null };
        });
        setOrders(next);
      })
      .catch(() => {
        // Keep the last good state; the next poll retries.
      })
      .finally(() => {
        inFlight.current = false;
      });
  }, [connection, publicKey]);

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

  return { upgraded, orders, refresh };
}
