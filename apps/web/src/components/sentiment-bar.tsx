import { EyeOff } from "lucide-react";

import { sentimentLabel } from "@/lib/format";

/**
 * Compact theme-aware crowd split meter on the card footer. Uses `scaleX` over a semantic track so
 * updates animate purely on the compositor. In Blind Mode, hides the split until after swiping.
 */
export function SentimentBar({
  pct,
  kind,
  blind = false,
}: {
  pct: number | null;
  kind: "perp" | "prediction";
  blind?: boolean;
}) {
  const effectivePct = blind ? null : pct;
  const share = effectivePct === null ? 0 : Math.min(100, Math.max(0, effectivePct)) / 100;
  return (
    <div>
      <div className="mb-0.75 flex items-center justify-between text-[12px] font-medium text-muted">
        <span className="flex items-center gap-0.5">
          {blind && <EyeOff size={12} strokeWidth={2} aria-hidden />}
          {blind ? "Blind mode · swipe to reveal crowd" : sentimentLabel(pct, kind)}
        </span>
        {effectivePct !== null && (
          <span className="tabular-nums opacity-75">
            {`${Math.round(100 - effectivePct)}% ${kind === "perp" ? "short" : "no"}`}
          </span>
        )}
      </div>
      <div className={`relative h-[5px] overflow-hidden rounded-full ${effectivePct === null ? "bg-fill" : "bg-short/80"}`}>
        <div className="absolute inset-0 origin-left rounded-full bg-long" style={{ transform: `scaleX(${share})` }} />
      </div>
    </div>
  );
}
