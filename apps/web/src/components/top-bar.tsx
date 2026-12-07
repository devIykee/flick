"use client";

import { Plus, Wallet } from "lucide-react";

import { useBalances } from "./balance-provider";
import { Pressable } from "./pressable";

/**
 * Minimal Liquid Glass top bar:
 * - Left: `flick` wordmark
 * - Right: circular `+` Create Market button and unified Wallet balance pill (opens the
 *   `Positions · Wallet · Settings` hub sheet, with a subtle open-position count badge).
 */
export function TopBar({
  positionCount,
  onCreatePress,
  onWalletPress,
}: {
  positionCount: number;
  onCreatePress: () => void;
  onWalletPress: () => void;
}) {
  const balances = useBalances();
  const balanceText = balances.loaded
    ? balances.usdc >= 1000
      ? `$${Math.round(balances.usdc).toLocaleString("en-US")}`
      : `$${balances.usdc.toFixed(2)}`
    : "—";

  return (
    <header className="pt-safe px-safe fixed inset-x-0 top-0 z-20">
      <div className="mx-auto flex h-topbar max-w-feed items-center justify-between px-2">
        <span className="text-[22px] leading-none font-bold tracking-[-0.035em] text-text">flick</span>

        <div className="flex items-center gap-1">
          <Pressable
            aria-label="create prediction market"
            onClick={onCreatePress}
            className="glass-pill flex size-[36px] items-center justify-center rounded-full text-text"
          >
            <Plus size={17} strokeWidth={2.2} aria-hidden />
          </Pressable>

          <Pressable
            aria-label={positionCount > 0 ? `wallet ${balanceText}, ${positionCount} open positions` : `wallet balance ${balanceText}`}
            onClick={onWalletPress}
            className="glass-pill flex h-[36px] items-center gap-1 rounded-full px-1.5 text-[13px] font-semibold text-text tabular-nums"
          >
            <Wallet size={15} strokeWidth={1.9} className="text-muted" aria-hidden />
            <span>{balanceText}</span>
            {positionCount > 0 && (
              <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-text px-[5px] text-[11px] leading-none font-bold text-bg">
                {positionCount}
              </span>
            )}
          </Pressable>
        </div>
      </div>
    </header>
  );
}
