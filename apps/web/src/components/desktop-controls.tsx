"use client";

import { ArrowDownLeft, ArrowUp, ArrowUpRight, Check, X } from "lucide-react";

import { Pressable } from "./pressable";
import type { SwipeDirection } from "./swipe-card";

/**
 * Unified thumb-zone Action Dock (visible on BOTH mobile and desktop):
 * Gives instant Don Norman signifiers for all 3 actions while keeping 120fps swipe physics intact.
 * Tapping flings the top card with real spring velocity in the chosen direction.
 */
export function DesktopControls({
  kind,
  labels,
  yesCents,
  horizontalEnabled,
  onPress,
}: {
  kind: "perp" | "prediction";
  labels: { right: string; left: string };
  /** Implied YES price in cents on prediction cards, shown inline on the Yes/No pills. */
  yesCents?: number;
  /** False while a perp price is paused: only skip works. */
  horizontalEnabled: boolean;
  onPress: (direction: SwipeDirection) => void;
}) {
  const isPredict = kind === "prediction";
  const leftSub = isPredict && yesCents !== undefined ? `${100 - yesCents}¢` : null;
  const rightSub = isPredict && yesCents !== undefined ? `${yesCents}¢` : null;

  return (
    <div className="desktop-controls px-safe fixed inset-x-0 z-10 mx-auto flex max-w-feed items-center gap-1 px-2">
      <Pressable
        aria-label={labels.left}
        disabled={!horizontalEnabled}
        onClick={() => onPress("left")}
        className="flex h-[52px] flex-1 items-center justify-center gap-0.75 rounded-full border border-short/30 bg-short/16 text-[15px] font-semibold text-short backdrop-blur-xl disabled:border-border disabled:bg-fill disabled:text-muted"
        style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.14)" }}
      >
        {isPredict ? <X size={16} strokeWidth={2.4} aria-hidden /> : <ArrowDownLeft size={17} strokeWidth={2.3} aria-hidden />}
        <span className="capitalize">{labels.left}</span>
        {leftSub && <span className="text-[13px] opacity-80 tabular-nums">{leftSub}</span>}
      </Pressable>

      <Pressable
        aria-label="skip card"
        onClick={() => onPress("up")}
        className="glass-pill flex h-[52px] w-[76px] shrink-0 items-center justify-center gap-0.5 rounded-full text-[13px] font-semibold text-muted"
      >
        <ArrowUp size={15} strokeWidth={2.2} aria-hidden />
        <span>Skip</span>
      </Pressable>

      <Pressable
        aria-label={labels.right}
        disabled={!horizontalEnabled}
        onClick={() => onPress("right")}
        className="flex h-[52px] flex-1 items-center justify-center gap-0.75 rounded-full border border-long/30 bg-long/16 text-[15px] font-semibold text-long backdrop-blur-xl disabled:border-border disabled:bg-fill disabled:text-muted"
        style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.14)" }}
      >
        {isPredict ? <Check size={16} strokeWidth={2.5} aria-hidden /> : <ArrowUpRight size={17} strokeWidth={2.3} aria-hidden />}
        <span className="capitalize">{labels.right}</span>
        {rightSub && <span className="text-[13px] opacity-80 tabular-nums">{rightSub}</span>}
      </Pressable>
    </div>
  );
}
