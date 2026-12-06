"use client";

import type { MotionValue } from "framer-motion";

import { Pressable } from "./pressable";
import { Sheet } from "./sheet";

const HEIGHT_FRACTION = 0.7;

/**
 * Positions sheet (docs/ui.md d). One list, no tabs or filters. Rows arrive with on-chain
 * position reads in the trading step; until then this is the empty state.
 */
export function PositionsSheet({
  open,
  onClose,
  progress,
}: {
  open: boolean;
  onClose: () => void;
  progress: MotionValue<number>;
}) {
  return (
    <Sheet open={open} onClose={onClose} heightFraction={HEIGHT_FRACTION} progress={progress} label="positions">
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-2 pb-6">
        <p className="text-body text-muted">no positions. go flick something.</p>
        <Pressable className="h-6 rounded-full bg-accent px-4 text-body font-semibold text-bg" onClick={onClose}>
          back to feed
        </Pressable>
      </div>
    </Sheet>
  );
}
