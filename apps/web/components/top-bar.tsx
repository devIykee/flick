import type { ReactNode } from "react";

/**
 * The 48px material bar over the feed. It sits under the status bar in standalone mode, so it
 * pads by the top safe-area inset and grows by that amount rather than shrinking its content.
 */
export function TopBar({ trailing }: { trailing?: ReactNode }) {
  return (
    <header className="material pt-safe px-safe fixed inset-x-0 top-0 z-20">
      <div className="flex h-topbar items-center justify-between px-2">
        <span className="text-title font-semibold tracking-tight">flick</span>
        {trailing}
      </div>
    </header>
  );
}
