"use client";

import { Pressable } from "./pressable";
import type { SwipeDirection } from "./swipe-card";

/**
 * Desktop / accessibility fallback: three buttons under the card, shown only where the pointer
 * is a mouse or trackpad. Touch devices swipe; arrow keys work everywhere.
 */
export function DesktopControls({
  labels,
  horizontalEnabled,
  onPress,
}: {
  labels: { right: string; left: string };
  /** False while the price is paused: only skip works. */
  horizontalEnabled: boolean;
  onPress: (direction: SwipeDirection) => void;
}) {
  const base = "h-6 flex-1 rounded-full border border-border text-body font-medium disabled:text-muted";
  return (
    <div className="desktop-controls fixed inset-x-0 mx-auto hidden max-w-feed gap-1 px-2 pointer-fine:flex">
      <Pressable className={base} disabled={!horizontalEnabled} onClick={() => onPress("left")}>
        {labels.left}
      </Pressable>
      <Pressable className={base} onClick={() => onPress("up")}>
        skip
      </Pressable>
      <Pressable className={base} disabled={!horizontalEnabled} onClick={() => onPress("right")}>
        {labels.right}
      </Pressable>
    </div>
  );
}
