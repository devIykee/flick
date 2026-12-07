"use client";

import { RotateCcw, Smartphone } from "lucide-react";
import { useState } from "react";

/**
 * Shown purely via CSS on ultra-short mobile landscape viewports (`max-height: 500px` and
 * `orientation: landscape`) so rotating a phone sideways displays a calm portrait-mode prompt
 * instead of a squashed swipe card. Includes an optional dismiss for split-screen users.
 */
export function LandscapeGuard() {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  return (
    <div
      role="dialog"
      aria-label="Rotate device to portrait"
      className="landscape-guard pt-safe pb-safe px-safe fixed inset-0 z-50 flex-col items-center justify-center bg-bg px-4 text-center"
    >
      <div className="flex max-w-[340px] flex-col items-center">
        <div
          className="relative mb-2 flex size-[52px] items-center justify-center rounded-full border border-border bg-surface text-accent"
          style={{ boxShadow: "var(--elev-shadow)" }}
        >
          <Smartphone size={22} strokeWidth={1.85} aria-hidden />
          <RotateCcw
            size={12}
            strokeWidth={2.2}
            className="absolute right-[9px] bottom-[9px] text-text"
            aria-hidden
          />
        </div>
        <h2 className="text-[22px] leading-[26px] font-bold tracking-[-0.025em] text-text">
          Rotate to portrait
        </h2>
        <p className="mt-0.75 text-[14px] leading-[20px] text-muted">
          flick&apos;s swipe deck is built for portrait mode. Turn your phone upright to trade.
        </p>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="mt-2 rounded-full border border-border bg-surface px-2 py-0.75 text-[12px] font-medium text-muted hover:text-text"
        >
          Continue anyway
        </button>
      </div>
    </div>
  );
}
