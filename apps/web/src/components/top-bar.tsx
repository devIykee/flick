import { Layers } from "lucide-react";

import { Pressable } from "./pressable";

/**
 * The 48px material bar over the feed: wordmark left, positions right. It pads by the top
 * safe-area inset so it sits under the status bar in standalone mode.
 */
export function TopBar({ positionCount, onPositionsPress }: { positionCount: number; onPositionsPress: () => void }) {
  return (
    <header className="material pt-safe px-safe fixed inset-x-0 top-0 z-20">
      <div className="mx-auto flex h-topbar max-w-feed items-center justify-between px-2">
        <span className="text-title font-semibold tracking-tight">flick</span>
        <Pressable
          aria-label={`positions, ${positionCount} open`}
          onClick={onPositionsPress}
          className="relative -mr-1.5 flex size-5.5 items-center justify-center"
        >
          <Layers size={20} strokeWidth={1.5} />
          {positionCount > 0 && (
            <span className="absolute top-0.5 right-0.5 flex h-2 min-w-2 items-center justify-center rounded-full bg-text px-0.5 text-label leading-none font-semibold text-bg">
              {positionCount}
            </span>
          )}
        </Pressable>
      </div>
    </header>
  );
}
