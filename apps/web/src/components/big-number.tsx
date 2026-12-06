"use client";

import NumberFlow, { type Format } from "@number-flow/react";
import { useEffect, useRef, useState } from "react";

const TINT_MS = 300;

/**
 * The 56px price or probability. Digits roll via NumberFlow; a change tints the number green or
 * red for 300ms. The colour swaps instantly rather than transitioning, so only NumberFlow's
 * transforms animate.
 */
export function BigNumber({
  value,
  format,
  paused,
}: {
  value: number;
  format: Format;
  /** Greys the number out (oracle stale or too wide) and suppresses the tint. */
  paused: boolean;
}) {
  const prev = useRef(value);
  const [tint, setTint] = useState<"up" | "down" | null>(null);

  useEffect(() => {
    if (value === prev.current) return;
    const direction = value > prev.current ? "up" : "down";
    prev.current = value;
    if (paused) return;
    setTint(direction);
    const timer = setTimeout(() => setTint(null), TINT_MS);
    return () => clearTimeout(timer);
  }, [value, paused]);

  const color = paused ? "text-muted" : tint === "up" ? "text-long" : tint === "down" ? "text-short" : "text-text";

  return (
    <NumberFlow
      value={value}
      format={format}
      locales="en-US"
      className={`block text-price font-bold tracking-tight ${color}`}
    />
  );
}
