"use client";

import { Layers, Plus, Wallet } from "lucide-react";

import { useBalances } from "./balance-provider";
import { Pressable } from "./pressable";

/**
 * Apple Liquid Glass top navigation bar:
 * - Left: crisp `flick` wordmark
 * - Right: circular `+` Create Market button (Apple Wallet style), live USDC Balance pill
 *   (opens Wallet), and Positions pill (opens Positions, with Leaderboard & Settings tucked
 *   cleanly in its bottom-right bar).
 */
export function TopBar({
  positionCount,
  onCreatePress,
  onPositionsPress,
  onWalletPress,
}: {
  positionCount: number;
  onCreatePress: () => void;
  onPositionsPress: () => void;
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
            aria-label={`wallet balance ${balanceText}`}
            onClick={onWalletPress}
            className="glass-pill flex h-[36px] items-center gap-1 rounded-full px-1.5 text-[13px] font-semibold text-text tabular-nums"
          >
            <Wallet size={15} strokeWidth={1.9} className="text-muted" aria-hidden />
            <span>{balanceText}</span>
          </Pressable>

          <Pressable
            aria-label={`positions, ${positionCount} open`}
            onClick={onPositionsPress}
            className="glass-pill relative flex h-[36px] items-center gap-1 rounded-full px-1.5 text-[13px] font-semibold text-text tabular-nums"
          >
            <Layers size={15} strokeWidth={1.9} className={positionCount > 0 ? "text-text" : "text-muted"} aria-hidden />
            {positionCount > 0 && (
              <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-text px-1 text-[11px] leading-none font-bold text-bg">
                {positionCount}
              </span>
            )}
          </Pressable>
        </div>
      </div>
    </header>
  );
}
